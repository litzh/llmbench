import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TIME_LIMIT } from '../packages/engine/switchrun/arena.ts'
import { solve as beam } from '../packages/engine/switchrun/benchmarks/beam.ts'
import { solve as explore } from '../packages/engine/switchrun/benchmarks/explore.ts'
import { solve as sprint } from '../packages/engine/switchrun/benchmarks/sprint.ts'
import { developmentDeck } from '../packages/engine/switchrun/development.ts'
import {
  compile,
  compress,
  JUMP,
  touches,
  UNIT,
  verify,
} from '../packages/engine/switchrun/game.ts'
import { eventsOf, judge } from '../packages/engine/switchrun/judge.ts'

const budget = { timeMs: TIME_LIMIT }
const solvers = { sprint, beam, explore }

test('公开基准的开发集成绩可由按键重建，多路探索能通过全部内置图', () => {
  const deck = developmentDeck()
  const minimum = { sprint: 5, beam: 7, explore: 12 }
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

test('公开图作者路线实际经过全部机关，保留不同的时序与状态要求', () => {
  const deck = developmentDeck()
  function replay(id: string) {
    const card = deck.find((m) => m.id === id)!
    const world = compile(card.map)
    const { valid, history, warnings } = judge(world, card.author)
    assert.ok(valid, id)
    assert.deepEqual(warnings, [], id)
    return { world, history, events: eventsOf(history), moves: card.author.moves }
  }

  const needle = replay('needle')
  const holds = needle.moves.filter(([, keys]) => keys & JUMP).map(([frames]) => frames)
  assert.ok(Math.min(...holds) <= 3 && Math.max(...holds) >= 16)
  assert.equal(needle.events.filter((e) => e.kind === 'jump').length, 5)

  const clock = replay('phase-lock')
  assert.deepEqual(new Set(clock.world.movers.map((m) => m.period)), new Set([60, 120, 180, 240]))
  assert.equal(
    judge(
      clock.world,
      clock.moves.filter(([, keys]) => keys !== 0),
    ).valid,
    false,
  )
  for (const platform of clock.world.movers) {
    const movers = clock.world.movers.filter((m) => m !== platform)
    assert.equal(judge({ ...clock.world, movers }, clock.moves).valid, false)
  }

  const chain = replay('rebound')
  const bounces = chain.events.filter((e) => e.kind === 'bounce')
  assert.deepEqual(
    bounces.map((e) => chain.history[e.frame].vy),
    [-92, -68, -92, -68, -92],
  )
  assert.ok(!chain.history.slice(bounces[0].frame, bounces.at(-1)!.frame).some((s) => s.grounded))

  const well = replay('twin-well')
  const changes = well.history.filter((s, i) => i && s.mask !== well.history[i - 1].mask)
  const contacts = changes.map((s) =>
    well.world.rows
      .flatMap((row, y) => [...row].filter((c, x) => '123'.includes(c) && touches(s, x, y)))
      .join(''),
  )
  assert.deepEqual(contacts, ['12', '33', '1'])
  assert.deepEqual(
    changes.map((s) => s.mask),
    [3, 7, 6],
  )
  assert.ok(well.history[changes[2].frame - 1].grounded && !changes[2].grounded)

  const hall = replay('hub')
  const spawn = hall.world.spawn
  const visits = hall.history.filter((s) => s.y === spawn.y && Math.abs(s.x - spawn.x) < UNIT)
  assert.ok(new Set(visits.map((s) => s.mask)).size >= 3)
  assert.ok(visits.some((s) => s.vx > 0) && visits.some((s) => s.vx < 0))
  assert.equal(hall.events.filter((e) => e.kind === 'switch').length, 5)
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
