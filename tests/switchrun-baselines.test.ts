import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TIME_LIMIT } from '../packages/engine/switchrun/arena.ts'
import { solve as beam } from '../packages/engine/switchrun/benchmarks/beam.ts'
import { solve as explore } from '../packages/engine/switchrun/benchmarks/explore.ts'
import { solve as sprint } from '../packages/engine/switchrun/benchmarks/sprint.ts'
import { developmentDeck } from '../packages/engine/switchrun/development.ts'
import { compile, compress, verify } from '../packages/engine/switchrun/game.ts'

const budget = { timeMs: TIME_LIMIT }
const solvers = { sprint, beam, explore }

test('公开基准的开发集成绩可由按键重建，多路探索能通过全部内置图', () => {
  const deck = developmentDeck()
  const minimum = { sprint: 5, beam: 6, explore: 9 }
  for (const id of Object.keys(solvers) as (keyof typeof solvers)[]) {
    const solved = new Set<string>()
    for (const card of deck) {
      const moves = solvers[id](card.map, budget)
      if (!moves.length) continue
      const history = verify(compile(card.map), moves)
      assert.deepEqual(compress(history.slice(1).map((s) => s.input)), moves)
      solved.add(card.id)
    }
    assert.ok(solved.size >= minimum[id], id + ' 通关数回退')
    if (id === 'explore') {
      for (const key of ['practice-1', 'practice-2', 'practice-3', 'practice-4'])
        assert.ok(solved.has(key), key)
    }
  }
})

test('三份基准都能向左跨过尖刺，改名、隐藏或公开参考帧数不影响按键', () => {
  const rows = [...Array<string>(8).fill('.'.repeat(20)), '..G....^^.......S...', '#'.repeat(20)]
  const map = { name: '向左跳', rows }
  Object.freeze(rows)
  for (const solve of Object.values(solvers)) {
    const moves = solve(map, budget)
    verify(compile(map), moves)
    assert.deepEqual(solve({ ...map, name: '另一张图', referenceFrames: 1 }, budget), moves)
    assert.deepEqual(solve(map, { timeMs: 0 }), [])
  }
})

test('出生点被实心地形完全封闭时三份基准都返回空数组', () => {
  const rows = [
    ...Array<string>(8).fill('.'.repeat(15) + '#####'),
    '..G............#S###',
    '#'.repeat(20),
  ]
  const map = { name: '封闭', rows }
  for (const solve of Object.values(solvers)) assert.deepEqual(solve(map, budget), [])
})
