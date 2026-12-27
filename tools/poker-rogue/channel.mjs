import { Failure } from 'poker-rogue-engine/runner/process'

// One bounded request at a time. The first line authenticates the batch.
// Each subsequent reply belongs to exactly one server-issued sequence number.
export function channel(socket) {
  socket.setNoDelay()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let buffer = Buffer.alloc(0),
    pending,
    seq = 0
  const fail = () => {
    socket.destroy()
    pending?.reject(new Failure('client_error', '开发连接中断'))
  }
  socket.on('error', fail)
  socket.on('close', fail)
  socket.on('data', (chunk) => {
    buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk
    const max = seq === 0 ? 2048 : 256 * 1024 + 128
    if (buffer.length > max) return fail()
    let end
    while ((end = buffer.indexOf(10)) !== -1) {
      let packet
      try {
        packet = JSON.parse(decoder.decode(buffer.subarray(0, end)))
      } catch {
        return fail()
      }
      buffer = buffer.subarray(end + 1)
      // A response already in transit when the deadline expired belongs to
      // the failed game, never to the next one.
      if (
        seq &&
        Number.isSafeInteger(packet?.seq) &&
        packet.seq > 0 &&
        (packet.seq < seq || (packet.seq === seq && !pending))
      )
        continue
      if (!pending) return fail()
      pending.resolve(packet)
    }
  })

  function send(data) {
    if (socket.destroyed || socket.writableEnded) throw new Failure('client_error', '开发连接中断')
    socket.write(JSON.stringify(data) + '\n')
  }

  function receive(deadline) {
    return new Promise((resolve, reject) => {
      const timeout = () => finish(reject, new Failure('timeout', '决策或整局超时'))
      const timer = setTimeout(timeout, Math.max(1, Math.ceil(deadline - performance.now())))
      function finish(fn, data) {
        clearTimeout(timer)
        pending = undefined
        fn(data)
      }
      pending = {
        resolve: (p) => (performance.now() > deadline ? timeout() : finish(resolve, p)),
        reject: (e) => finish(reject, e),
      }
      if (socket.destroyed) fail()
    })
  }

  async function exchange(message, deadline) {
    send({ type: 'exchange', seq: ++seq, message })
    const packet = await receive(deadline)
    if (packet?.seq !== seq || Object.keys(packet).length !== 2)
      throw new Failure('protocol_error', '试跑回复编号或字段错误')
    if (['agent_error', 'protocol_error', 'timeout'].includes(packet.failure))
      throw new Failure(packet.failure, '策略进程未正常回复')
    if (!Object.hasOwn(packet, 'reply') || Buffer.byteLength(JSON.stringify(packet.reply)) >= 256 * 1024)
      throw new Failure('protocol_error', '缺少回复或单行输出过长')
    return packet.reply
  }
  function policy() {
    let previousRoundScore
    return {
      exchange(message, deadline) {
        if (previousRoundScore !== undefined) {
          message = { ...message, previousRoundScore }
          previousRoundScore = undefined
        }
        return exchange(message, deadline)
      },
      roundWon(score) {
        previousRoundScore = score
      },
      async finish() {
        if ((await exchange({ type: 'finish' }, performance.now() + 1000)) !== null)
          throw new Failure('protocol_error', '策略结束确认无效')
      },
      stop() {},
    }
  }
  return { send, policy, hello: () => receive(performance.now() + 5000) }
}
