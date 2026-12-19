import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  Action,
  Game,
  MapBuilder,
  preview,
  verify,
  VERSION,
  UNIT,
} from '../packages/engine/switchrun/sdk.ts'
import { levels } from '../packages/engine/switchrun/levels.ts'
import { solutions } from '../packages/engine/switchrun/solutions.ts'

test('SDK 制图、成本、移动物配置和预览使用与网站相同的规则', () => {
  assert.throws(() => new MapBuilder(64, 32))
  const builder = new MapBuilder(16, 10, '<b>name</b>')
  builder.fill(0, 8, 16, 2, '#').setSpawn(0, 7).setSpawn(1, 7).setGoal(13, 7)
  builder.set(5, 3, '<').setMotion(5, 3, 'y', 180)
  assert.equal(builder.cost(), 10)
  assert.throws(() => builder.setMotion(2, 3, 'x', 60))
  assert.throws(() => builder.set(1, 1, '!'))
  assert.throws(() => builder.fill(4, 3, 13, 1, '.'))
  assert.equal(builder.validate().errors.length, 0)
  const level = builder.export()
  assert.equal(level.version, VERSION)
  const game = new Game(level)
  assert.equal(game.getTile(0, 7), '.')
  assert.equal(game.getTile(1, 7), 'S')
  assert.equal(game.isSolid(4, 8), true)
  assert.equal(game.getEntities()[0].top, 3 * UNIT)
  assert.equal(game.getEntities(90)[0].top, 6 * UNIT)
  assert.match(preview(level), /&lt;/)
  assert.doesNotMatch(preview(level), /<b>name/)
  builder.set(5, 3, '.')
  assert.equal(builder.export().motion, undefined)
  builder.fill(0, 0, 16, 7, '^')
  assert.equal(builder.cost(), 112)
  assert.throws(() => builder.export(), /预算/)
})

test('SDK 快照与分支互相隔离，模拟、地图绑定和校验结果一致', () => {
  const level = levels[1]
  const game = new Game(level)
  const start = game.snapshot()
  const key = game.stateKey()
  const inputs = solutions[1].flatMap(([count, input]) => Array(count).fill(input))
  const branch = game.clone()
  game.step(Action.JUMP)
  assert.equal(branch.stateKey(), key)
  assert.notEqual(game.stateKey(), key)
  game.restore(start)
  start.x = 12345
  assert.equal(game.stateKey(), key)
  assert.equal(game.simulate(inputs).status, 'won')
  for (const input of inputs) branch.step(input)
  assert.equal(branch.stateKey(), game.stateKey())
  assert.equal(game.isFinished(), true)
  assert.equal(game.isDead(), false)
  assert.equal(game.reset().frame, 0)
  const replay = game.replay(solutions[1])
  const report = verify(level, replay)
  assert.ok(report.valid)
  assert.equal(report.frames, 554)
  assert.equal(report.history.length, 555)
  assert.equal(report.switchActivations, 3)
  assert.equal(verify(levels[0], replay).valid, false)
  assert.equal(verify(levels[1], [[1, Action.RIGHT]]).failureFrame, 1)
})

function invoke(cwd: string, args: string[], status = 0) {
  const result = spawnSync(process.execPath, args, { cwd, encoding: 'utf8', timeout: 10000 })
  assert.equal(result.status, status, result.stderr + result.stdout)
  return result.stdout || result.stderr
}
const cli = fileURLToPath(new URL('../packages/engine/switchrun/cli.ts', import.meta.url))

