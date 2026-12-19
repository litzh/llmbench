import { validate, VERSION, toLevel, movingY, PERIODS } from '../packages/engine/switchrun/game.ts'
import { bind, eventsOf, judge, mapId } from '../packages/engine/switchrun/judge.ts'

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  compile,
  compress,
  initial,
  movingX,
  solid,
  step,
  verify,
  RIGHT,
  LEFT,
  JUMP,
  RUN,
  UNIT,
  PLAYER_WIDTH,
  LIMIT,
  WIDTH,
  HEIGHT,
  type Level,
} from '../packages/engine/switchrun/game.ts'
import { levels } from '../packages/engine/switchrun/levels.ts'
import { solutions, sprint } from '../packages/engine/switchrun/solutions.ts'

function flat(tiles: string): Level {
  const rows = Array.from({ length: HEIGHT }, () => '.'.repeat(WIDTH))
  rows[10] = ('S' + tiles).padEnd(WIDTH - 1, '.') + 'G'
  rows[11] = '#'.repeat(WIDTH)
  return { name: 'test', rows }
}

test('四个示例只通过按键从起点重建，回放压缩不改变成绩', () => {
  for (const [i, level] of levels.entries()) {
    const world = compile(level)
    const frames = verify(world, solutions[i])
    const end = frames.at(-1)!
    assert.equal(end.status, 'won')
    assert.equal(end.frame, [362, 554, 331, 274][i])
    assert.deepEqual(compress(frames.slice(1).map((s) => s.input)), solutions[i])
    assert.deepEqual(verify(world, solutions[i]), frames)
    const events = frames
      .filter((s, j) => j && frames[j - 1].mask !== s.mask)
      .map((s) => [s.frame, s.mask])
    assert.deepEqual(
      events,
      [
        [
          [26, 1],
          [153, 3],
          [259, 2],
        ],
        [
          [82, 1],
          [199, 3],
          [346, 2],
        ],
        [[236, 4]],
        [[162, 4]],
      ][i],
    )
  }
})

test('开关在持续接触时只触发一次，反向离开再进入可恢复原状', () => {
  const world = compile(flat('..1'))
  const start = Object.freeze(initial(world))
  let s = start
  while (s.x < 2.6 * UNIT && s.frame < 100) s = step(world, s, RIGHT)
  for (let i = 0; i < 40; i++) s = step(world, s, 0)
  assert.equal(s.mask, 1)
  assert.equal(solid('r', s.mask), true)
  assert.equal(solid('R', s.mask), false)
  assert.equal(solid('B', s.mask), true)
  for (let i = 0; i < 65; i++) s = step(world, s, RIGHT)
  for (let i = 0; i < 85; i++) s = step(world, s, LEFT)
  assert.equal(s.mask, 0)
  assert.equal(solid('R', s.mask), true)
  assert.equal(solid('r', s.mask), false)
  assert.deepEqual(start, initial(world))
})

test('同色砖实体化时夹住角色会失败，消失后不能踩空气起跳', () => {
  const w = compile(flat('r1'))
  const s = { ...initial(w), x: UNIT + 80, vx: 18 }
  assert.equal(step(w, s, RIGHT).status, 'crushed')
  const level = flat('1')
  level.rows[11] = 'RR' + '#'.repeat(WIDTH - 2)
  const floor = compile(level)
  let p = initial(floor)
  while (!p.mask && p.frame < 100) p = step(floor, p, RIGHT)
  assert.equal(p.grounded, false)
  assert.ok(step(floor, p, JUMP).vy >= 0)
})

test('短跳、长跳和奔跑跳的高度依次增加', () => {
  const w = compile(flat(''))
  const jump = (hold: boolean, run: boolean) => {
    let s = initial(w)
    for (let f = 0; f < 45; f++) s = step(w, s, RIGHT | (run ? RUN : 0))
    let peak = s.y
    for (let f = 0; f < 64; f++) {
      s = step(w, s, f === 0 || hold ? JUMP : 0)
      peak = Math.min(peak, s.y)
    }
    assert.ok(s.grounded)
    return peak
  }
  assert.ok(jump(false, false) > jump(true, false))
  assert.ok(jump(true, false) > jump(true, true))
})

test('移动物周期、弹簧、单向台、巡逻怪踩踏和失败条件', () => {
  const w = compile(levels[2])
  const frames = verify(w, solutions[2])
  assert.equal(frames[41].vy, -92)
  assert.equal(frames[106].grounded, true)
  assert.equal(frames[160].grounded, true)
  for (const m of w.movers) assert.equal(movingX(m, 17), movingX(m, 257))
  const enemy = compile(flat('..>'))
  const before = { ...initial(enemy), x: 3 * UNIT, y: 9 * UNIT, grounded: false }
  assert.ok(step(enemy, before, 0).vy < 0)
  assert.equal(step(enemy, { ...before, y: 10 * UNIT }, 0).status, 'enemy')
  const spikes = compile(flat('^'))
  assert.equal(step(spikes, { ...initial(spikes), x: UNIT }, 0).status, 'spikes')
  const pit = compile(flat(''))
  assert.equal(step(pit, { ...initial(pit), y: HEIGHT * UNIT - 1 }, 0).status, 'pit')
  assert.equal(step(pit, { ...initial(pit), frame: LIMIT - 1 }, 0).status, 'timeout')
})

