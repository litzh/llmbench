import { createContext, useContext } from 'react'
import { puzzleTagLabels, tagLabel } from '@llmbench/blackbox/puzzles'
import type { Catalog } from './data'
import type { Local } from './local'

const hyphenate = (name: string) => name.trim().replace(/\s+/g, '-')

export function formatModel(name: string, effort?: string) {
  const level = effort?.trim()
  return hyphenate(name) + (level ? ' (' + level + ')' : '')
}

export function createModelLabels({
  modelNames,
  benchmarks,
}: Pick<Catalog, 'modelNames' | 'benchmarks'>) {
  const names = new Map<string, string>()
  for (const [id, name] of Object.entries(modelNames)) {
    names.set(id, name)
    names.set(hyphenate(name).toLowerCase(), name)
  }
  function modelLabel({ model, effort }: { model: string; effort?: string }) {
    return formatModel(names.get(hyphenate(model).toLowerCase()) ?? model, effort)
  }

  // Recognize generated experiment titles without rewriting stored records or custom names.
  function localLabels(record: Local): { title: string; model?: string } {
    if (record.kind === 'poker-challenge')
      return { title: record.name, model: modelLabel(record.config) }
    if (record.kind === 'live') {
      const { config, suite } = record.experiment
      const group = benchmarks
        .find((b) => b.id === record.benchmark)
        ?.suites.find((s) => s.id === suite)
      for (const scope of [group?.title, '所选题目', '导入']) {
        if (!scope) continue
        const level = scope === '导入' ? '' : config.effort
        if (record.name === [config.model, level, scope].filter(Boolean).join(' · '))
          return { title: modelLabel(config) + ' · ' + scope }
      }
      return { title: record.name, model: modelLabel(config) }
    }
    if (record.kind === 'blackbox' && record.questions?.length) {
      const count = record.questions.length
      const tagNames = new Set([
        ...Object.values(puzzleTagLabels),
        ...record.questions.flatMap((q) => (q.tags ?? []).map(tagLabel)),
      ])
      const scopes =
        count === 1
          ? [record.questions[0].title]
          : [
              '全部例题 · ' + count + ' 题',
              '精选题组 · ' + count + ' 题',
              ...[...tagNames].map((label) => label + ' · ' + count + ' 题'),
            ]
      for (const scope of scopes)
        if (record.name === record.model + ' · ' + scope)
          return { title: modelLabel(record) + ' · ' + scope }
      return { title: record.name, model: modelLabel(record) }
    }
    return { title: record.name }
  }
  return { modelLabel, localLabels }
}

export const ModelLabels = createContext(createModelLabels({ modelNames: {}, benchmarks: [] }))
export const useModelLabels = () => useContext(ModelLabels)
