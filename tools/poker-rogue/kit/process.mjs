import { spawn } from 'node:child_process'

export function parseManifest(raw) {
  if (
    !raw ||
    typeof raw !== 'object' ||
    Object.keys(raw).length !== 2 ||
    typeof raw.name !== 'string' ||
    !/^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,59}$/u.test(raw.name) ||
    !Array.isArray(raw.command) ||
    !raw.command.length ||
    raw.command.length > 32 ||
    raw.command.some((s) => typeof s !== 'string' || !s.trim() || s.includes('\0'))
  )
    throw Error('agent.json 格式错误，请检查 name 和 command')
  return raw
}

export class Failure extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

// Exactly one outstanding JSON Lines exchange. Bound input before parsing and
// keep the timer active even if the process never drains stdin.
export function start(command, cwd, isEngine = false) {
  const max = isEngine ? 16 * 1024 * 1024 : 256 * 1024
  const badReply = isEngine ? 'engine_error' : 'protocol_error'
  const stopped = isEngine ? 'engine_error' : 'agent_error'
  const proc = spawn(command[0], command.slice(1), {
    cwd,
    shell: false,
    detached: process.platform !== 'win32',
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      LANG: 'en_US.UTF-8',
      UV_OFFLINE: '1',
      PYTHONUNBUFFERED: '1',
      PYTHONDONTWRITEBYTECODE: '1',
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let pending,
    failure,
    stderr = '',
    buffer = Buffer.alloc(0)
  const fail = (status, message) => {
    failure ??= new Failure(status, message)
    pending?.reject(failure)
  }
  proc.on('error', () => fail(stopped, '进程启动失败，请检查本机运行环境和命令'))
  let closed = false
  const done = new Promise((resolve) =>
    proc.once('close', (code) => {
      closed = true
      if (pending) fail(stopped, '进程在回复前退出')
      resolve(code)
    }),
  )
  proc.stdin.on('error', () => fail(stopped, '进程输入已关闭'))
  proc.stdout.on('error', () => fail(stopped, '进程输出异常'))
  proc.stderr.on('data', (chunk) => {
    stderr = (stderr + chunk.toString()).slice(-1500)
  })
  proc.stdout.on('data', (chunk) => {
    if (failure) return
    if (!pending) return fail(badReply, '收到未请求的输出')
    if (buffer.length + chunk.length > max) return fail(badReply, '单行输出超限')
    buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk
    const end = buffer.indexOf(10)
    if (end < 0) return
    if (end !== buffer.length - 1) return fail(badReply, '同一请求只能回复一行')
    try {
      const msg = JSON.parse(decoder.decode(buffer.subarray(0, end)))
      buffer = Buffer.alloc(0)
      pending.resolve(msg)
    } catch {
      fail(badReply, '需要 UTF-8 JSON，调试日志请写 stderr')
    }
  })

  return {
    stderr: () => stderr,
    exchange(message, deadline, timeoutStatus = isEngine ? 'engine_error' : 'timeout') {
      return new Promise((resolve, reject) => {
        if (failure) return reject(failure)
        if (closed) return reject(new Failure(stopped, '进程在下一次请求前退出'))
        const timeout = () =>
          fail(timeoutStatus, timeoutStatus === 'engine_error' ? '引擎无响应' : '决策或整局超时')
        const remaining = deadline - performance.now()
        const timer = setTimeout(timeout, Math.max(1, Math.ceil(remaining)))
        function settle(fn, result) {
          clearTimeout(timer)
          pending = undefined
          fn(result)
        }
        pending = {
          reject: (e) => settle(reject, e),
          resolve: (value) => (performance.now() > deadline ? timeout() : settle(resolve, value)),
        }
        if (remaining <= 0) return timeout()
        proc.stdin.write(JSON.stringify(message) + '\n')
      })
    },
    async finish() {
      proc.stdin.end()
      let timer
      try {
        const code = await Promise.race([
          done,
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Failure('timeout', '收到 EOF 后未正常退出')), 1000)
          }),
        ])
        if (failure) throw failure
        if (code !== 0) throw new Failure(stopped, '退出码异常')
        if (buffer.length) throw new Failure(badReply, '结束前仍有未处理输出')
      } finally {
        clearTimeout(timer)
      }
    },
    stop() {
      proc.stdin.end()
      // Clean up workers created by a launcher too, including a hung policy.
      if (!proc.pid || closed) return
      try {
        if (process.platform === 'win32') proc.kill('SIGKILL')
        else process.kill(-proc.pid, 'SIGKILL')
      } catch (e) {
        if (e.code !== 'ESRCH') throw e
      }
    },
  }
}
