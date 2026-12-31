// Offline migration audit. Published item identities and scoring files remain unchanged.
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { parse } from 'yaml'
import { families } from 'rotation/generator'
import { shape, mirror } from 'rotation/geometry'
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const bank = (id, part) =>
  JSON.parse(read('../../../apps/site/public/data/' + id + '/' + part + '.json'))
const demo = JSON.parse(read('examples.json'))
const cfg = parse(read('../../../content/benchmarks/mrbench/datasets/diagnostic-v1/config.yaml'))
const original = bank('mrbench', 'questions'),
  keys = bank('mrbench', 'scoring')
const projected = bank('mrbench-projection', 'questions'),
  projectedKeys = bank('mrbench-projection', 'scoring')
const authored = bank('mrbench-hard', 'questions'),
  authoredKeys = bank('mrbench-hard', 'scoring')
const harness = bank('questions', 'catalog').questions
const index = new Map()
for (const s of demo.structures) {
  const points = Object.values(s.blocks)
  assert.deepEqual(keys[s.source].points, points)
  for (const [variant, model] of [
    ['original', points],
    ['mirror', mirror(points)],
  ]) {
    const key = shape(model)
    assert(!index.has(key))
    index.set(key, { structure: s.id, variant })
  }
}
const rows = []
await families(cfg.seed, cfg.groups, async (q) => {
  const n = rows.length,
    item = original[n]
  assert.equal(q.prompt, item.prompt)
  assert.equal(q.ability, item.ability)
  assert.equal(q.variant, item.variant)
  assert.deepEqual(q.key, keys[item.id])
  const origin = index.get(shape(q.figures[0].points))
  assert(origin)
  assert.equal(origin.variant, q.variant === 'mirror' ? 'mirror' : 'original')
  const variants = projected.slice(3 * n, 3 * n + 3)
  assert.deepEqual(
    variants.map((x) => x.modality),
    ['png', 'dsl', 'both'],
  )
  assert.equal(new Set(variants.map((x) => x.pairId)).size, 1)
  for (const x of variants) {
    assert.equal(x.ability, q.ability)
    assert(x.prompt.startsWith(q.prompt))
    assert.deepEqual(projectedKeys[x.id], q.key)
  }
  const links = harness.filter((h) => h.source === 'mrbench/diagnostic-v1/' + item.id)
  assert.equal(links.length, 1)
  rows.push({
    ...origin,
    question: item.id,
    harness: links[0].id,
    ability: q.ability,
    projections: variants.map((x) => x.id),
  })
})
assert.equal(rows.length, original.length)
assert.equal(projected.length, 3 * rows.length)
assert.equal(new Set(rows.map((x) => x.harness)).size, rows.length)
for (const s of demo.structures) {
  const group = rows.filter((r) => r.structure === s.id)
  assert.equal(group.length, 12)
  assert.equal(group.filter((r) => r.variant === 'mirror').length, 1)
}
const ids = (qs) => qs.map((q) => q.title.split(' ')[0])
const ready = authored.filter((q) => authoredKeys[q.id].points)
const pending = authored.filter((q) => !authoredKeys[q.id].points)
console.log(
  JSON.stringify({ rows, withCoordinates: ids(ready), needsSource: ids(pending) }, null, 2),
)