test('地图校验和解法校验拒绝伪造成绩、非法输入、过期或多余帧', () => {
  for (const invalid of [flat('S'), flat('#?'), flat('<.#'), flat('G'), { name: '', rows: [] }]) {
    assert.throws(() => compile(invalid))
  }
  const world = compile(levels[0])
  assert.throws(() => verify(world, [[1, LEFT | RIGHT]]), /按键/)
  assert.throws(() => verify(world, [[1, 16]]), /按键/)
  assert.throws(() => verify(world, [[LIMIT + 1, 0]]), /帧数/)
  assert.throws(() => verify(world, [[1.2, 0]]), /帧数/)
  assert.throws(() => verify(world, [[1, RIGHT]]), /未能通关/)
  assert.throws(() => verify(world, [...solutions[0], [1, 0]]), /结束后/)
})

test('可变尺寸、地形成本和 100 点预算边界，拒绝非法元数据', () => {
  const map = (w: number, h: number) => {
    const rows = Array.from({ length: h }, () => '.'.repeat(w))
    rows[h - 2] = 'S' + '.'.repeat(w - 2) + 'G'
    rows[h - 1] = '#'.repeat(w)
    return { name: '边界', rows }
  }
  for (const [w, h] of [
    [16, 10],
    [32, 32],
    [64, 16],
  ]) {
    const world = compile(map(w, h))
    assert.equal(world.width, w)
    assert.equal(world.height, h)
    const position = step(world, { ...initial(world), x: w * UNIT - 192 }, RIGHT)
    assert.equal(position.x, w * UNIT - 192)
  }
  for (const [w, h] of [
    [15, 10],
    [64, 17],
    [65, 10],
    [16, 9],
    [16, 33],
  ])
    assert.throws(() => compile(map(w, h)))
  const l = map(32, 32)
  l.rows[1] = '*'.repeat(25) + '.'.repeat(7)
  assert.equal(validate(l).cost, 100)
  assert.ok(compile(l))
  l.rows[2] = 'r' + '.'.repeat(31)
  assert.throws(() => compile(l), /预算/)
  for (const weird of [
    { version: '0.3' },
    { motion: null },
    { script: 'no' },
    { referenceFrames: 0 },
    { name: ' ' },
  ])
    assert.ok(validate({ ...map(32, 10), ...weird }).errors.length > 0)
  assert.deepEqual(
    levels.map((l) => validate(l).cost),
    [44, 31, 49, 29],
  )
  const unsafe = flat('')
  unsafe.rows[11] = '.'.repeat(WIDTH)
  assert.throws(() => compile(unsafe), /稳定地面/)
  const orphan = flat('1rY^')
  const warning = validate(orphan)
  assert.equal(warning.errors.length, 0)
  assert.ok(warning.warnings.some((i) => i.message.includes('没有对应开关')))
  assert.ok(validate(flat('2')).warnings.some((i) => i.message.includes('没有对应砖块')))
})

test('移动物规范化、轨迹相交、升降载人和夹住角色', () => {
  for (const period of PERIODS) {
    const lift = { x: 8, y: 7, axis: 'y' as const, period }
    const w = compile({ ...levels[3], motion: [lift] })
    const m = w.movers[0]
    assert.equal(movingY(m, 0), 7 * UNIT)
    assert.equal(movingY(m, period / 2), 10 * UNIT)
    assert.equal(movingY(m, period), 7 * UNIT)
    let s = { ...initial(w), x: 8 * UNIT, y: 6 * UNIT }
    for (let i = 1; i <= period; i++) {
      s = step(w, s, 0)
      assert.equal(s.status, 'playing')
      assert.equal(s.y + UNIT, movingY(m, i))
      assert.equal(s.grounded, true)
    }
    const jump = step(w, s, JUMP)
    assert.equal(jump.vy, -57)
    assert.equal(jump.y, movingY(m, 1) - UNIT - 57)
    assert.equal(jump.grounded, false)
  }
  const l = structuredClone(levels[3])
  const stamp = (row: number, col: number, t: string) => {
    l.rows[row] = l.rows[row].slice(0, col) + t + l.rows[row].slice(col + 1)
  }
  stamp(9, 6, '>')
  assert.throws(() => compile(l), /重叠/)
  stamp(9, 6, '.')
  stamp(6, 8, '#')
  const w = compile(l)
  let s = { ...initial(w), frame: 60, x: 8 * UNIT, y: 9 * UNIT }
  for (let i = 0; i < 60; i++) s = step(w, s, 0)
  assert.equal(s.status, 'crushed')
  assert.throws(() => compile({ ...l, motion: [{ ...l.motion![0], period: 30 }] }), /周期/)
  assert.throws(() => compile({ ...l, motion: [...l.motion!, ...l.motion!] }), /重复/)
  assert.equal(mapId(w), mapId(compile(toLevel(w))))
})

