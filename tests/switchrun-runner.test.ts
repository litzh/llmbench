import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { compile } from '../packages/engine/switchrun/game.ts'
import { bind } from '../packages/engine/switchrun/judge.ts'
import { levels } from '../packages/engine/switchrun/levels.ts'
import { runSolver } from '../packages/engine/switchrun/runner.ts'
import { sprint } from '../packages/engine/switchrun/solutions.ts'

const local = { sandbox: 'local', timeoutMs: 3000 } as const
const level = { ...levels[0], name: '  测试地图  ', referenceFrames: 123 }
const solution = JSON.stringify(sprint)
const solver = 'export function solve() { return ' + solution + ' }'

test('单文件求解器只收到规范化地图和时限，支持异步解法，每局独立运行', async () => {
  const source = `
    import type { Level, Move } from '../types.ts'
    let calls = 0
    export async function solve(map: Level, budget: {timeMs: number}) {
      if (++calls !== 1 || Object.keys(map).sort().join() !== 'name,rows,version'
        || map.name !== '测试地图' || JSON.stringify(budget) !== '{"timeMs":3000}'
        || process.env.PATH || process.env.HOME || process.permission.has('fs.read','..')
        || process.permission.has('fs.write') || process.permission.has('child')
        || globalThis.fetch || globalThis.WebSocket || process.getBuiltinModule) throw Error()
      const moves: Move[] = ${solution}
      const [frames, input] = moves.shift()!
      moves.unshift([1, input], [frames - 1, input])
      console.log('地图', map.name)
      return moves
    }
  `
  for (const code of [source, source, solver]) {
    const result = await runSolver(code, level, local)
    assert.equal(result.status, 'ok', result.error)
    assert.deepEqual(result.proof, bind(compile(level), sprint))
    assert.ok(Number.isInteger(result.elapsedMs) && result.elapsedMs >= 0)
  }
  assert.equal(level.referenceFrames, 123)
})

test('提交无法加载引擎、外部文件或运行时模块', async () => {
  for (const path of [
    '../sdk/game.ts',
    '../sdk/sdk.ts',
    'node:fs',
    'node:net',
    '../runner-worker.mjs',
  ]) {
    const result = await runSolver(
      'await import(' + JSON.stringify(path) + '); ' + solver,
      level,
      local,
    )
    assert.equal(result.status, 'error', path)
  }
  const baseline = "import '../sdk/game.ts'; " + solver
  const chained = await runSolver(baseline, level, {
    ...local,
    baselineGame: "import '../sdk/game.ts'",
  })
  assert.equal(chained.status, 'error')
})

test('父进程独立验算，区分空解、无效回放、伪造成绩和执行失败', async () => {
  for (const [body, status] of [
    ['return []', 'unsolved'],
    ['return [[1, 3]]', 'invalid'],
    ['return [[1, 2]]', 'invalid'],
    ['return undefined', 'invalid'],
    ['return 42n', 'invalid'],
    ['return ' + JSON.stringify(bind(compile(level), sprint)), 'invalid'],
    ['return {toJSON: () => ' + solution + '}', 'invalid'],
    ['return { version: map.version, mapId: "fake", moves: ' + solution + ' }', 'invalid'],
    ['return { moves: ' + solution + ', elapsedMs: 1, frames: 1 }', 'invalid'],
    ['throw new Error("solver failure")', 'error'],
  ]) {
    const result = await runSolver('export function solve(map) { ' + body + ' }', level, local)
    assert.equal(result.status, status, body)
    assert.equal(result.proof, undefined)
  }
  assert.equal((await runSolver('export default () => []', level, local)).status, 'error')
  const failure = await runSolver('throw Error("solver-private-log")', level, local)
  assert.equal(failure.status, 'error')
  assert.doesNotMatch(JSON.stringify(failure), /solver-private-log/)
})

test('导入模块和求解均受时限约束，拒绝超限日志与多份输出', async () => {
  for (const source of ['while (true) {}', 'export function solve() { while (true) {} }']) {
    const result = await runSolver(source, level, { ...local, timeoutMs: 60 })
    assert.equal(result.status, 'timeout')
    assert.equal(result.proof, undefined)
  }
  for (const channel of ['stderr', 'stdout']) {
    const result = await runSolver(
      `await new Promise(done => process.${channel}.write("x".repeat(65537), done)); ` + solver,
      level,
      local,
    )
    assert.equal(result.status, 'error')
    assert.match(result.error!, /64 KiB/)
  }
  const extra = await runSolver('process.stdout.write("[]\\n"); ' + solver, level, local)
  assert.equal(extra.status, 'invalid')
})

function replacePath(t: TestContext) {
  const path = process.env.PATH
  const dir = mkdtempSync(join(tmpdir(), 'switchrun-docker-'))
  process.env.PATH = dir
  t.after(() => {
    process.env.PATH = path
    rmSync(dir, { recursive: true, force: true })
  })
  return join(dir, 'docker')
}

