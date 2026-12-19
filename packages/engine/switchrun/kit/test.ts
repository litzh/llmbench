import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { readSolver, run } from './client.ts'
import type { Frame, Level, Move } from './types.ts'

const usage = 'node test.ts --status\nnode test.ts submission/solver.ts [--map id]'
type MapEntry = { id: string; map: Level }
type Reply =
  | { type: 'status'; ids: string[]; checks: number }
  | { type: 'maps'; maps: MapEntry[] }
  | {
      type: 'result'
      status: 'ok' | 'unsolved' | 'invalid'
      frames: number
      error?: string
      mapId: string
      history: Frame[]
    }

function connection(): { port: number; token: string } {
  try {
    const { port, token } = JSON.parse(
      readFileSync(new URL('.switchrun-dev.json', import.meta.url), 'utf8'),
    )
    if (
      Number.isInteger(port) &&
      port > 0 &&
      port < 65536 &&
      typeof token === 'string' &&
      /^[a-f0-9]{64}$/.test(token)
    )
      return { port, token }
  } catch {
    // A JSON parse error can contain the credential.
  }
  throw Error('开发服务未配置或连接文件无效，请联系组织者。仍可运行 node check.ts')
}

type Request = { op: 'status' | 'maps' } | { op: 'verify'; id: string; moves: Move[] }
async function query(payload: Request): Promise<Reply> {
  const { port, token } = connection()
  const socket = connect(port, '127.0.0.1')
  socket.setTimeout(10_000, () => socket.destroy())
  try {
    socket.write(JSON.stringify({ ...payload, token }) + '\n')
    socket.setEncoding('utf8')
    let raw = ''
    for await (const chunk of socket) {
      raw += chunk
      if (raw.length > 2 * 1024 * 1024) throw Error()
    }
    const data = JSON.parse(raw)
    if (data.type !== (payload.op === 'verify' ? 'result' : payload.op)) throw Error()
    return data
  } catch {
    throw Error('开发服务连接或请求失败，请检查 node test.ts --status 或联系组织者')
  } finally {
    socket.destroy()
  }
}

function save(file: string, data: unknown) {
  writeFileSync(file, JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
}

async function trial(out: string, source: string, { id, map }: MapEntry) {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) throw Error('开发服务返回的地图编号无效')
  save(join(out, 'maps', id + '.json'), map)
  const result = await run(source, map)
  const { elapsedMs } = result
  if (result.status !== 'ok' && result.status !== 'unsolved') return { id, ...result }
  const moves = result.status === 'ok' ? result.moves : []
  const replay = await query({ op: 'verify', id, moves })
  if (replay.type !== 'result') throw Error('缺少复验结果')
  const { status, frames, error, mapId, history } = replay
  const trace = 'traces/' + id + '.json'
  save(join(out, trace), { id, mapId, moves, status, history })
  return { id, status, elapsedMs, frames, error, trace }
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { status: { type: 'boolean' }, map: { type: 'string' } },
  })
  if (values.status) {
    if (positionals.length || values.map !== undefined) throw Error(usage)
    return query({ op: 'status' })
  }
  if (positionals.length !== 1 || values.map === '') throw Error(usage)
  const source = readSolver(positionals[0])
  const deck = await query({ op: 'maps' })
  if (deck.type !== 'maps') throw Error('缺少公开地图')
  const maps = deck.maps.filter(({ id }) => !values.map || id === values.map)
  if (!maps.length) throw Error('找不到公开地图，请使用 node test.ts --status 查看编号')
  mkdirSync('dev-runs', { recursive: true, mode: 0o700 })
  const out = mkdtempSync(join('dev-runs', 'run-'))
  mkdirSync(join(out, 'traces'))
  mkdirSync(join(out, 'maps'))
  const results = []
  for (const item of maps) results.push(await trial(out, source, item))
  const passed = results.filter((result) => result.status === 'ok').length
  const report = { passed, total: results.length, results }
  save(join(out, 'report.json'), report)
  return { out, ...report }
}

try {
  console.log(JSON.stringify(await main(), null, 2))
} catch (error) {
  console.error((error as Error).message)
  process.exitCode = 1
}
