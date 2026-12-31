import { structureInputs } from '@llmbench/engine/project'
import { tasks, type Task } from 'rotation/family'
import type { Benchmark, Suite } from './data'

export const spatialTitle = '空间推理 · MRBench'
export const spatialId = 'mrbench-structures'
export const inputNames = structureInputs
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
  const main = list.find((b) => b.id === spatialId)!
  const ids = main.suites.find((s) => s.id === 'combined-original')!.ids
  const variants = new Map(main.suites.map((s) => [s.id, s]))
  const canonical = new Map<string, string>()
  const conditions = new Map<string, { task: Task; mode: InputMode }>()
  for (const [key, suite] of variants) {
    const [task, mode] = key.split('-') as [Task, InputMode]
    for (const id of suite.ids) {
      const base = id.split('-')[0]
      if (!ids.includes(base)) throw Error('结构题号不存在')
      canonical.set(id, base)
      conditions.set(id, { task, mode })
    }
  }
  const archived = list.filter((b) => b.scoring === 'mrbench' && b.id !== main.id)
  return { main, archived, ids, canonical, conditions, variants }
}
export type SpatialBanks = ReturnType<typeof spatialBanks>

export function projectCards(list: Benchmark[]) {
  return list.filter((b) => b.scoring !== 'mrbench' || b.id === spatialId)
}

// Keep the bank's order even when selections span several tag filters.
export function pickStructures(ids: string[], picked: string[], scope: string[], checked: boolean) {
  const next = new Set(picked)
  for (const id of scope) {
    if (checked) next.add(id)
    else next.delete(id)
  }
  return ids.filter((id) => next.has(id))
}

export function spatialPlan(
  banks: SpatialBanks,
  selection: string[],
  inputs: InputMode[],
  task: Task = 'combined',
) {
  const chosen = new Set(selection.map((id) => banks.canonical.get(id)))
  const jobs: SpatialJob[] = []
  for (const mode of modes) {
    if (!inputs.includes(mode)) continue
    const suite = banks.variants.get(task + '-' + mode)
    if (!suite) continue
    const ids = suite.ids.filter((id) => chosen.has(banks.canonical.get(id)))
    if (ids.length) jobs.push({ b: banks.main, suite, ids, mode })
  }
  const supported =
    banks.variants.get(task + '-original')?.ids.filter((id) => chosen.has(banks.canonical.get(id)))
      .length ?? 0
  return {
    jobs,
    supported,
    count: jobs.reduce((sum, j) => sum + j.ids.length, 0),
    complete:
      jobs.length === inputs.length && jobs.every((job) => job.ids.length === selection.length),
  }
}
export const taskOptions = Object.entries(tasks) as [Task, string][]
