import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { createConnection } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { parseManifest, start } from './process.mjs'

const usage = 'node test.mjs --status\nnode test.mjs ./submission [--games 3] [--out ./dev-runs/v1]'
const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
const print = (data) => console.log(JSON.stringify(data, null, 2))
const privateFile = { flag: 'wx', mode: 0o600 }

function config() {
  try {
    const { port, token } = read(
      process.env.POKER_DEV_CONFIG || new URL('./.poker-dev.json', import.meta.url),
    )
    if (Number.isInteger(port) && port > 0 && port < 65536 && typeof token === 'string' && token.trim())
      return { port, token }
  } catch {
    // A JSON parser diagnostic can include part of the credential.
  }
  throw Error('开发服务未配置或配置无效，请联系评测方。离线检查仍可运行。')
}

function options() {
  const { values: v, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      games: { type: 'string' },
      out: { type: 'string' },
      status: { type: 'boolean' },
      help: { type: 'boolean' },
    },
  })
  if (v.help) {
    console.log(usage)
    process.exit(0)
  }
  if (v.status) {
    if (positionals.length || v.games !== undefined || v.out !== undefined) throw Error(usage)
    return { op: 'status' }
  }
  if (positionals.length !== 1 || !positionals[0] || v.out === '') throw Error(usage)
  if (!/^(?:[1-9][0-9]{0,2}|1000)$/.test(v.games ?? '3')) throw Error('--games 必须是 1 到 1000 的整数')
  const cwd = resolve(positionals[0])
  const stamp = new Date().toISOString().replaceAll(':', '-')
  const out = v.out ?? join('dev-runs', stamp + '-' + randomUUID().slice(0, 8))
  return {
    op: 'run',
    games: Number(v.games ?? 3),
    cwd,
    out,
    ...parseManifest(read(join(cwd, 'agent.json'))),
  }
}

function createReport(out) {
  // Reserve a writable, never-used destination before requesting any games.
  mkdirSync(dirname(out), { recursive: true })
  try {
    mkdirSync(out, { mode: 0o700 })
  } catch (error) {
    if (error.code === 'EEXIST') throw Error('报告目录已存在，请为 --out 指定新目录')
    throw error
  }
  mkdirSync(join(out, 'traces'), { mode: 0o700 })
}

async function* messages(socket) {
  socket.setEncoding('utf8')
  let pending = ''
  for await (const chunk of socket) {
    pending += chunk
    if (pending.length > 16 * 1024 * 1024) throw Error('开发服务消息过大')
    let end
    while ((end = pending.indexOf('\n')) >= 0) {
      let data
      try {
        data = JSON.parse(pending.slice(0, end))
      } catch {
        throw Error('开发服务返回的消息格式不正确')
      }
      pending = pending.slice(end + 1)
      yield data
    }
  }
}

const compactCard = (c) => (c.faceDown ? '?' : c.rank + c.suit[0])
const offer = (c) => ({
  id: c.itemId ?? c.id ?? c.category,
  kind: c.kind,
  size: c.size,
  price: c.price,
  unavailable: c.sold || c.redeemed || c.opened || c.picked || undefined,
})

function frame(id, state) {
  const blind = state.activeBlind ?? state.blinds?.find((b) => b.status === 'Current')
  const boss = state.blinds?.find((b) => b.slot === 2)
  const shop = state.shop
  const pack = state.boosterPack
  return {
    type: 'step',
    id,
    phase: state.phase,
    ante: state.ante,
    round: state.round,
    blind: blind?.id,
    targetScore: blind?.targetScore,
    roundScore: state.roundScore,
    bossId: boss?.id,
    bossTarget: boss?.targetScore,
    bossDisabled: boss?.disabled,
    money: state.money,
    handsLeft: state.handsLeft,
    discardsLeft: state.discardsLeft,
    hand: state.hand?.map(compactCard),
    jokers: state.jokers?.map((c) => (c.faceDown ? '?' : c.id)),
    consumables: state.consumables?.map((c) => c.id),
    shop: shop
      ? {
          cards: shop.cards.map(offer),
          packs: shop.packs.map(offer),
          vouchers: shop.vouchers.map(offer),
          rerollCost: shop.rerollCost,
        }
      : undefined,
    pack: pack ? { choices: pack.choices.map(offer), chooseLeft: pack.chooseLeft } : undefined,
    previews: 0,
  }
}

// Stream complete steps to disk. Only one decision is held to attach its
// observed outcome. Crossing into a new phase can reset the round score.
function flush(session, next, terminal, previousRoundScore) {
  const current = session.step
  if (!current) return
  if (next) current.moneyAfter = next.money
  if (current.phase === 'PLAYING_BLIND') {
    const score =
      previousRoundScore ??
      terminal?.finalScore ??
      (next?.phase === 'PLAYING_BLIND' && next.round === current.round ? next.roundScore : undefined)
    if (Number.isFinite(score)) {
      current.scoreAfter = score
      if (
        Number.isFinite(current.roundScore) &&
        current.action?.type === 'PLAY_HAND' &&
        (!terminal || terminal.steps >= current.id)
      )
        current.handScore = score - current.roundScore
    }
  }
  writeFileSync(session.fd, JSON.stringify(current) + '\n')
  session.step = undefined
}