test('未明确沙箱、非法时限和 Docker 不可用均中止评测', async (t) => {
  replacePath(t)
  for (const timeoutMs of [0, -1, 0.1, 2 ** 31, NaN])
    await assert.rejects(runSolver(solver, level, { ...local, timeoutMs }), /时限/)
  await assert.rejects(
    runSolver(solver, level, { ...local, sandbox: 'unknown' as never }),
    /沙箱|选择/,
  )
  await assert.rejects(runSolver(solver, level, { ...local, sandbox: 'docker' }), /ENOENT/)
})

test('Docker 只挂载独立目录，正常、超时及启动失败都强制清理容器和临时文件', async (t) => {
  // Fake only the Docker CLI. Its attached process runs the real worker, so
  // timeout and cleanup are exercised without access to a daemon or image.
  const file = replacePath(t)
  const id = 'a'.repeat(64)
  writeFileSync(
    file,
    `#!${process.execPath}
    const { appendFileSync, existsSync, writeFileSync, readFileSync } = require('node:fs')
    const { pathToFileURL } = require('node:url')
    const args = process.argv.slice(2)
    appendFileSync(__filename + '.log', JSON.stringify(args) + '\\n')
    if (args[0] === 'create') {
      const mount = args.find(flag => flag.startsWith('--mount='))
      writeFileSync(__filename + '.mount', mount.split(',src=')[1].split(',dst=')[0])
      console.log('${id}')
    } else if (args[0] === 'start') {
      if (existsSync(__filename + '.fail')) process.exit(125)
      process.chdir(readFileSync(__filename + '.mount', 'utf8'))
      const { readdirSync } = require('node:fs')
      if (readdirSync('.').sort().join() !== 'package.json,runner-worker.mjs,submission'
        || readdirSync('submission').join() !== 'solver.ts') process.exit(125)
      import(pathToFileURL('runner-worker.mjs').href)
    }
  `,
    { mode: 0o755 },
  )
  const docker = { ...local, sandbox: 'docker' } as const
  assert.equal((await runSolver(solver, level, docker)).status, 'ok')
  assert.equal(
    (await runSolver('while (true) {}', level, { ...docker, timeoutMs: 60 })).status,
    'timeout',
  )
  writeFileSync(file + '.fail', '')
  await assert.rejects(runSolver(solver, level, docker), /启动失败/)
  const calls: string[][] = readFileSync(file + '.log', 'utf8')
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s))
  assert.equal(calls.length, 9)
  for (let i = 0; i < calls.length; i += 3) {
    const args = calls[i]
    assert.equal(args[0], 'create')
    for (const flag of [
      '--pull=never',
      '--read-only',
      '--network=none',
      '--cpus=1',
      '--memory=1g',
      '--user=65534:65534',
      '--cap-drop=ALL',
      'node:24-slim',
      '--permission',
    ])
      assert.ok(args.includes(flag), flag)
    const mounts = args.filter((arg) => arg.startsWith('--mount='))
    assert.equal(mounts.length, 1)
    const [, cwd] = /^--mount=type=bind,src=(.+),dst=\/work,readonly$/.exec(mounts[0])!
    assert.equal(existsSync(cwd), false)
    assert.deepEqual(calls[i + 1], ['start', '--attach', '--interactive', id])
    assert.deepEqual(calls[i + 2], ['rm', '--force', id])
  }
})

test('Docker 挂载路径按 CSV 转义，清理失败时保留已完成判定或启动异常', async (t) => {
  const file = replacePath(t)
  const previous = process.env.TMPDIR
  const dir = file + '-path,with"quote'
  mkdirSync(dir)
  process.env.TMPDIR = dir
  t.after(() => {
    if (previous === undefined) delete process.env.TMPDIR
    else process.env.TMPDIR = previous
  })
  const id = 'b'.repeat(64)
  writeFileSync(
    file,
    `#!${process.execPath}
    const { existsSync, writeFileSync } = require('node:fs')
    const [cmd, ...args] = process.argv.slice(2)
    if (cmd === 'create') {
      writeFileSync(__filename + '.mount', args.find(flag => flag.startsWith('--mount=')))
      console.log('${id}')
    } else if (cmd === 'start') {
      if (existsSync(__filename + '.fail')) process.exit(125)
      process.stdout.write('!')
      process.stdin.resume()
      process.stdin.on('end', () => console.log('[]'))
    } else if (cmd === 'rm') process.exit(1)
  `,
    { mode: 0o755 },
  )
  const start = () => runSolver(solver, level, { ...local, sandbox: 'docker' })
  await assert.rejects(start(), /清理失败.*unsolved/)
  assert.match(
    readFileSync(file + '.mount', 'utf8'),
    /^--mount=type=bind,"src=.*-path,with""quote\/switchrun-[^/]+\/work",dst=\/work,readonly$/,
  )
  writeFileSync(file + '.fail', '')
  await assert.rejects(start(), (error: AggregateError) => {
    assert.equal(error.errors.length, 2)
    assert.match(error.message, /启动失败.*清理失败/)
    return true
  })
})
