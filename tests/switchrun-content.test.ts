import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, cpSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { unzipSync, strFromU8 } from 'fflate'
import { compileSwitchRun } from '../packages/cli/switchrun.ts'
import { kitFiles } from '../packages/engine/switchrun/kit.ts'
import { compile, VERSION } from '../packages/engine/switchrun/game.ts'
import { judge, mapId } from '../packages/engine/switchrun/judge.ts'

const src = fileURLToPath(new URL('../content/benchmarks/switchrun/', import.meta.url))

test('折返钟塔只发布通过复验的作者回放，解题包不含作者信息或操作', (t) => {
  const out = mkdtempSync(join(tmpdir(), 'switchrun-creator-'))
  t.after(() => rmSync(out, { recursive: true, force: true }))
  const { info } = compileSwitchRun(src, out)
  const item = info.examples.find((e) => e.id === 'switchback-clocktower')!
  assert.equal(item.creator?.name, 'Gemini Helium')
  assert.equal(item.creator?.usage.elapsed_seconds, 716)
  assert.equal(item.solverFrames, undefined)
  const folder = join(out, 'examples', item.id)
  const read = (file: string) => JSON.parse(readFileSync(join(folder, file), 'utf8'))
  const map = read('map.json')
  const report = judge(compile(map), read('author.json'))
  assert.equal(report.valid, true)
  assert.equal(report.frames, 1194)
  assert.ok(!('referenceFrames' in map))
  assert.deepEqual(read('map-public.json'), { ...map, referenceFrames: report.frames })
  assert.equal(report.switchActivations, 4)
  assert.equal(existsSync(join(folder, 'solver.json')), false)
  assert.equal(read('review.json').code, undefined)
  const files = unzipSync(readFileSync(join(folder, 'solver.zip')))
  const decoded = Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strFromU8(v)]))
  assert.deepEqual(decoded, kitFiles('solver', map))
})

test('Kimi 的提交与折返钟塔作者同帧通关，保留独立按键和路线', (t) => {
  const out = mkdtempSync(join(tmpdir(), 'switchrun-kimi-'))
  t.after(() => rmSync(out, { recursive: true, force: true }))
  const { scoreSubmission } = compileSwitchRun(src, out)
  const read = (file: string) => JSON.parse(readFileSync(join(src, file), 'utf8'))
  const solver = read('runs/kimi-k3.1-pro-high-pi/solution.json')
  const author = read('examples/switchback-clocktower/author.json')
  assert.notDeepEqual(solver.moves, author.moves)
  assert.equal(scoreSubmission(author).frames, 1194)
  assert.deepEqual(scoreSubmission(solver), {
    mapId: author.mapId,
    frames: 1194,
    jumps: 59,
    switchActivations: 4,
  })
})

test('独立提交按绑定的地图复验，示例成绩不受影响', (t) => {
  const out = mkdtempSync(join(tmpdir(), 'switchrun-runs-'))
  t.after(() => rmSync(out, { recursive: true, force: true }))
  const { info, scoreSubmission } = compileSwitchRun(src, out)
  const example = info.examples.find((e) => e.id === 'dusk-corridor')!
  const file = join(src, 'runs/gemini-helium-high-antigravity-cli/solution.json')
  const proof = JSON.parse(readFileSync(file, 'utf8'))
  assert.deepEqual(scoreSubmission(proof), {
    mapId: example.mapId,
    frames: 3584,
    jumps: 79,
    switchActivations: 5,
  })
  assert.equal(example.solverFrames, 3583)
  assert.throws(() => scoreSubmission({ ...proof, version: '0.2' }), /版本不匹配/)
  assert.throws(() => scoreSubmission({ ...proof, mapId: 'unknown' }), /找不到/)
  assert.throws(() => scoreSubmission({ ...proof, moves: [[1, 0]] }), /未能通关/)
  assert.throws(() => scoreSubmission({ ...proof, frames: 10 }), /解法格式错误/)
})

