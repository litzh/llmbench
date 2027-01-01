import { tagLabel } from '@llmbench/blackbox/puzzles'
import { ensure } from '@llmbench/common'
import { ALL_SWITCHES } from '@llmbench/engine/switchmaze/game'
import { globalMazeId } from '@llmbench/engine/switchmaze/ids'
import { levels } from '@llmbench/engine/switchmaze/score'
import type { Bank } from '@llmbench/engine/types'
import type { QuestionCatalog } from '@llmbench/questions'
import type { Item } from './data'

// Only the display and navigation layer uses the global ID. Keep native IDs
// in the runner, scorer and stored answers, including individual MR variants.
export interface FormalQuestion {
  id: string
  nativeId: string
  title: string
  tags: string[]
  level: number
  difficulty: string
  item: Item
  variants: Map<string, Item>
  limit?: number
}

export { globalMazeId }

export function resolveFormalQuestion(rows: FormalQuestion[], raw?: string | null) {
  if (!raw) return
  const value = raw.trim().toLowerCase()
  return rows.find(
    (row) =>
      row.id.toLowerCase() === value ||
      row.nativeId === value ||
      (/^\d+$/.test(row.nativeId) && 'b' + row.nativeId === value) ||
      [...row.variants.values()].some((q) => q.id === value),
  )
}

function structures(bank: Bank, catalog: QuestionCatalog): FormalQuestion[] {
  const groups = new Map<string, Map<string, Item>>()
  for (const q of bank.questions) {
    ensure(q.pairId && q.variant, '缺少结构或输入形式 ' + q.id)
    const group = groups.get(q.pairId) ?? new Map<string, Item>()
    ensure(!group.has(q.variant), '重复的结构题变体 ' + q.id)
    group.set(q.variant, { ...q, answer: bank.keys[q.id].answer })
    groups.set(q.pairId, group)
  }
  return Array.from(groups, ([nativeId, variants]) => {
    const item = variants.get('combined-original')
    const id = nativeId.toUpperCase()
    const summary = catalog.questions.find((q) => q.id === id && q.status === 'active')
    ensure(
      item &&
        item.id === nativeId &&
        summary &&
        summary.source?.startsWith('mrbench-structures/') &&
        summary.source.endsWith('/' + nativeId) &&
        summary.difficulty,
      '找不到结构题对应的全局题号 ' + nativeId,
    )
    const level = summary.difficulty
    return {
      id,
      nativeId,
      title: summary.title,
      tags: item.tags ?? [],
      level,
      difficulty: 'Lv.' + level,
      item,
      variants,
    }
  })
}

function blackboxes(bank: Bank, catalog: QuestionCatalog): FormalQuestion[] {
  const ids = new Map<string, string>()
  for (const q of catalog.questions) {
    const match = /^blackbox\/(\d+)-/.exec(q.source ?? '')
    if (q.status !== 'active' || !match) continue
    const nativeId = String(Number(match[1])).padStart(2, '0')
    ensure(!ids.has(nativeId), '黑盒题号重复 ' + nativeId)
    ids.set(nativeId, q.id)
  }
  return bank.questions.map((q) => {
    const id = ids.get(q.id)
    const key = bank.keys[q.id]
    ensure(
      id && q.title && key && 'limit' in key && typeof key.limit === 'number',
      '黑盒题目缺少编号、标题或查询次数 ' + q.id,
    )
    const level = Number(q.difficulty)
    return {
      id,
      nativeId: q.id,
      title: q.title,
      tags: (q.tags ?? []).map(tagLabel),
      level,
      difficulty: 'Lv.' + level,
      limit: key.limit,
      item: { ...q, answer: null },
      variants: new Map(),
    }
  })
}

function mazes(bank: Bank, catalog: QuestionCatalog): FormalQuestion[] {
  const taken = new Set(catalog.questions.map((q) => q.id))
  return bank.questions.map((q) => {
    const id = globalMazeId(q.id)
    ensure(!taken.has(id), '全局题号已占用 ' + id)
    taken.add(id)
    const maze = bank.keys[q.id].maze
    const level = Object.values(levels).findIndex((name) => name === q.difficulty) + 1
    ensure(maze && level && q.difficulty, '缺少地图或难度 ' + q.id)
    const dual = [...maze.rows.join('')].some((c) => ALL_SWITCHES[c]?.length === 2)
    const tags = [q.variant === 'release' ? '含松发' : '普通开关', dual ? '双色开关' : '仅单色']
    return {
      id,
      nativeId: q.id,
      title: maze.name,
      tags,
      level,
      difficulty: q.difficulty,
      item: { ...q, maze, answer: null },
      variants: new Map(),
    }
  })
}

export function formalQuestionRows(project: string, bank: Bank, catalog: QuestionCatalog) {
  switch (project) {
    case 'mrbench-structures':
      return structures(bank, catalog)
    case 'blackbox':
      return blackboxes(bank, catalog)
    case 'switchmaze':
      return mazes(bank, catalog)
    default:
      throw new Error('不支持的正式题库 ' + project)
  }
}