test('出题和解题目录脱离仓库可用。成绩从输入重算，公开文件与私有证明隔离', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'switchrun-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const creator = join(dir, 'creator')
  const solver = join(dir, 'solver')
  const run = (...args: string[]) => JSON.parse(invoke(dir, [cli, ...args]))
  run('kit', 'creator', '--out', creator)
  invoke(creator, ['examples/create.ts'])
  assert.equal(
    JSON.parse(invoke(creator, ['sdk/check.ts', 'validate', 'examples/map.json'])).cost,
    0,
  )
  assert.equal(
    JSON.parse(
      invoke(creator, ['sdk/check.ts', 'verify', 'examples/map.json', 'examples/solution.json']),
    ).frames,
    114,
  )
  const write = (file: string, data: unknown) =>
    writeFileSync(join(dir, file), JSON.stringify(data))
  write('map.json', { ...levels[1], referenceFrames: 1 })
  write('proof.json', solutions[1])
  const published = run('publish-map', 'map.json', 'proof.json', '--out', 'published')
  assert.equal(published.mode, 'hidden')
  assert.ok(!('referenceFrames' in published))
  const publicMap = JSON.parse(readFileSync(published.publicMap, 'utf8'))
  assert.deepEqual(publicMap, { version: VERSION, ...levels[1] })
  const known = run('publish-map', 'map.json', 'proof.json', '--mode', 'public', '--out', 'known')
  assert.equal(known.referenceFrames, 554)
  assert.equal(known.mapId, published.mapId)
  assert.deepEqual(JSON.parse(readFileSync(known.publicMap, 'utf8')), {
    ...publicMap,
    referenceFrames: 554,
  })
  const proof = JSON.parse(readFileSync(published.privateSolution, 'utf8'))
  assert.equal(proof.mapId, published.mapId)
  assert.deepEqual(proof.moves, solutions[1])
  const hidden = run('kit', 'solver', known.publicMap, '--out', solver)
  assert.equal(hidden.mode, 'hidden')
  assert.ok(!('referenceFrames' in hidden))
  assert.deepEqual(readdirSync(solver).sort(), [
    'RULES.md',
    'SDK.md',
    'TASK.md',
    'map.json',
    'package.json',
    'sdk',
    'submission',
  ])
  assert.deepEqual(readdirSync(join(solver, 'submission')), [])
  assert.deepEqual(readdirSync(join(solver, 'sdk')).sort(), [
    'check.ts',
    'game.ts',
    'judge.ts',
    'sdk.ts',
  ])
  assert.deepEqual(JSON.parse(readFileSync(join(solver, 'map.json'), 'utf8')), publicMap)
  assert.match(readFileSync(join(solver, 'TASK.md'), 'utf8'), /隐藏参考成绩/)
  const visible = run('kit', 'solver', published.publicMap, '--mode', 'public', '--out', 'visible')
  assert.equal(visible.referenceFrames, 554)
  assert.match(readFileSync(join(visible.dir, 'TASK.md'), 'utf8'), /公开参考成绩/)
  assert.deepEqual(JSON.parse(readFileSync(join(visible.dir, 'map.json'), 'utf8')), {
    ...publicMap,
    referenceFrames: 554,
  })
  assert.equal(
    JSON.parse(
      invoke(
        dir,
        [cli, 'kit', 'solver', published.publicMap, '--mode', 'invalid', '--out', 'invalid'],
        1,
      ),
    ).valid,
    false,
  )
  assert.equal(existsSync(join(dir, 'invalid')), false)
  const report = JSON.parse(
    invoke(solver, [
      'sdk/check.ts',
      'verify',
      'map.json',
      published.privateSolution,
      '--trace',
      'trace.json',
      '--preview',
      'preview.svg',
    ]),
  )
  assert.equal(report.valid, true)
  assert.equal(JSON.parse(readFileSync(join(solver, 'trace.json'), 'utf8')).length, 555)
  assert.match(readFileSync(join(solver, 'preview.svg'), 'utf8'), /<polyline/)
  assert.match(
    invoke(dir, [cli, 'kit', 'solver', published.publicMap, '--out', solver], 1),
    /EEXIST/,
  )
  assert.equal(
    run(
      'kit',
      'solver',
      'map.json',
      '--solution',
      'proof.json',
      '--mode',
      'public',
      '--out',
      'direct',
    ).referenceFrames,
    554,
  )
  write('published/private/solution.json', { ...proof, moves: [[1, 2]] })
  const rejected = invoke(dir, [cli, 'kit', 'solver', published.publicMap, '--out', 'tampered'], 1)
  assert.equal(JSON.parse(rejected).valid, false)
  assert.equal(existsSync(join(dir, 'tampered')), false)
})

test('缺少证明、解法无效或地图含未知字段时拒绝发包', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'switchrun-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const invalid = (...args: string[]) => JSON.parse(invoke(dir, [cli, ...args, '--out', 'bad'], 1))
  const map = { ...levels[0], referenceFrames: 362 }
  writeFileSync(join(dir, 'map.json'), JSON.stringify(map))
  assert.equal(invalid('kit', 'solver', 'map.json').valid, false)
  writeFileSync(join(dir, 'proof.json'), '[[1,2]]')
  assert.equal(invalid('publish-map', 'map.json', 'proof.json').valid, false)
  const failure = JSON.parse(invoke(dir, [cli, 'verify', 'map.json', 'proof.json'], 1))
  assert.equal(failure.failureFrame, 1)
  assert.match(failure.error, /未能通关/)
  writeFileSync(join(dir, 'map.json'), JSON.stringify({ ...map, solution: solutions[0] }))
  const diagnostic = JSON.parse(invoke(dir, [cli, 'validate', 'map.json'], 1))
  assert.ok(diagnostic.errors.some((e: { message: string }) => e.message.includes('未知字段')))
  writeFileSync(join(dir, 'proof.json'), JSON.stringify(solutions[0]))
  assert.equal(invalid('publish-map', 'map.json', 'proof.json').valid, false)
  assert.equal(existsSync(join(dir, 'bad')), false)
})
