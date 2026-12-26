import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { connect, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import { test, type TestContext } from 'node:test'
import { promisify } from 'node:util'
import { POKER_ENGINE, pokerSeeds } from '@llmbench/engine/poker'

const cli = join(import.meta.dirname, '../tools/poker-rogue/serve.mjs')
const quotaUrl = new URL('../tools/poker-rogue/quota.mjs', import.meta.url).href
const { openQuota } = await import(quotaUrl)
const quota = (used: number) => ({ limit: 1000, used, remaining: 1000 - used })
const privateFields = /DEMO29|TEST123|"seed"|drawPile|fullDeck|"debug"|not-part-of-decide/

function directory(t: TestContext) {
  const path = mkdtempSync(join(tmpdir(), 'poker-dev-'))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  return path
}

test('新版任务独立计数，保留试行记录，重启后余额不变', (t) => {
  const state = directory(t)
  const pilot = new DatabaseSync(join(state, 'quota.sqlite'))
  try {
    pilot.exec(
      "CREATE TABLE usage(model TEXT PRIMARY KEY, used INTEGER); INSERT INTO usage VALUES('model-a',3)",
    )
    const current = openQuota(state, 'model-a')
    try {
      assert.deepEqual(current.status(), quota(0))
      assert.deepEqual(current.reserve(5), { offset: 0, quota: quota(5) })
    } finally {
      current.close()
    }
    const reopened = openQuota(state, 'model-a')
    try {
      assert.deepEqual(reopened.status(), quota(5))
      assert.equal(pilot.prepare('SELECT used FROM usage WHERE model=?').get('model-a')?.used, 3)
    } finally {
      reopened.close()
    }
  } finally {
    pilot.close()
  }
})

test('开发额度与种子一一对应，正式种子完全独立', (t) => {
  const dev = pokerSeeds(true)
  assert.equal(dev.length, 1000)
  assert.deepEqual(dev.slice(0, 3), ['DEMO296', 'DEMO297', 'DEMO298'])
  assert.equal(new Set([...dev, ...pokerSeeds()]).size, 2000)
  const state = directory(t)
  const a = openQuota(state, 'model-a')
  const b = openQuota(state, 'model-b')
  try {
    assert.deepEqual(a.status(), quota(0))
    for (const n of [-1, 0, 1.5, 1001]) assert.throws(() => a.reserve(n))
    assert.deepEqual(a.reserve(999), { offset: 0, quota: quota(999) })
    assert.throws(() => a.reserve(2), /额度/)
    assert.deepEqual(a.reserve(1), { offset: 999, quota: quota(1000) })
    assert.throws(() => a.reserve(1), /额度/)
    assert.deepEqual(b.reserve(1000), { offset: 0, quota: quota(1000) })
  } finally {
    a.close()
    b.close()
  }
  const again = openQuota(state, 'model-a')
  try {
    assert.deepEqual(again.status(), quota(1000))
    assert.throws(() => again.reserve(1), /额度/)
  } finally {
    again.close()
  }
})

test('同一模型的多个服务进程不能重复领取种子或超扣', async (t) => {
  const state = directory(t)
  const db = openQuota(state, 'model-a')
  try {
    db.reserve(980)
    const code = `
      import { openQuota } from ${JSON.stringify(quotaUrl)}
      const db = openQuota(process.argv[1], 'model-a')
      try { console.log(db.reserve(10).offset) }
      catch (e) { if (!/额度/.test(e.message)) throw e; console.log(-1) }
      finally { db.close() }`
    const attempts = await Promise.all(
      Array.from({ length: 4 }, async () => {
        const { stdout } = await promisify(execFile)(
          process.execPath,
          ['--input-type=module', '-e', code, state],
          { timeout: 5000 },
        )
        return Number(stdout)
      }),
    )
    assert.deepEqual(
      attempts.sort((a, b) => a - b),
      [-1, -1, 980, 990],
    )
    assert.deepEqual(db.status(), quota(1000))
  } finally {
    db.close()
  }
})

// Probe only the test environment. Failures in the service itself must still fail the test.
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

function fixture(t: TestContext) {
  const root = directory(t)
  const engine = join(root, 'engine')
  const server = join(engine, 'src', 'server')
  mkdirSync(server, { recursive: true })
  copyFileSync(
    join(import.meta.dirname, 'fixtures/poker-runner/engine.mjs'),
    join(server, 'index.ts'),
  )
  writeFileSync(join(engine, 'package.json'), JSON.stringify({ type: 'module', version: '0.1.0' }))
  const agent = join(root, 'work', 'submission')
  mkdirSync(agent, { recursive: true })
  copyFileSync(join(import.meta.dirname, 'fixtures/poker-runner/main.mjs'), join(agent, 'main.mjs'))
  writeFileSync(
    join(agent, 'agent.json'),
    JSON.stringify({
      name: '测试策略',
      command: ['node', 'main.mjs', 'normal', 'one argument'],
    }),
  )
  return root
}

test('引擎适配器读取清单声明的入口，兼容未构建的源码，拒绝错误目录', async (t) => {
  const { resolveEngine, engineApi } = await import(
    new URL('../tools/poker-rogue/engine.mjs', import.meta.url).href
  )
  const root = join(fixture(t), 'engine')
  const manifest = join(root, 'package.json')
  const bin = { 'poker-rogue-engine': 'cli.mjs' }
  const pkg = { version: POKER_ENGINE, bin, exports: { '.': { default: './api.mjs' } } }
  writeFileSync(manifest, JSON.stringify(pkg))
  assert.equal(resolveEngine(root).server, join(root, 'src/server/index.ts'))
  writeFileSync(join(root, 'cli.mjs'), '')
  writeFileSync(join(root, 'api.mjs'), 'export const id = "public"')
  assert.equal(resolveEngine(root).server, join(root, 'cli.mjs'))
  assert.equal((await engineApi(root)).id, 'public')
  writeFileSync(
    manifest,
    JSON.stringify({ ...pkg, bin: { 'poker-rogue-engine': '../outside.mjs' } }),
  )
  assert.throws(() => resolveEngine(root), /引擎目录内/)
  writeFileSync(manifest, '{')
  assert.throws(() => resolveEngine(root), /package.json/)
  const empty = directory(t)
  writeFileSync(join(empty, 'package.json'), JSON.stringify(pkg))
  assert.throws(() => resolveEngine(empty), /JSON Lines/)
})

test('模型工作目录不能包含本地引擎或计数库', async (t) => {
  const root = fixture(t)
  const engine = join(root, 'engine')
  const state = join(root, 'state')
  for (const work of [root, engine, state]) {
    await assert.rejects(
      promisify(execFile)(
        process.execPath,
        [cli, '--engine', engine, '--state', state, '--model', 'model-a', '--workspace', work],
        { timeout: 3000 },
      ),
      /模型工作目录/,
    )
  }
})

test('开发命令和冒烟试跑从同一模型已预留的位置继续', async (t) => {
  const root = fixture(t)
  const state = join(root, 'state')
  const agent = join(root, 'work', 'submission')
  const evaluate = join(import.meta.dirname, '../tools/poker-rogue/evaluate.mjs')
  const args = [
    '--engine',
    join(root, 'engine'),
    '--agent',
    agent,
    '--model',
    'model-a',
    '--state',
    state,
  ]
  const ledger = openQuota(state, 'model-a')
  try {
    ledger.reserve(1)
    for (const [mode, used] of [
      ['smoke', 2],
      ['dev', 3],
    ] as const) {
      const out = join(root, mode)
      await promisify(execFile)(
        process.execPath,
        [evaluate, ...args, '--mode', mode, '--games', '1', '--out', out],
        { timeout: 5000 },
      )
      const report = JSON.parse(readFileSync(join(out, 'report.json'), 'utf8'))
      assert.deepEqual(report.quota, quota(used))
      assert.equal(report.games[0].seed, pokerSeeds(true)[used - 1])
      assert.deepEqual(ledger.status(), quota(used))
    }
  } finally {
    ledger.close()
  }
})

type Endpoint = { port: number; token: string }
function start(root: string, workspace?: string) {
  const args = ['--engine', join(root, 'engine'), '--model', 'model-a']
  if (workspace) args.push('--workspace', workspace)
  return launch(root, args)
}

async function launch(root: string, args: string[]) {
  const child = spawn(process.execPath, [cli, ...args, '--state', join(root, 'state')], {
    cwd: root,
    env: { ...process.env, ENGINE_ROOT: '' },
    timeout: 15000,
  })
  const done = once(child, 'exit')
  const stop = async () => {
    child.kill()
    await done
  }
  let logs = ''
  child.stderr.on('data', (chunk) => (logs += chunk))
  try {
    const lines = createInterface({ input: child.stdout })
    const first = await lines[Symbol.asyncIterator]().next()
    assert.ok(!first.done, logs)
    const { config, port, model } = JSON.parse(first.value)
    const endpoint: Endpoint = JSON.parse(readFileSync(config, 'utf8'))
    if (process.platform !== 'win32') assert.equal(statSync(config).mode & 0o077, 0)
    assert.deepEqual(Object.keys(endpoint).sort(), ['port', 'token'])
    assert.equal(port, endpoint.port)
    assert.ok(endpoint.token && !first.value.includes(endpoint.token))
    return { ...endpoint, stop, config, model }
  } catch (error) {
    await stop()
    throw error
  }
}

test('默认服务使用锁定版本的引擎，准备本地任务包并完成一局示例', async (t) => {
  if (!(await loopback(t))) return
  const root = directory(t)
  const server = await launch(root, [])
  try {
    const cwd = join(root, 'runs/poker-local')
    assert.equal(server.model, 'local')
    assert.equal(realpathSync(server.config), realpathSync(join(cwd, '.poker-dev.json')))
    const client = async (...args: string[]) => {
      const { stdout } = await promisify(execFile)(process.execPath, ['test.mjs', ...args], {
        cwd,
        env: { ...process.env, POKER_DEV_CONFIG: '' },
        timeout: 10000,
      })
      return JSON.parse(stdout)
    }
    assert.deepEqual((await client('--status')).quota, quota(0))
    const result = await client('./examples', '--games', '1')
    assert.equal(result.summary.completed, 1)
    assert.deepEqual(result.quota, quota(1))
    const report = readFileSync(join(cwd, result.out, 'report.json'), 'utf8')
    assert.doesNotMatch(report, privateFields)
    assert.ok(!report.includes(server.token))
    assert.equal(JSON.parse(report).games[0].attempt, 1)
  } finally {
    await server.stop()
  }
})

function begin({ port, token }: Endpoint, request: object) {
  const socket = connect(port, '127.0.0.1')
  socket.setTimeout(4000, () => socket.destroy())
  const lines = createInterface({ input: socket })[Symbol.asyncIterator]()
  const write = (value: object) => socket.write(JSON.stringify(value) + '\n')
  write({ token, ...request })
  async function read() {
    const line = await lines.next()
    assert.ok(!line.done, '服务提前断开')
    assert.doesNotMatch(line.value, privateFields)
    assert.ok(!line.value.includes(token))
    return JSON.parse(line.value)
  }
  return { read, write, close: () => socket.destroy() }
}

async function first(endpoint: Endpoint, request: object) {
  const client = begin(endpoint, request)
  try {
    return await client.read()
  } finally {
    client.close()
  }
}

test('黑盒拒绝未授权、选种和改模式，繁忙时可查额度，断线重启也不返还额度', async (t) => {
  if (!(await loopback(t))) return
  const root = fixture(t)
  const workspace = join(root, 'work')
  const server = await start(root, workspace)
  const run = { op: 'run', games: 2 }
  try {
    for (const extra of [
      { token: 'bad' },
      { seed: 'TEST1234' },
      { mode: 'paired' },
      { model: 'model-b' },
      { games: 0 },
      { games: 1001 },
    ])
      assert.equal((await first(server, { ...run, ...extra })).type, 'error')
    assert.equal((await first(server, { op: 'status', token: 'bad' })).type, 'error')
    const before = await first(server, { op: 'status' })
    assert.equal(before.type, 'status')
    assert.deepEqual(before.quota, quota(0))
    const client = begin(server, run)
    try {
      const ready = await client.read()
      assert.equal(ready.type, 'ready')
      assert.deepEqual(ready.quota, quota(2))
      assert.equal((await client.read()).attempt, 1)
      assert.equal((await first(server, run)).type, 'error')
      assert.deepEqual((await first(server, { op: 'status' })).quota, quota(2))
    } finally {
      client.close()
    }
  } finally {
    await server.stop()
  }
  const restarted = await start(root, workspace)
  try {
    assert.notEqual(restarted.token, server.token)
    assert.equal((await first(restarted, { ...run, token: server.token })).type, 'error')
    assert.equal((await first(restarted, { ...run, games: 999 })).type, 'error')
    assert.deepEqual((await first(restarted, { op: 'status' })).quota, quota(2))
    const kit = join(workspace, 'test.mjs')
    const runClient = (...args: string[]) =>
      promisify(execFile)(process.execPath, [kit, ...args], {
        cwd: workspace,
        timeout: 5000,
        env: { ...process.env, POKER_DEV_CONFIG: '' },
      })
    const options = ['./submission', '--games', '1', '--out', 'report']
    const { stdout, stderr } = await runClient(...options)
    assert.deepEqual(JSON.parse(stdout).quota, quota(3))
    const games = readFileSync(join(workspace, 'report', 'games.jsonl'), 'utf8')
    const report = readFileSync(join(workspace, 'report', 'report.json'), 'utf8')
    const trace = readFileSync(join(workspace, 'report', 'traces', '3.jsonl'), 'utf8')
    const logs = stdout + stderr + report + games + trace
    assert.ok(!logs.includes(restarted.token))
    assert.doesNotMatch(logs, privateFields)
    assert.deepEqual(JSON.parse(report).games, [JSON.parse(games)])
    assert.equal(JSON.parse(games).attempt, 3)
    const steps = trace
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    assert.deepEqual(steps[1].hand, ['KH', '?'])
    assert.equal(steps.at(-1).status, 'loss')
    await assert.rejects(runClient(...options), /已存在/)
    assert.deepEqual(JSON.parse((await runClient('--status')).stdout).quota, quota(3))
  } finally {
    await restarted.stop()
  }
})

test('黑盒按预留顺序转发可见局面和预览，策略异常后继续完成本批', async (t) => {
  if (!(await loopback(t))) return
  const server = await start(fixture(t))
  const client = begin(server, { op: 'run', games: 3 })
  try {
    assert.deepEqual((await client.read()).quota, quota(3))
    const statuses: string[] = []
    let attempt = 0,
      last = 0,
      previews = 0
    for (;;) {
      const row = await client.read()
      if (row.type === 'start') {
        assert.equal(row.attempt, ++attempt)
      } else if (row.type === 'exchange') {
        const { seq, message } = row
        assert.ok(Number.isInteger(seq) && seq > last)
        // Ignore a late reply from the first game after the next one has started.
        if (attempt === 2 && last === 1) client.write({ seq: last, failure: 'protocol_error' })
        last = seq
        const { type, id } = message
        if (type === 'finish') client.write({ seq, reply: null })
        else if (attempt === 1) client.write({ seq, failure: 'agent_error' })
        else if (type === 'preview') {
          previews++
          assert.deepEqual(message.previews[0], { hidden: true })
          client.write({ seq, reply: { id, action: { type: 'PLAY_HAND', indices: [0] } } })
        } else {
          assert.equal(type, 'decide')
          assert.equal(message.observation.observation, 'player')
          const reply =
            message.observation.phase === 'PLAYING_BLIND'
              ? { id, preview: [[1], [0]] }
              : { id, action: message.actions[0] }
          client.write({ seq, reply })
        }
      } else if (row.type === 'game') {
        assert.equal(row.game.attempt, attempt)
        statuses.push(row.game.status)
      } else {
        assert.equal(row.type, 'summary')
        assert.deepEqual(row.quota, quota(3))
        assert.deepEqual(statuses, ['agent_error', 'win', 'loss'])
        assert.equal(previews, 10)
        assert.equal(row.summary.completed, 2)
        assert.deepEqual(row.distribution, { agent_error: 1, win: 1, loss: 1 })
        break
      }
    }
  } finally {
    client.close()
    await server.stop()
  }
})