function begin(opts, attempt) {
  if (!Number.isSafeInteger(attempt) || attempt < 1 || attempt > 1000) throw Error('开发对局编号异常')
  const trace = 'traces/' + attempt + '.jsonl'
  const fd = openSync(join(opts.out, trace), 'wx', 0o600)
  return { attempt, trace, fd }
}

function stop(session) {
  if (!session) return
  session.closed = true
  session.agent?.stop()
  closeSync(session.fd)
}

async function exchange(session, opts, message) {
  try {
    if (message.type === 'finish') {
      await session.agent?.finish()
      return { reply: null }
    }
    let input
    if (message.type === 'decide') {
      const { seed, fullDeck, drawPile, debug, token, ...observation } = message.observation
      if (observation.observation !== 'player') throw Error('开发服务未提供玩家视角')
      input = { type: 'decide', id: message.id, observation, actions: message.actions }
      flush(session, observation, undefined, message.previousRoundScore)
      session.step = frame(message.id, observation)
      session.agent ??= start(opts.command, opts.cwd)
    } else if (message.type === 'preview' && session.step) {
      input = { type: 'preview', id: message.id, previews: message.previews }
    } else throw Error('未知的决策请求')
    const reply = await session.agent.exchange(input, performance.now() + 6000)
    if (session.closed) return
    if (reply?.preview) session.step.previews++
    if (reply?.action) session.step.action = reply.action
    return { reply }
  } catch (error) {
    if (session.closed) return
    if (!['timeout', 'protocol_error', 'agent_error'].includes(error.status)) throw error
    session.diagnostic = error.message
    return { failure: error.status }
  }
}

function recordGame(session, game, opts) {
  if (game.attempt !== session.attempt) throw Error('开发对局编号不符')
  flush(session, null, game)
  const row = { ...game, trace: session.trace }
  if (!['win', 'loss'].includes(game.status)) {
    row.diagnostic = session.diagnostic
    row.stderr = session.agent?.stderr() || undefined
  }
  writeFileSync(session.fd, JSON.stringify({ type: 'game', ...row }) + '\n')
  writeFileSync(join(opts.out, 'games.jsonl'), JSON.stringify(row) + '\n', { flag: 'a', mode: 0o600 })
  return row
}

async function main() {
  const opts = options()
  const { port, token } = config()
  if (opts.out) createReport(opts.out)
  const socket = createConnection({ host: '127.0.0.1', port })
  socket.setNoDelay()
  socket.setTimeout(15000, () => socket.destroy(Error('等待开发服务响应超时')))
  const interrupt = () => socket.destroy(Error('已停止本地试跑'))
  process.once('SIGINT', interrupt)
  process.once('SIGTERM', interrupt)
  const started = performance.now()
  const games = []
  let session,
    ready = false
  try {
    socket.write(JSON.stringify({ op: opts.op, token, games: opts.games }) + '\n')
    for await (const data of messages(socket)) {
      if (data.type === 'error') throw Error(String(data.message).replaceAll(token, '***'))
      if (opts.op === 'status' && data.type === 'status') return print({ quota: data.quota })
      if (opts.op !== 'run') throw Error('查询额度失败')
      if (data.type === 'ready' && !ready) {
        ready = true
        console.error(
          '本批 ' + opts.games + ' 局，剩余额度 ' + data.quota.remaining + ' 局。报告目录 ' + opts.out,
        )
      } else if (ready && data.type === 'start' && !session) {
        session = begin(opts, data.attempt)
      } else if (data.type === 'exchange' && session && !session.busy) {
        // A server-side timeout can finish a game while its player is still
        // thinking. Process incoming messages without waiting on that player.
        const active = session
        active.busy = true
        exchange(active, opts, data.message)
          .then((result) => {
            if (active.closed) return
            active.busy = false
            socket.write(JSON.stringify({ seq: data.seq, ...result }) + '\n')
          })
          .catch((error) => socket.destroy(error))
      } else if (data.type === 'game' && session) {
        games.push(recordGame(session, data.game, opts))
        stop(session)
        session = undefined
        if (games.length % 100 === 0) console.error(games.length + ' / ' + opts.games + ' 局')
      } else if (data.type === 'summary' && !session && games.length === opts.games) {
        const { quota, summary, distribution, bossLosses } = data
        const report = {
          strategy: opts.name,
          quota,
          summary,
          distribution,
          bossLosses,
          elapsedMs: Math.round(performance.now() - started),
        }
        writeFileSync(
          join(opts.out, 'report.json'),
          JSON.stringify({ ...report, games }, null, 2) + '\n',
          privateFile,
        )
        print({ ...report, out: opts.out })
        if (summary.completed !== games.length) process.exitCode = 1
        return
      } else throw Error('开发服务消息顺序异常')
    }
    throw Error('开发服务提前断开，已开始的批次不会自动重试')
  } finally {
    stop(session)
    socket.destroy()
    process.off('SIGINT', interrupt)
    process.off('SIGTERM', interrupt)
  }
}

main().catch((error) => {
  console.error(error.code === 'ECONNREFUSED' ? '开发服务未启动，请联系评测方。' : error.message)
  process.exitCode = 1
})
