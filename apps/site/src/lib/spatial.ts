import type { Benchmark, Suite } from './data'

export const spatialTitle = '空间推理 · MRBench'
export const inputNames = {
  original: '原始图片',
  png: '投影线稿 PNG',
  dsl: '投影坐标 DSL',
  both: '线稿 + 坐标',
}
export type InputMode = keyof typeof inputNames
export const modes = Object.keys(inputNames) as InputMode[]
export type SpatialJob = {
  b: Benchmark
  suite: Suite
  ids: string[]
  mode: InputMode
}

export const isSpatialReport = (params: URLSearchParams) =>
  ['run', 'local', 'compare', 'suite'].some((key) => params.has(key))

export function spatialBanks(list: Benchmark[]) {
  const find = (id: string) => list.find((b) => b.id === id)!
  const main = find('mrbench'),
    extra = find('mrbench-hard'),
    projection = find('mrbench-projection')
  const original = main.suites.find((s) => s.id === 'quick-png')!
  const authored = extra.suites.find((s) => s.id === 'all')!
  const ids = [...original.ids, ...authored.ids]
  // Only full modality suites share the order of the original bank. A sample
  // suite can contain a sparse subset and must never supply an ordinal.
  const canonical = new Map(ids.map((id) => [id, id]))
  const variants = new Map<string, Suite>()
  for (const suite of projection.suites) {
    if (!['png', 'dsl', 'both'].includes(suite.id)) continue
    variants.set(suite.id, suite)
    suite.ids.forEach((id, i) => canonical.set(id, original.ids[i]))
  }
  return { main, extra, projection, original, authored, ids, canonical, variants }
}
export type SpatialBanks = ReturnType<typeof spatialBanks>

// Presentation only. Execution, scoring and saved runs always use the real bank.
export function projectCards(list: Benchmark[]) {
  return list
    .filter((b) => b.id !== 'mrbench-hard' && b.id !== 'mrbench-projection')
    .map((b) =>
      b.id !== 'mrbench'
        ? b
        : {
            ...b,
            title: spatialTitle,
            count: spatialBanks(list).ids.length,
            description: '从不同视角观察积木，数清方块、辨别旋转与镜像，重建三维结构。',
            runs: list.filter((x) => x.scoring === 'mrbench').flatMap((x) => x.runs),
          },
    )
}

export function spatialPlan(banks: SpatialBanks, selection: string[], inputs: InputMode[]) {
  const { main, extra, projection, original, authored } = banks
  const classic = selection.filter((id) => original.ids.includes(id))
  const fixed = selection.filter((id) => authored.ids.includes(id))
  const jobs: SpatialJob[] = []
  if (inputs.includes('original')) {
    if (classic.length)
      jobs.push({
        b: main,
        suite:
          main.suites.find(
            (s) => s.ids.length === classic.length && s.ids.every((id, i) => classic[i] === id),
          ) ?? original,
        ids: classic,
        mode: 'original',
      })
    if (fixed.length) {
      const suite =
        extra.suites.find(
          (s) => s.ids.length === fixed.length && s.ids.every((id, i) => id === fixed[i]),
        ) ?? authored
      jobs.push({ b: extra, suite, ids: fixed, mode: 'original' })
    }
  }
  // The three projection suites follow the original bank's order, not their interleaved file order.
  for (const mode of modes) {
    if (mode === 'original' || !inputs.includes(mode) || !classic.length) continue
    const suite = banks.variants.get(mode)!
    const ids = classic.map((id) => suite.ids[original.ids.indexOf(id)])
    jobs.push({ b: projection, suite, ids, mode })
  }
  return {
    jobs,
    supported: classic.length,
    count: jobs.reduce((sum, j) => sum + j.ids.length, 0),
  }
}
