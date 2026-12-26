import { randomBytes, timingSafeEqual } from 'node:crypto'
import { once } from 'node:events'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join, resolve, sep } from 'node:path'
import { parseArgs } from 'node:util'
import { unzipSync } from 'fflate'
import { z } from 'zod'
import { pokerKit } from '@llmbench/publishing/poker'
import {
  pokerSeeds,
  summarizePoker,
  POKER_COUNT,
  POKER_TASK_VERSION,
} from '@llmbench/engine/poker'
import { channel } from './channel.mjs'
import { defaultState, openQuota } from './quota.mjs'
import { engineAt, engineRoot, game } from './session.mjs'

const seeds = pokerSeeds(true)
const token = randomBytes(32).toString('hex')
const credential = z.string().regex(/^[0-9a-f]{64}$/)
const request = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('status'), token: credential }),
  z.strictObject({ op: z.literal('run'), token: credential, games: z.int().min(1).max(POKER_COUNT) }),
])

function options() {
  const { values: v } = parseArgs({
    options: {
      engine: { type: 'string' },
      model: { type: 'string' },
      state: { type: 'string' },
      port: { type: 'string' },
      workspace: { type: 'string' },
      help: { type: 'boolean' },
    },
  })
  if (v.help) {
    console.log(
      'npm run poker:serve -- [--model <模型 ID>] [--workspace <独立工作目录>] [--engine <引擎根目录>] [--port 0]\n引擎按 --engine、ENGINE_ROOT、锁定依赖的顺序选择。锁定依赖首次使用时在本地编译。\n默认在 runs/poker-local 准备 local 的任务包。指定其他模型时请同时指定 --workspace，否则只生成连接文件。\n仅监听本机 127.0.0.1。请保留 runs/poker-dev 中的计数库。',
    )
    process.exit(0)
  }
  const model = v.model ?? 'local'
  const workspace = v.workspace ?? (model === 'local' ? 'runs/poker-local' : undefined)
  return {
    model,
    engine: engineRoot(v.engine),
    port: z.coerce
      .number()
      .int()
      .min(0)
      .max(65535)
      .parse(v.port ?? 0),
    state: resolve(v.state || defaultState),
    workspace: workspace && resolve(workspace),
  }
}

function protectWorkspace(root, opts) {
  const contains = (parent, child) =>
    child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep)
  for (const path of [opts.engine, opts.state, import.meta.dirname]) {
    const other = realpathSync(path)
    if (contains(root, other) || contains(other, root))
      throw Error('模型工作目录需与引擎、计数库和评测工具目录分开')
  }
}

// Materialize exactly the public kit. Restarting a session updates just the
// short-lived connection file and never replaces a model's submission.
function prepare(opts) {
  const root = opts.workspace || join(opts.state, opts.model)
  if (opts.workspace) protectWorkspace(root, opts)
  mkdirSync(root, { recursive: true, mode: 0o700 })
  if (!lstatSync(root).isDirectory()) throw Error('请使用独立工作目录')
  if (opts.workspace) {
    protectWorkspace(realpathSync(root), opts)
    const files = unzipSync(pokerKit())
    for (const [name, bytes] of Object.entries(files)) {
      const path = join(root, name)
      mkdirSync(dirname(path), { recursive: true })
      if (!lstatSync(dirname(path)).isDirectory()) throw Error('任务包目录不能是符号链接')
      if (existsSync(path)) {
        if (!lstatSync(path).isFile() || !readFileSync(path).equals(bytes))
          throw Error('已有任务文件与当前版本不一致，请使用新的工作目录，保留同一模型 ID')
      } else writeFileSync(path, bytes, { flag: 'wx' })
    }
  }
  return join(root, '.poker-dev.json')
}

function batchStats(games) {
  const distribution = {},
    bossLosses = Object.create(null)
  for (const g of games) {
    distribution[g.status] = (distribution[g.status] ?? 0) + 1
    if (g.status === 'loss' && g.bossId) bossLosses[g.bossId] = (bossLosses[g.bossId] ?? 0) + 1
  }
  const summary = summarizePoker({ games })
  summary.winRate = summary.wins / games.length
  summary.reachRates = summary.reached.slice(0, 8).map((n) => n / games.length)
  return { summary, distribution, bossLosses }
}

async function runBatch(socket, peer, root, ledger, offset, count) {
  let engine
  const games = []
  const stop = () => {
    engine?.stop()
    engine = undefined
  }
  socket.on('close', stop)
  try {
    for (let index = offset; index < offset + count && !socket.destroyed; index++) {
      const attempt = index + 1
      peer.send({ type: 'start', attempt })
      engine ??= engineAt(root)
      const { row, feedback, diagnostic } = await game(engine, seeds[index], peer.policy)
      if (socket.destroyed) return
      const { seed, ...stats } = row
      const result = { attempt, ...stats, ...feedback }
      if (diagnostic) {
        // Do not forward system exceptions, private paths or raw stderr.
        result.error = ['client_error', 'engine_error'].includes(row.status)
          ? '开发服务异常，请联系评测方'
          : diagnostic.error
      }
      games.push(result)
      peer.send({ type: 'game', game: result })
      if (['timeout', 'engine_error', 'client_error'].includes(row.status)) stop()
    }
    if (!socket.destroyed) peer.send({ type: 'summary', quota: ledger.status(), ...batchStats(games) })
  } finally {
    socket.off('close', stop)
    stop()
  }
}

function handler(opts, ledger) {
  let busy = false
  return async (socket) => {
    const peer = channel(socket)
    const reject = (message) => peer.send({ type: 'error', message })
    try {
      const req = request.safeParse(await peer.hello())
      if (!req.success || !timingSafeEqual(Buffer.from(req.data.token), Buffer.from(token)))
        return reject('开发凭据或请求无效，请检查本机配置和局数')
      if (req.data.op === 'status') return peer.send({ type: 'status', quota: ledger.status() })
      if (busy) return reject('该模型正在试跑，请等本批结束。本次未扣除额度')
      const { games } = req.data
      let batch
      try {
        batch = ledger.reserve(games)
      } catch (e) {
        if (e.message.startsWith('开发额度')) return reject(e.message)
        throw e
      }
      busy = true
      try {
        peer.send({ type: 'ready', quota: batch.quota })
        await runBatch(socket, peer, opts.engine, ledger, batch.offset, games)
      } finally {
        busy = false
      }
    } catch {
      if (!socket.destroyed) reject('开发连接异常，请重新查询额度')
    } finally {
      socket.end()
    }
  }
}

async function main() {
  const opts = options()
  const ledger = openQuota(opts.state, opts.model)
  const config = prepare(opts)
  const server = createServer(handler(opts, ledger))
  server.maxConnections = 32
  server.listen(opts.port, '127.0.0.1')
  await once(server, 'listening')
  try {
    const port = server.address().port
    const temp = config + '.' + randomBytes(10).toString('hex')
    writeFileSync(temp, JSON.stringify({ port, token }) + '\n', { flag: 'wx', mode: 0o600 })
    renameSync(temp, config)
    console.log(
      JSON.stringify({
        taskVersion: POKER_TASK_VERSION,
        model: opts.model,
        port,
        config,
        quota: ledger.status(),
      }),
    )
    if (opts.workspace && opts.model === 'local') {
      console.error(
        `保持服务运行，另开终端进入 ${opts.workspace}，执行 node test.mjs ./examples --games 1 试跑一局。按 Ctrl+C 停止服务。`,
      )
    }
  } catch (e) {
    server.close()
    throw e
  }
}
main().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
