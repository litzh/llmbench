// Offline migration audit. Published item identities and scoring files remain unchanged.
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { parse } from 'yaml'
import { families } from 'rotation/generator'
import { shape, mirror } from 'rotation/geometry'
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const bank = (id, part) =>
  JSON.parse(read('../../../apps/site/public/data/' + id + '/' + part + '.json'))
const cfg = parse(read('../../../content/benchmarks/mrbench/datasets/diagnostic-v1/config.yaml'))
const original = bank('mrbench', 'questions'),
  keys = bank('mrbench', 'scoring')
const projected = bank('mrbench-projection', 'questions'),
  projectedKeys = bank('mrbench-projection', 'scoring')
const authored = bank('mrbench-hard', 'questions'),
  authoredKeys = bank('mrbench-hard', 'scoring')
const harness = bank('mrbench-structures', 'archive')
const published = bank('questions', 'catalog').questions
for (const entry of harness) {
  assert(!published.some((q) => q.id === entry.id))
  if (entry.target) assert(published.some((q) => q.id === entry.target))
  const archived = parse(read('../../../content/questions/' + entry.id + '/question.yaml'))
  assert.equal(archived.status, 'retired')
  assert.equal(archived.source, entry.source)
}
const pointsOf = (id) =>
  Object.values(JSON.parse(read('../../../content/questions/' + id + '/structure.json')).blocks)
assert.equal(harness.length, original.length + authored.length)
assert.equal(new Set(harness.map((entry) => entry.id)).size, harness.length)
const linked = new Set(harness.flatMap((entry) => (entry.target ? [entry.target] : [])))
assert.equal(linked.size, 9)
const recovered = original.filter((item) => keys[item.id].points)
assert.equal(recovered.length, 4)
const index = new Map()
for (const item of recovered) {
  const id = harness.find((h) => h.source === 'mrbench/diagnostic-v1/' + item.id)?.target
  assert(id)
  const points = pointsOf(id)
  assert.equal(shape(keys[item.id].points), shape(points))
  for (const [variant, model] of [
    ['original', points],
    ['mirror', mirror(points)],
  ]) {
    const key = shape(model)
    assert(!index.has(key))
    index.set(key, { structure: id, variant })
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
  assert.equal(links[0].target, origin.structure)
  assert.equal(links[0].mirror, origin.variant === 'mirror')
  assert.deepEqual(
    links[0].projections,
    variants.map((x) => x.id),
  )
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
for (const id of new Set(rows.map((r) => r.structure))) {
  const group = rows.filter((r) => r.structure === id)
  assert.equal(group.length, 12)
  assert.equal(group.filter((r) => r.variant === 'mirror').length, 1)
}
for (const item of authored) {
  const links = harness.filter((row) => row.source === 'mrbench-hard/authored-v1/' + item.id)
  assert.equal(links.length, 1)
  const reference = authoredKeys[item.id].points
  if (reference) {
    assert(links[0].target)
    assert.equal(shape(pointsOf(links[0].target)), shape(reference))
  } else assert.equal(links[0].target, null)
}
const ids = (qs) => qs.map((q) => q.title.split(' ')[0])
const ready = authored.filter((q) => authoredKeys[q.id].points)
const pending = authored.filter((q) => !authoredKeys[q.id].points)

// Count the four input formats only once. Authors can inspect the distribution
// without changing the seed or order of any previously published question.
const active = bank('mrbench-structures', 'scoring')
const distribution = {}
function count(name, value) {
  const counts = (distribution[name] ??= {})
  counts[value] = (counts[value] ?? 0) + 1
}
for (const [id, key] of Object.entries(active)) {
  if (key.fields && !id.includes('-')) {
    count('match', key.fields.match)
    for (const [letter, description] of Object.entries(key.differences)) count(letter, description)
  }
  const [, task, input] = id.split('-')
  if (input === 'original' && (key.labels?.length === 2 || key.format === 'color'))
    count(task, key.answer)
}
console.log(
  JSON.stringify(
    { rows, withCoordinates: ids(ready), needsSource: ids(pending), distribution },
    null,
    2,
  ),
)
