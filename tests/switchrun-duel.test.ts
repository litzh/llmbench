import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { LIMIT, RUN, RIGHT, UNIT } from '../packages/engine/switchrun/game.ts'
import { arena, arenas } from '../packages/engine/switchrun/duel/maps.ts'
import { init } from '../packages/engine/switchrun/duel/agents.ts'
import {
  bots,
  RESPAWN,
  replay,
  simulate,
  start,
  type Match,
} from '../packages/engine/switchrun/duel/battle.ts'

const fast = RIGHT | RUN

test('Tactician 在预测对手之前检查剩余预算，来不及搜索时直接返回合法按键', (t) => {
  const bot = init('Tactician', arenas[0], 1)
  const state = start(arenas[0])
  // Simulate a pause after the initial timestamp without timing the test machine.
  let now = 0
  t.mock.method(performance, 'now', () => {
    const current = now
    now += 30
    return current
  })
  Object.defineProperty(state.players[0], 'status', {
    get: () => assert.fail('预算耗尽后仍在模拟对手'),
  })
  assert.deepEqual(bot.act(state, { timeMs: 30 }), Array(6).fill(fast))
})

const field = arena('test', '同步', 0, '', [
  ...Array<string>(8).fill('.'.repeat(16)),
  '.S.1.12r....T.G.',
  '##########R#####',
])

// Right edge starts 12 units inside the tile, 12 short of the contact zone.
function entering(a: number, b: number) {
  const s = start(field)
  for (const [i, x] of [a, b].entries()) {
    s.players[i].x = x * UNIT - 180
    s.players[i].vx = 32
  }
  return s
}

test('同色同帧只翻转一次，不同颜色同时生效，双方次序无关', () => {
  const before = entering(3, 5)
  const unchanged = structuredClone(before)
  const once = simulate(field, before, [fast, fast])
  assert.deepEqual(before, unchanged)
  assert.equal(once.mask, 1)
  assert.deepEqual(once.triggered, [1, 1])
  assert.equal(simulate(field, once, [fast, fast]).mask, 1)
  const both = simulate(field, entering(3, 6), [fast, fast])
  const reversed = simulate(field, entering(6, 3), [fast, fast])
  assert.equal(both.mask, 3)
  assert.deepEqual(both.players, reversed.players.reverse())
  assert.deepEqual(both.triggered, [1, 2])
})

test('对手翻转开关后同帧失去支撑，砖块实体化致死，90 帧后保留机关状态复活', () => {
  const s = entering(3, 5)
  Object.assign(s.players[1], { x: 10 * UNIT + 32, vx: 0 })
  const falling = simulate(field, s, [fast, 0])
  assert.equal(falling.players[1].grounded, false)
  assert.equal(falling.players[1].y, 8 * UNIT)
  assert.ok(simulate(field, falling, [0, 0]).players[1].y > 8 * UNIT)
  s.players[1].x = 7 * UNIT + 32
  let dead = simulate(field, s, [fast, 0])
  assert.equal(dead.players[1].status, 'crushed')
  assert.equal(dead.deaths[1], 1)
  assert.equal(dead.revive[1], 1 + RESPAWN)
  for (let i = 0; i < RESPAWN - 1; i++) dead = simulate(field, dead, [0, fast])
  assert.equal(dead.players[1].status, 'crushed')
  const back = simulate(field, dead, [0, fast])
  assert.equal(back.frame, 1 + RESPAWN)
  assert.equal(back.players[1].status, 'playing')
  assert.equal(back.players[1].x, field.lanes[1].spawn.x)
  assert.equal(back.players[1].mask, 1)
  assert.deepEqual(back.deaths, [0, 1])
})

test('允许重叠，同时触旗或全程未抵达判平，最后一帧触旗有效且终局不再推进', () => {
  const tie = simulate(field, entering(14, 14), [fast, fast])
  assert.equal(tie.result, 'draw')
  assert.ok(tie.players.every((s) => s.status === 'won'))
  const s = entering(14, 3)
  s.frame = LIMIT - 1
  for (const p of s.players) p.frame = s.frame
  const win = simulate(field, s, [fast, fast])
  assert.equal(win.result, 0)
  assert.equal(simulate(field, win, [0, 0]), win)
  const draw = replay(field, {
    map: 'test',
    bots: ['Racer', 'Saboteur'],
    inputs: [[[LIMIT, 0]], [[LIMIT, 0]]],
  })
  assert.equal(draw.end.result, 'draw')
  assert.equal(draw.end.frame, LIMIT)
})

test('三图双循环录像逐帧复验，所有有序对各出现一次，拒绝截断或多余输入', () => {
  const matches: Match[] = JSON.parse(readFileSync('content/switchrun-arena/replays.json', 'utf8'))
  assert.equal(matches.length, 18)
  for (const map of arenas) {
    for (const a of bots)
      for (const b of bots) {
        if (a === b) continue
        const pair = matches.filter((m) => m.map === map.id && m.bots[0] === a && m.bots[1] === b)
        assert.equal(pair.length, 1)
        const { history, end } = replay(map, pair[0])
        assert.equal(history.length, end.frame + 1)
        for (const s of history)
          assert.ok(s.players.every((p) => p.frame === s.frame && p.mask === s.mask))
      }
  }
  const match = matches[0]
  const extra = structuredClone(match)
  extra.inputs.forEach((m) => m.push([1, 0]))
  assert.throws(() => replay(arenas[0], extra), /多余/)
  const short = structuredClone(match)
  short.inputs.forEach((m) => m.at(-1)![0]--)
  assert.throws(() => replay(arenas[0], short), /不完整|时长/)
})
