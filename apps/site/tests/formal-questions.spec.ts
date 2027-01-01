import { readdirSync, readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import type { Bank } from '@llmbench/engine/types'
import type { QuestionCatalog } from '@llmbench/questions'
import {
  formalQuestionRows,
  globalMazeId,
  resolveFormalQuestion,
} from '../src/lib/formalQuestionMap'

const read = <T>(name: string): T => JSON.parse(readFileSync('dist/data/' + name + '.json', 'utf8'))
const catalog = read<QuestionCatalog>('questions/catalog')
const bank = (id: string): Bank => ({
  questions: read(id + '/questions'),
  keys: read(id + '/scoring'),
})
const rows = (id: string) => formalQuestionRows(id, bank(id), catalog)

test('正式题库沿用各自的原始发题 ID，全局题号互斥且不复用归档题号', () => {
  const boxes = rows('blackbox')
  const spatial = rows('mrbench-structures')
  const mazes = rows('switchmaze')
  expect([boxes.length, spatial.length, mazes.length]).toEqual([42, 9, 40])
  const all = [...boxes, ...spatial, ...mazes]
  expect(new Set(all.map((row) => row.id)).size).toBe(all.length)
  expect(all.every((row) => row.nativeId === row.item.id && /^Q\d{4}$/.test(row.id))).toBe(true)
  const allocated = new Set(readdirSync('../../content/questions'))
  expect(mazes.some((row) => allocated.has(row.id))).toBe(false)
  expect(mazes.map((row) => row.id)).toEqual(Array.from({ length: 40 }, (_, i) => 'Q0' + (118 + i)))
})

test('黑盒根据 source 匹配不连续的全局题号，预览只提供示例和查询上限', () => {
  const boxes = rows('blackbox')
  expect(resolveFormalQuestion(boxes, 'B01')?.id).toBe('Q0005')
  expect(resolveFormalQuestion(boxes, '03')?.id).toBe('Q0053')
  expect(resolveFormalQuestion(boxes, 'Q0083')?.nativeId).toBe('25')
  expect(resolveFormalQuestion(boxes, 'q0108')?.nativeId).toBe('42')
  expect(resolveFormalQuestion(boxes, 'Q0002')).toBeUndefined()
  expect(boxes.every((q) => q.limit && q.item.answer === null)).toBe(true)
})

test('同一结构的各问法共用一个题号并保留发题变体', () => {
  const spatial = rows('mrbench-structures')
  const first = resolveFormalQuestion(spatial, 'Q0109')!
  expect(first.title).toBe('折角支架')
  expect(first.item.image).toBe('images/q0109.png')
  expect(resolveFormalQuestion(spatial, 'q0109-count-dsl')).toBe(first)
  expect(first.variants.get('count-dsl')?.id).toBe('q0109-count-dsl')
  expect(spatial.reduce((n, q) => n + q.variants.size, 0)).toBe(
    bank('mrbench-structures').questions.length,
  )
})

test('迷宫排序不影响题号，冲突和未分配题号不能静默改投其他题目', () => {
  const maze = bank('switchmaze')
  maze.questions.reverse()
  const ordered = formalQuestionRows('switchmaze', maze, catalog)
  expect(globalMazeId('maze-28')).toBe('Q0145')
  const q = resolveFormalQuestion(ordered, 'Q0145')!
  expect(q).toBe(resolveFormalQuestion(ordered, 'maze-28'))
  expect(q.tags).toEqual(['含松发', '双色开关'])
  expect(q.item.prompt).toContain(q.item.maze!.rows.join('\n'))
  expect(() => globalMazeId('maze-41')).toThrow()
  const conflict = { ...catalog.questions[0], id: 'Q0118' }
  expect(() =>
    formalQuestionRows('switchmaze', maze, { ...catalog, questions: [conflict] }),
  ).toThrow('已占用')
})