test('网站示例重验双方解法，题包只包含公开字段和 SDK', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'switchrun-web-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const result = compileSwitchRun(src, dir)
  const example = join(dir, 'examples/dusk-corridor')
  const read = (file: string) => JSON.parse(readFileSync(join(example, file), 'utf8'))
  const map = read('map.json'),
    world = compile(map)
  assert.equal(result.info.version, VERSION)
  assert.equal(result.info.examples.find((e) => e.id === 'dusk-corridor')?.mapId, mapId(world))
  assert.ok(!('referenceFrames' in map))
  const known = read('map-public.json')
  assert.deepEqual(known, { ...map, referenceFrames: 3598 })
  assert.equal(mapId(compile(known)), mapId(world))
  for (const { prompt } of result.bank.questions) {
    assert.match(prompt, /隐藏参考成绩/)
    assert.doesNotMatch(prompt, /referenceFrames|3598|1194/)
  }
  for (const [file, frames] of [
    ['author.json', 3598],
    ['solver.json', 3583],
  ] as const) {
    const report = judge(world, read(file))
    assert.equal(report.valid, true)
    assert.equal(report.frames, frames)
    assert.equal(report.switchActivations, 5)
  }
  for (const [file, expected] of [
    [join(dir, 'creator.zip'), kitFiles('creator')],
    [join(example, 'solver.zip'), kitFiles('solver', map)],
    [join(example, 'solver-public.zip'), kitFiles('solver', known, 'public')],
  ] as const) {
    const files = unzipSync(readFileSync(file))
    assert.deepEqual(Object.keys(files).sort(), Object.keys(expected).sort())
    for (const [path, bytes] of Object.entries(files))
      assert.equal(strFromU8(bytes), expected[path])
    assert.equal(files['submission/'].length, 0)
  }
  assert.deepEqual(
    JSON.parse(readFileSync(join(dir, 'solver-template.json'), 'utf8')),
    kitFiles('solver'),
  )
  assert.deepEqual(
    JSON.parse(readFileSync(join(dir, 'solver-public-template.json'), 'utf8')),
    kitFiles('solver', undefined, 'public'),
  )
  for (const { id } of result.info.examples) {
    const hidden = unzipSync(readFileSync(join(dir, 'examples', id, 'solver.zip')))
    const visible = unzipSync(readFileSync(join(dir, 'examples', id, 'solver-public.zip')))
    const referenceFrames = id === 'dusk-corridor' ? 3598 : 1194
    for (const bytes of Object.values(hidden)) assert.doesNotMatch(strFromU8(bytes), /3598|1194/)
    assert.match(strFromU8(hidden['TASK.md']), /隐藏参考成绩/)
    assert.match(strFromU8(visible['TASK.md']), /公开参考成绩/)
    const level = JSON.parse(strFromU8(hidden['map.json']))
    assert.ok(!('referenceFrames' in level))
    assert.deepEqual(JSON.parse(strFromU8(visible['map.json'])), { ...level, referenceFrames })
    assert.deepEqual(Object.keys(visible), Object.keys(hidden))
    for (const key of Object.keys(hidden)) {
      if (key !== 'map.json' && key !== 'TASK.md') assert.deepEqual(hidden[key], visible[key])
    }
  }
  assert.match(read('review.json').code, /function run\(/)
})

test('网站构建忽略自报成绩，拒绝发布无效的 A 或 B 解法', (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'switchrun-content-'))
  t.after(() => rmSync(tmp, { recursive: true, force: true }))
  const out = join(tmp, 'out')
  const example = join(tmp, 'examples/dusk-corridor')
  cpSync(join(src, 'examples/dusk-corridor'), example, { recursive: true })
  const file = join(example, 'map.json')
  const map = JSON.parse(readFileSync(file, 'utf8'))
  writeFileSync(file, JSON.stringify({ ...map, referenceFrames: 1 }))
  compileSwitchRun(tmp, out)
  assert.equal(
    JSON.parse(readFileSync(join(out, 'examples/dusk-corridor/map-public.json'), 'utf8'))
      .referenceFrames,
    3598,
  )
  for (const role of ['author', 'solver']) {
    const proof = join(example, role + '.json')
    const original = readFileSync(proof)
    writeFileSync(proof, '[[1,0]]')
    assert.throws(() => compileSwitchRun(tmp, out), /未能通关/)
    writeFileSync(proof, original)
  }
})
