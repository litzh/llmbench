import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { connect, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { test, type TestContext } from 'node:test'
import { promisify } from 'node:util'
import { developmentDeck } from '../packages/engine/switchrun/development.ts'
import { compile, initial, step, verify } from '../packages/engine/switchrun/game.ts'
import { kitFiles } from '../packages/engine/switchrun/kit.ts'
import { sprint } from '../packages/engine/switchrun/solutions.ts'

const cli = join(import.meta.dirname, '../packages/engine/switchrun/cli.ts')
const privateFields =
  /referenceFrames|author|sourceCode|proof|solverSource|solution|credentials|node_modules/
const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'))
const invoke = (cwd: string, ...args: string[]) =>
  promisify(execFile)(process.execPath, args, { cwd, timeout: 10_000 })

function directory(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'switchrun-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}

function unpack(root: string) {
  const files = kitFiles()
  for (const [name, text] of Object.entries(files)) {
    const path = join(root, name)
    mkdirSync(name.endsWith('/') ? path : dirname(path), { recursive: true })
    if (!name.endsWith('/')) writeFileSync(path, text)
  }
  return files
}

test('任务包只含说明、声明、空示例和本机工具，脱离仓库可检查提交', async (t) => {
  const cwd = directory(t)
  const files = unpack(cwd)
  assert.deepEqual(Object.keys(files).sort(), [
    'API.md',
    'RULES.md',
    'TASK.md',
    'check.ts',
    'client.ts',
    'examples/solver.ts',
    'execute.ts',
    'package.json',
    'runner-worker.mjs',
    'submission/',
    'test.ts',
    'types.ts',
  ])
  assert.doesNotMatch(
    Object.values(files).join('\n'),
    /\.\.\/|sdk\/|class Game|function step\(|referenceFrames|author\.json|solution\.json|function judge\(/i,
  )
  assert.deepEqual(readdirSync(join(cwd, 'submission')), [])
  const example = await invoke(cwd, 'check.ts', 'examples/solver.ts')
  assert.equal(JSON.parse(example.stdout).status, 'unsolved')
  await assert.rejects(invoke(cwd, 'test.ts', '--status'), /未配置/)
  const secret = 'fake-secret'
  writeFileSync(join(cwd, '.switchrun-dev.json'), 'invalid-' + secret)
  await assert.rejects(
    invoke(cwd, 'test.ts', '--status'),
    (error: Error) => !error.message.includes(secret),
  )
  const solver = 'submission/solver.ts'
  writeFileSync(
    join(cwd, solver),
    `
    import type { Solve } from '../types.ts'
    export const solve: Solve = async (map, budget) => {
      if (process.env.HOME || process.env.PATH || process.getBuiltinModule || globalThis.fetch) throw Error()
      if (process.permission.has('child') || process.permission.has('fs.write')) throw Error()
      if (process.permission.has('fs.read', ${JSON.stringify(join(cwd, '.switchrun-dev.json'))})) throw Error()
      if (budget.timeMs !== 30000 || 'referenceFrames' in map) throw Error()
      return [[1, 2]]
    }
  `,
  )
  const checked = JSON.parse((await invoke(cwd, 'check.ts', solver)).stdout)
  assert.equal(checked.valid, true)
  assert.deepEqual(checked.moves, [[1, 2]])
  for (const source of [
    'export default () => []',
    'import "node:fs"; export const solve = () => []',
    'export const solve = () => ({ moves: [] })',
    'export const solve = () => [[1,3]]',
    'export const solve = () => [[3600,0],[1,1]]',
    'export const solve = () => [[0,2]]',
    'export const solve = () => [[1.5, 0]]',
    ' '.repeat(512 * 1024 + 1),
  ]) {
    writeFileSync(join(cwd, solver), source)
    await assert.rejects(invoke(cwd, 'check.ts', solver), { code: 1 })
  }
})

test('服务拒绝向混杂目录、链接目录或已改动的任务包写入', async (t) => {
  const root = directory(t)
  const other = join(root, 'other')
  mkdirSync(other)
  const start = (dir: string) => invoke(root, cli, 'serve', '--workspace', dir)
  await assert.rejects(start(root), /工作目录/)
  const linked = join(root, 'linked')
  symlinkSync(other, linked)
  await assert.rejects(start(linked), /独立工作目录/)
  const work = join(root, 'work')
  mkdirSync(work)
  symlinkSync(other, join(work, 'submission'))
  await assert.rejects(start(work), /符号链接|工作目录/)
  assert.deepEqual(readdirSync(other), [])
  const outdated = join(root, 'outdated')
  mkdirSync(outdated)
  writeFileSync(join(outdated, 'TASK.md'), 'saved')
  await assert.rejects(start(outdated), /不一致/)
  assert.equal(readFileSync(join(outdated, 'TASK.md'), 'utf8'), 'saved')
  assert.deepEqual(readdirSync(outdated), ['TASK.md'])
  assert.equal(existsSync(join(outdated, '.switchrun-dev.json')), false)
  const parent = join(root, 'runs', 'switchrun')
  await assert.rejects(start(parent), /独立工作目录/)
  assert.equal(existsSync(parent), false)
  const privateDir = join(parent, 'private')
  mkdirSync(privateDir, { recursive: true })
  const alias = join(root, 'alias')
  symlinkSync(privateDir, alias)
  await assert.rejects(start(join(alias, 'nested', 'work')), /独立工作目录/)
  assert.deepEqual(readdirSync(privateDir), [])
})

// Only skip if loopback itself is prohibited. Any failure in the service is a test failure.
async function loopback(t: TestContext) {
  const probe = createServer()
  try {
    probe.listen(0, '127.0.0.1')
    await once(probe, 'listening')
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error
    t.skip('当前沙箱禁止监听本机回环端口（EPERM）')
    return false
  } finally {
    if (probe.listening) probe.close()
  }
}

type Endpoint = { port: number; token: string }
async function start(t: TestContext, cwd: string, workspace?: string) {
  const args = workspace ? ['--workspace', workspace, '--model', 'test-model'] : []
  const child = spawn(process.execPath, [cli, 'serve', ...args], { cwd, timeout: 30_000 })
  const exited = once(child, 'exit')
  const stop = async () => {
    child.kill()
    await exited
  }
  t.after(stop)
  let logs = ''
  child.stderr.on('data', (chunk: Buffer) => (logs += chunk.toString()))
  const line = await createInterface({ input: child.stdout })[Symbol.asyncIterator]().next()
  assert.ok(!line.done, logs)
  const ready = JSON.parse(line.value)
  assert.equal(ready.model, workspace ? 'test-model' : 'local')
  const config = join(workspace ?? join(cwd, 'runs/switchrun/dev'), '.switchrun-dev.json')
  assert.equal(statSync(config).mode & 0o777, 0o600)
  const endpoint: Endpoint = read(config)
  assert.match(endpoint.token, /^[a-f0-9]{64}$/)
  assert.ok(endpoint.port > 0 && endpoint.port === ready.port)
  assert.ok(!line.value.includes(endpoint.token))
  return { ...endpoint, stop }
}

async function request({ port, token }: Endpoint, body: object | string) {
  const socket = connect(port, '127.0.0.1')
  socket.setTimeout(5000, () => socket.destroy())
  const line = typeof body === 'string' ? body : JSON.stringify({ token, ...body })
  socket.write(line + '\n')
  let raw = ''
  for await (const chunk of socket) raw += chunk
  assert.ok(!raw.includes(token))
  assert.doesNotMatch(raw, privateFields)
  return JSON.parse(raw)
}

test('仅可读取公开题面与复验本人按键，无模拟接口、文件路径、程序或配额', async (t) => {
  if (!(await loopback(t))) return
  const root = directory(t)
  const server = await start(t, root)
  const deck = developmentDeck()
  const { id, map } = deck[0]
  const submission = { op: 'verify', id, moves: [[1, 2]] }
  for (const message of [
    '{',
    ' '.repeat(65537),
    { op: 'status', token: 'bad' },
    { op: 'maps', token: '0'.repeat(64) },
    { op: 'maps', path: '../private' },
    { op: 'read', file: 'submission/solver.ts' },
    { op: 'step', id },
    { op: 'simulate', id },
    { op: 'run', sourceCode: 'process.exit()' },
    { ...submission, sourceCode: 'process.exit()' },
    { ...submission, id: '../private' },
    { ...submission, id: 'map-001' },
    { ...submission, moves: { moves: [] } },
    { ...submission, moves: [[1, 3]] },
    { ...submission, moves: [[3601, 0]] },
    { ...submission, state: { frame: 10 } },
    { ...submission, map },
  ])
    assert.equal((await request(server, message)).type, 'error')
  const status = { type: 'status', ids: deck.map(({ id }) => id), checks: 0 }
  assert.deepEqual(await request(server, { op: 'status' }), status)
  assert.deepEqual(await request(server, { op: 'maps' }), {
    type: 'maps',
    maps: deck.map(({ id, map }) => ({ id, map })),
  })
  const world = compile(map)
  const first = initial(world)
  for (let i = 0; i < 12; i++) {
    const result = await request(server, submission)
    assert.equal(result.status, 'invalid')
    assert.match(result.error, /未能通关/)
    assert.deepEqual(result.history, [first, step(world, first, 2)])
  }
  assert.deepEqual(await request(server, { op: 'status' }), { ...status, checks: 12 })
  const idle = await request(server, { ...submission, moves: [[3600, 0]] })
  assert.equal(idle.status, 'invalid')
  assert.equal(idle.history.length, 3601)
  assert.equal(idle.history[3600].status, 'timeout')
  const longest = Array.from({ length: 3600 }, (_, i) => [1, i % 2 ? 10 : 14])
  assert.equal((await request(server, { ...submission, moves: longest })).type, 'result')
  const report = await request(server, { ...submission, moves: sprint })
  assert.deepEqual(report, {
    type: 'result',
    status: 'ok',
    frames: verify(world, sprint).at(-1)!.frame,
    mapId: deck[0].author.mapId,
    history: verify(world, sprint),
  })
})

test('重启只更新连接凭据，客户端逐图隔离、记录本次按键和异常，报告不包含凭据', async (t) => {
  if (!(await loopback(t))) return
  const root = directory(t)
  const work = join(root, 'workspace')
  unpack(work)
  const solver = 'submission/solver.ts'
  const source = `
    let called = false
    export async function solve(map, budget) {
      if (called || budget.timeMs !== 30000 || 'referenceFrames' in map) throw Error()
      called = true
      return []
    }
  `
  writeFileSync(join(work, solver), source)
  const previous = await start(t, root, work)
  await previous.stop()
  assert.equal(existsSync(join(work, '.switchrun-dev.json')), false)
  const server = await start(t, root, work)
  assert.notEqual(previous.token, server.token)
  assert.equal((await request(server, { op: 'status', token: previous.token })).type, 'error')
  assert.equal(readFileSync(join(work, solver), 'utf8'), source)
  const client = async (...args: string[]) => {
    const { stdout, stderr } = await invoke(work, 'test.ts', ...args)
    assert.ok(!(stdout + stderr).includes(server.token))
    return JSON.parse(stdout)
  }
  const { ids } = await client('--status')
  const batch = await client(solver)
  assert.equal(batch.total, ids.length)
  assert.equal(batch.passed, 0)
  for (const entry of batch.results) assert.equal(entry.status, 'unsolved')
  const { id, map, author } = developmentDeck()[0]
  const run = async (body: string) => {
    writeFileSync(join(work, solver), 'export function solve(){' + body + '}')
    const { out, ...report } = await client(solver, '--map', id)
    const path = join(work, out)
    assert.deepEqual(read(join(path, 'report.json')), report)
    assert.deepEqual(read(join(path, 'maps', id + '.json')), map)
    const result = report.results[0]
    const trace = result.trace && read(join(path, result.trace))
    const raw = JSON.stringify({ report, trace })
    assert.ok(!raw.includes(server.token))
    assert.doesNotMatch(raw, privateFields)
    return { result, trace }
  }
  const won = await run('return ' + JSON.stringify(sprint))
  assert.equal(won.result.status, 'ok')
  assert.deepEqual(won.trace, {
    id,
    mapId: author.mapId,
    moves: sprint,
    status: 'ok',
    history: verify(compile(map), sprint),
  })
  const lost = await run('return [[2, 10],[4,10]]')
  assert.equal(lost.result.status, 'invalid')
  assert.deepEqual(lost.trace.moves, [
    [2, 10],
    [4, 10],
  ])
  assert.equal(lost.trace.history.length, 7)
  const failed = await run('throw Error("sourceCode")')
  assert.equal(failed.result.status, 'error')
  assert.equal(failed.trace, undefined)
  const invalid = await run('return [[1,3]]')
  assert.equal(invalid.result.status, 'invalid')
  assert.equal(invalid.trace, undefined)
  assert.equal((await client('--status')).checks, ids.length + 2)
  await assert.rejects(client(solver, '--map', 'map-001'), /找不到公开地图/)

  writeFileSync(join(work, solver), 'export function solve(){throw Error("debug-tail")}')
  const { stdout, stderr } = await invoke(
    root,
    join(work, 'test.ts'),
    join(work, solver),
    '--map',
    id,
    '--debug',
  )
  const dir = join(root, JSON.parse(stdout).out)
  assert.equal(dirname(dir), join(work, 'dev-runs'))
  assert.match(stderr, /debug-tail/)
  assert.doesNotMatch(stdout + readFileSync(join(dir, 'report.json'), 'utf8'), /debug-tail/)
})

test('开发服务退出时只移除自己发布的凭据，发布失败时移除临时文件', async (t) => {
  if (!(await loopback(t))) return
  const root = directory(t)
  const work = join(root, 'workspace')
  const config = join(work, '.switchrun-dev.json')
  const first = await start(t, root, work)
  const second = await start(t, root, work)
  await first.stop()
  assert.equal(read(config).token, second.token)
  await second.stop()
  assert.equal(existsSync(config), false)
  mkdirSync(config)
  await assert.rejects(invoke(root, cli, 'serve', '--workspace', work))
  assert.deepEqual(
    readdirSync(work).filter((name) => name.startsWith('.switchrun-dev.json')),
    ['.switchrun-dev.json'],
  )
})
