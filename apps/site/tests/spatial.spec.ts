import { readFileSync } from 'node:fs'
import { test, expect } from '@playwright/test'
import type { Catalog, Item } from '../src/lib/data'
import { spatialBanks, spatialPlan, modes } from '../src/lib/spatial'

function data<T>(path: string): T {
  return JSON.parse(readFileSync('dist/data/' + path + '.json', 'utf8'))
}

test('64 道空间题唯一，三种投影与原题逐一对应，稀疏选题顺序不变', () => {
  const banks = spatialBanks(data<Catalog>('catalog').benchmarks)
  const originals = data<Item[]>('mrbench/questions')
  const variants = data<Item[]>('mrbench-projection/questions')
  const answers = data<Record<string, unknown>>('mrbench/scoring')
  const keys = data<Record<string, unknown>>('mrbench-projection/scoring')
  expect(new Set(banks.ids).size).toBe(64)
  expect(spatialPlan(banks, banks.ids, ['original']).count).toBe(64)
  expect(spatialPlan(banks, banks.ids, modes).count).toBe(208)
  for (const [index, q] of originals.entries()) {
    const { jobs } = spatialPlan(banks, [q.id], modes)
    expect(jobs.map((job) => job.mode)).toEqual(modes)
    const projections = jobs.slice(1).map((job) => variants.find((x) => x.id === job.ids[0])!)
    expect(new Set(projections.map((x) => x.pairId)).size).toBe(1)
    for (const [i, x] of projections.entries()) {
      expect(banks.canonical.get(x.id)).toBe(q.id)
      expect(x.modality).toBe(modes[i + 1])
      expect(x.ability).toBe(q.ability)
      expect(keys[x.id], 'MR-' + (index + 1)).toEqual(answers[q.id])
    }
  }
  const subset = [banks.ids[47], banks.ids[58], banks.ids[9]]
  const plan = spatialPlan(banks, subset, ['original', 'dsl'])
  expect(plan.jobs.map((job) => job.ids.map((id) => banks.canonical.get(id)))).toEqual([
    [subset[0], subset[2]],
    [subset[1]],
    [subset[0], subset[2]],
  ])
})