test('上升的巡逻怪不能把角色顶进实体砖或地图上边界，有净空时仍能反弹', () => {
  const level = flat('')
  level.rows[6] = '.'.repeat(8) + '>' + '.'.repeat(WIDTH - 9)
  level.rows[7] = '.'.repeat(7) + 'Y.y' + '.'.repeat(WIDTH - 10)
  level.motion = [{ x: 8, y: 6, axis: 'y', period: 180 }]
  const w = compile(level)
  // At the turn, the enemy's top is exactly at row 9. Next frame it rises 9 units.
  const start = { ...initial(w), frame: 90, y: 8 * UNIT, grounded: false }
  const stomp = (x: number, mask: number) => step(w, { ...start, x, mask }, 0)
  const left = 8 * UNIT
  const right = 9 * UNIT - PLAYER_WIDTH
  for (const [x, mask] of [
    [left - 1, 0],
    [right + 1, 4],
  ]) {
    const crushed = stomp(x, mask)
    assert.equal(crushed.status, 'crushed')
    assert.ok(crushed.y >= start.y)
    assert.equal(crushed.bouncing, false)
  }
  for (const [x, mask] of [
    [left, 0],
    [right, 4],
    [left - 1, 4],
    [right + 1, 0],
  ]) {
    const bounced = stomp(x, mask)
    assert.equal(bounced.status, 'playing')
    assert.equal(bounced.vy, -68)
    assert.equal(bounced.y + UNIT, movingY(w.movers[0], 91))
  }
  level.rows[0] = level.rows[6]
  level.rows[6] = '.'.repeat(WIDTH)
  level.motion[0].y = 0
  const ceiling = compile(level)
  const hit = step(ceiling, { ...start, frame: 150, x: left, y: 0 }, 0)
  assert.equal(hit.status, 'crushed')
  assert.ok(hit.y >= 0)
})

test('同帧开关按颜色聚合，死亡优先于通关，最后一帧仍可过关', () => {
  function above(pair: string) {
    const w = compile(flat(pair))
    const s = { ...initial(w), x: UNIT + 160, y: 9 * UNIT + 31, vy: 10, grounded: false }
    return step(w, s, 0)
  }
  assert.equal(above('11').mask, 1)
  assert.equal(above('12').mask, 3)
  const w = compile(flat(''))
  const near = { ...initial(w), x: (WIDTH - 1) * UNIT - 168, frame: LIMIT - 1 }
  assert.equal(step(w, near, RIGHT).status, 'won')
  const danger = flat('')
  danger.rows[10] = danger.rows[10].slice(0, -2) + '^G'
  assert.equal(step(compile(danger), near, RIGHT).status, 'spikes')
})

test('解法与地图及版本绑定，旧格式须重新验算，能定位非法与未通关的输入', () => {
  const w = compile(levels[0])
  const file = bind(w, sprint)
  const result = judge(w, file)
  assert.equal(result.valid, true)
  assert.equal(result.frames, 284)
  assert.equal(result.switchActivations, 3)
  assert.equal(result.jumps, 5)
  assert.equal(eventsOf(result.history).at(-1)?.kind, 'won')
  assert.equal(file.version, VERSION)
  const legacy = compile({ ...levels[0], version: '0.2', referenceFrames: 1 })
  assert.equal(legacy.referenceFrames, undefined)
  assert.equal(mapId(legacy), mapId(w))
  assert.match(judge(legacy, { ...file, version: '0.2' }).error!, /版本/)
  assert.equal(judge(legacy, file.moves).frames, 284)
  assert.equal(judge(compile(levels[1]), file).valid, false)
  assert.match(judge(w, { ...file, version: 'old' }).error!, /版本/)
  assert.equal(judge(w, { ...file, frames: 1 }).valid, false)
  const bad = judge(w, [
    [15, RIGHT],
    [1, 3],
  ])
  assert.equal(bad.valid, false)
  assert.equal(bad.failureFrame, 15)
  assert.match(judge(w, [[100, RIGHT]]).error!, /尖刺/)
  const delayed = judge(w, [[120, 0], ...sprint])
  assert.ok(delayed.valid)
  assert.ok(delayed.warnings.some((i) => i.message.includes('静止')))
})
