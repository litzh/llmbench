import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, cpSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { unzipSync, strFromU8 } from 'fflate'
import { compileSwitchRun } from '../packages/cli/switchrun.ts'
import { kitFiles } from '../packages/engine/switchrun/kit.ts'
import { compile, VERSION } from '../packages/engine/switchrun/game.ts'
import { judge, mapId } from '../packages/engine/switchrun/judge.ts'

const src = fileURLToPath(new URL('../content/benchmarks/switchrun/', import.meta.url))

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
  assert.equal(map.referenceFrames, 3598)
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
  ] as const) {
    const files = unzipSync(readFileSync(file))
    assert.deepEqual(Object.keys(files).sort(), Object.keys(expected).sort())
    for (const [path, bytes] of Object.entries(files)) assert.equal(strFromU8(bytes), expected[path])
    assert.equal(files['submission/'].length, 0)
  }
  assert.deepEqual(
    JSON.parse(readFileSync(join(dir, 'solver-template.json'), 'utf8')),
    kitFiles('solver'),
  )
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
    JSON.parse(readFileSync(join(out, 'examples/dusk-corridor/map.json'), 'utf8')).referenceFrames,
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
