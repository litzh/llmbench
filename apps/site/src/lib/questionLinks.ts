import { base, benchUrl } from './data'
import type { QuestionCatalog } from '@llmbench/questions'

export function benchmarkLink(source = '') {
  if (source.startsWith('mrbench-structures/'))
    return benchUrl('mrbench') + '?case=' + source.split('/').at(-1)?.toUpperCase()
  const mr = /^(mrbench(?:-hard)?)\/[a-z0-9-]+\/([a-f0-9]{20})$/.exec(source)
  if (mr) return benchUrl('mrbench') + '?bank=1&case=' + mr[2]
  const bb = /^blackbox\/(\d{3,})-/.exec(source)
  if (bb) return benchUrl('blackbox') + '?case=' + String(Number(bb[1])).padStart(2, '0')
}

export function questionLink(bank: string, ids: string[] = []) {
  const params = new URLSearchParams({ bank })
  if (ids.length) params.set('pick', ids.map((id) => id.toUpperCase()).join(','))
  return base + 'questions/?' + params
}

// Resolve BlackBox aliases from their source IDs. A missing ID must never
// silently change the scope to all questions or a different task variant.
export function resolveSelection(catalog: QuestionCatalog, pick: string) {
  const aliases = new Map<string, string>()
  for (const q of catalog.questions) {
    aliases.set(q.id, q.id)
    const bb = /^blackbox\/(\d+)-/.exec(q.source ?? '')
    if (bb) aliases.set('B' + Number(bb[1]).toString().padStart(2, '0'), q.id)
  }
  const ids = new Set<string>()
  for (const key of pick.split(',')) {
    const id = aliases.get(key.toUpperCase())
    if (!id) return undefined
    ids.add(id)
  }
  return [...ids]
}
