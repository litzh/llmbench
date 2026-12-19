import { unzipSync } from 'fflate'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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

test('kit 命令仅分发求解器包，制图包独立生成，两者均拒绝覆盖文件', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'sr-task-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const path = join(cwd, 'offline.zip')
  const args = [cli, 'kit', '--out', path]
  const result = JSON.parse(invoke(cwd, args))
  assert.equal(result.path, path)
  const files = unzipSync(readFileSync(path))
  assert.ok(files['TASK.md'] && files['examples/solver.ts'] && files['test.ts'])
  assert.equal(files['sdk/game.ts'], undefined)
  assert.equal(JSON.parse(invoke(cwd, args, 1)).valid, false)
  const designer = join(cwd, 'designer.zip')
  const build = [cli, 'designer-kit', '--out', designer]
  assert.equal(JSON.parse(invoke(cwd, build)).path, designer)
  const author = unzipSync(readFileSync(designer))
  assert.ok(author['sdk.ts'] && author['calibrate.ts'] && !author['test.ts'])
  assert.equal(JSON.parse(invoke(cwd, build, 1)).valid, false)
  for (const mode of ['solver', 'creator', 'designer', 'program']) {
    assert.equal(JSON.parse(invoke(cwd, [cli, 'kit', mode], 1)).valid, false)
  }
})
test('组织者可用 CLI 校验地图和通关证明，失败时能定位并检查轨迹', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'sr-verify-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  writeFileSync(join(cwd, 'map.json'), JSON.stringify(levels[1]))
  writeFileSync(join(cwd, 'proof.json'), JSON.stringify(solutions[1]))
  const validation = JSON.parse(invoke(cwd, [cli, 'validate', 'map.json', '--preview', 'out.svg']))
  assert.equal(validation.valid, true)
  assert.match(readFileSync(join(cwd, 'out.svg'), 'utf8'), /<svg/)
  const args = [cli, 'verify', 'map.json', 'proof.json']
  const report = JSON.parse(invoke(cwd, [...args, '--trace', 'frames.json']))
  assert.equal(report.mapId, validation.mapId)
  assert.equal(report.frames, 554)
  assert.equal(JSON.parse(readFileSync(join(cwd, 'frames.json'), 'utf8')).length, 555)
  writeFileSync(join(cwd, 'proof.json'), '[[1,2]]')
  assert.equal(JSON.parse(invoke(cwd, args, 1)).failureFrame, 1)
  writeFileSync(join(cwd, 'map.json'), JSON.stringify({ ...levels[1], extra: 1 }))
  assert.equal(JSON.parse(invoke(cwd, [cli, 'validate', 'map.json'], 1)).valid, false)
})
