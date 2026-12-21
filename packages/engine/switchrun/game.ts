// Simulation coordinates are integers in units of 1 / UNIT tiles, with +y down.
export const UNIT = 256
export const WIDTH = 34
export const HEIGHT = 14
export const FPS = 60
export const LIMIT = 60 * FPS
export const PLAYER_WIDTH = 192
export const LEFT = 1,
  RIGHT = 2,
  JUMP = 4,
  RUN = 8
export const COLORS = ['R', 'B', 'Y']
export const TILES = '.#=^SG*<>123RBYrby'
export const VERSION = '0.2.1'
// Layouts are compatible, but times and bound replays belong to their own physics version.
export const LEGACY_MAP_VERSION = '0.2'
export const BUDGET = 100
export const PERIODS = [60, 120, 180, 240]
export const COST: Record<string, number> = Object.fromEntries(
  Array.from(TILES, (t) => [
    t,
    '<>'.includes(t) ? 10 : '123*'.includes(t) ? 4 : '^RrBbYy'.includes(t) ? 1 : 0,
  ]),
)
export type Motion = { x: number; y: number; axis: 'x' | 'y'; period: number }
export type Level = {
  name: string
  rows: string[]
  motion?: Motion[]
  version?: string
  referenceFrames?: number
}
export type Mover = Motion & { tile: '<' | '>' }
export type World = Level & {
  width: number
  height: number
  movers: Mover[]
  spawn: { x: number; y: number }
}
export type Issue = { message: string; x?: number; y?: number }
export type Validation = { errors: Issue[]; warnings: Issue[]; cost: number }
export type State = {
  x: number
  y: number
  vx: number
  vy: number
  frame: number
  input: number
  grounded: boolean
  bouncing: boolean
  mask: number
  status: 'playing' | 'won' | 'pit' | 'spikes' | 'crushed' | 'enemy' | 'timeout'
}

// Editing may leave a start missing or a track blocked. This builds only a preview.
// Play, simulation and judging must use compile() instead.
export function draftWorld(level: Level): World {
  const rows = level.rows.slice()
  const width = rows[0].length,
    height = rows.length
  const options = new Map(level.motion?.map((m) => [m.y * width + m.x, m]))
  const movers: Mover[] = []
  const spawn = { x: -2 * UNIT, y: -2 * UNIT }
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const tile = row[x]
      if (tile === 'S') {
        spawn.x = x * UNIT + (UNIT - PLAYER_WIDTH) / 2
        spawn.y = y * UNIT
      }
      if (tile === '<' || tile === '>') {
        const params = options.get(y * width + x)
        movers.push({ tile, x, y, axis: params?.axis ?? 'x', period: params?.period ?? 240 })
      }
    }
  })
  const motion = movers
    .filter((m) => m.axis !== 'x' || m.period !== 240)
    .map(({ x, y, axis, period }) => ({ x, y, axis, period }))
  return {
    version: VERSION,
    name: level.name.trim(),
    rows,
    width,
    height,
    movers,
    spawn,
    ...(motion.length ? { motion } : {}),
    ...(level.version !== LEGACY_MAP_VERSION && level.referenceFrames !== undefined
      ? { referenceFrames: level.referenceFrames }
      : {}),
  }
}

// Whitelist public fields, canonicalize movement defaults and never copy a claimed time.
export function toLevel(w: World): Level {
  return {
    version: VERSION,
    name: w.name,
    rows: w.rows.slice(),
    ...(w.motion ? { motion: w.motion.map((m) => ({ ...m })) } : {}),
  }
}

function quality(world: World, warnings: Issue[]) {
  const { rows, width, height } = world
  const chars = rows.join('')
  const start = chars.indexOf('S'),
    goal = chars.indexOf('G')
  const sx = start % width,
    sy = Math.floor(start / width)
  for (const [i, c] of COLORS.entries()) {
    const key = String(i + 1)
    const block = chars.search(new RegExp(c, 'i'))
    const hasBlock = block >= 0
    if (chars.includes(key) === hasBlock) continue
    const pos = block < 0 ? chars.indexOf(key) : block
    warnings.push({
      message: ['红', '蓝', '黄'][i] + (block < 0 ? '色开关没有对应砖块' : '色砖块没有对应开关'),
      x: pos % width,
      y: Math.floor(pos / width),
    })
  }
  if (Math.abs(sx - (goal % width)) + Math.abs(sy - Math.floor(goal / width)) <= 3)
    warnings.push({ message: '起点和终点相距不超过 3 格', x: sx, y: sy })
  if (
    rows
      .slice(Math.max(0, sy - 2), sy + 3)
      .some((row) => /[>^]/.test(row.slice(Math.max(0, sx - 2), sx + 3)))
  )
    warnings.push({ message: '起点附近有尖刺或巡逻怪', x: sx, y: sy })

  // Ignore physics and switch states. Solid rock alone can prove disconnection.
  const seen = new Set([start])
  for (const n of seen) {
    const x = n % width
    for (const k of [x > 0 ? n - 1 : -1, x < width - 1 ? n + 1 : -1, n - width, n + width]) {
      if (k >= 0 && k < width * height && chars[k] !== '#') seen.add(k)
    }
  }
  const isolated = Array.from(chars).findIndex((t, k) => t !== '#' && !seen.has(k))
  if (isolated !== -1)
    warnings.push({
      message: seen.has(goal) ? '存在与起点隔绝的区域' : '终点与起点被岩石隔开',
      x: isolated % width,
      y: Math.floor(isolated / width),
    })
}

export function validSize(w: number, h: number) {
  return (
    Number.isInteger(w) &&
    Number.isInteger(h) &&
    w >= 16 &&
    w <= 64 &&
    h >= 10 &&
    h <= 32 &&
    w * h <= 1024
  )
}

function inspect(input: unknown): Validation & { world?: World } {
  const errors: Issue[] = [],
    warnings: Issue[] = []
  const report: Validation & { world?: World } = { errors, warnings, cost: 0 }
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    errors.push({ message: '地图应为 JSON 对象' })
    return report
  }
  const level = input as Level
  const { name, rows, version, motion, referenceFrames } = level
  if (
    Object.keys(level).some((k) => !['version', 'name', 'rows', 'motion', 'referenceFrames'].includes(k))
  )
    errors.push({ message: '地图包含未知字段' })
  if (version !== undefined && version !== VERSION && version !== LEGACY_MAP_VERSION)
    errors.push({ message: '不支持的规则版本，请使用 ' + VERSION })
  if (
    typeof name !== 'string' ||
    !name.trim() ||
    name.trim().length > 24 ||
    /[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(name)
  )
    errors.push({ message: '地图名称需要 1 至 24 个可见字符' })
  if (
    referenceFrames !== undefined &&
    (!Number.isInteger(referenceFrames) || referenceFrames < 1 || referenceFrames > LIMIT)
  )
    errors.push({ message: '参考帧数无效' })
  if (!Array.isArray(rows) || rows.length < 10 || rows.length > 32 || typeof rows[0] !== 'string') {
    errors.push({ message: '地图高度需要 10 至 32 行' })
    return report
  }
  const width = rows[0].length
  if (!validSize(width, rows.length)) {
    errors.push({ message: '宽度需为 16 至 64 格，总面积不得超过 1024 格' })
    return report
  }
  let starts = 0,
    goals = 0
  for (let y = 0; y < rows.length; y++) {
    const row = rows[y]
    if (typeof row !== 'string' || row.length !== width) {
      errors.push({ message: '第 ' + (y + 1) + ' 行需要 ' + width + ' 格' })
      continue
    }
    for (let x = 0; x < width; x++) {
      const t = row[x]
      if (!TILES.includes(t)) errors.push({ message: '未知元素', x, y })
      else report.cost += COST[t]
      if (t === 'S') starts++
      if (t === 'G') goals++
    }
  }
  if (starts !== 1 || goals !== 1) errors.push({ message: '地图需要一个起点和一个终点' })
  if (report.cost > BUDGET) errors.push({ message: '制图资源超出 ' + BUDGET + ' 点预算' })
  if (motion !== undefined) {
    if (!Array.isArray(motion) || motion.length > width * rows.length)
      errors.push({ message: '移动参数应为数组' })
    else {
      const anchors = new Set<number>()
      for (const m of motion) {
        if (
          !m ||
          typeof m !== 'object' ||
          Object.keys(m).some((k) => !['x', 'y', 'axis', 'period'].includes(k)) ||
          !Number.isInteger(m.x) ||
          !Number.isInteger(m.y) ||
          m.x < 0 ||
          m.x >= width ||
          m.y < 0 ||
          m.y >= rows.length ||
          (m.axis !== 'x' && m.axis !== 'y') ||
          !PERIODS.includes(m.period)
        ) {
          errors.push({ message: '移动参数无效，方向应为 x 或 y，周期应为 60、120、180 或 240 帧' })
          continue
        }
        const { x, y } = m
        if (rows[y]?.[x] !== '<' && rows[y]?.[x] !== '>')
          errors.push({ message: '移动参数未对应移动物', x, y })
        if (anchors.has(y * width + x)) errors.push({ message: '移动参数重复', x, y })
        anchors.add(y * width + x)
      }
    }
  }
  if (errors.length) return report
  const w = draftWorld(level)
  const reserved = new Set<number>()
  for (const m of w.movers) {
    const span = (m.tile === '<' ? 2 : 1) + (m.axis === 'x' ? 3 : 0)
    const depth = m.axis === 'y' ? 4 : 1
    if (m.x + span > width || m.y + depth > rows.length)
      errors.push({ message: '移动轨迹超出地图', x: m.x, y: m.y })
    for (let y = m.y; y < Math.min(rows.length, m.y + depth); y++)
      for (let x = m.x; x < Math.min(width, m.x + span); x++) {
        const index = y * width + x
        if (reserved.has(index) || ((x !== m.x || y !== m.y) && rows[y][x] !== '.')) {
          errors.push({ message: '移动轨迹重叠或被遮挡', x, y })
        } else reserved.add(index)
      }
  }
  let idle = initial(w)
  if (!idle.grounded) errors.push({ message: '起点下方需要稳定地面', x: cell(idle.x), y: cell(idle.y) })
  if (!errors.length) {
    for (let i = 0; i < FPS; i++) {
      idle = step(w, idle, 0)
      if (idle.status !== 'playing' || idle.x !== w.spawn.x || idle.y !== w.spawn.y) {
        errors.push({ message: '起点需能安全静止 60 帧', x: cell(w.spawn.x), y: cell(w.spawn.y) })
        break
      }
    }
  }
  quality(w, warnings)
  if (!errors.length) report.world = w
  return report
}

export function validate(source: unknown): Validation {
  const { cost, errors, warnings } = inspect(source)
  return { cost, errors, warnings }
}

export function compile(source: Level): World {
  const { world, errors } = inspect(source)
  if (!world)
    throw new Error(
      errors.map((e) => e.message + (e.x === undefined ? '' : ' (' + e.x + ', ' + e.y + ')')).join('，'),
    )
  return world
}
export function solid(tile: string, mask: number) {
  if (tile === '#') return true
  const color = COLORS.indexOf(tile.toUpperCase())
  return color >= 0 && Boolean(mask & (1 << color)) === (tile === tile.toLowerCase())
}

// Absolute positions avoid drift when the travel time doesn't divide the track length.
function displacement({ period }: Mover, frame: number) {
  const t = frame % period
  return Math.floor((Math.min(t, period - t) * 6 * UNIT) / period)
}
export function movingX(mover: Mover, frame: number) {
  return mover.x * UNIT + (mover.axis === 'x' ? displacement(mover, frame) : 0)
}
export function movingY(mover: Mover, frame: number) {
  return mover.y * UNIT + (mover.axis === 'y' ? displacement(mover, frame) : 0)
}

const cell = (n: number) => Math.floor(n / UNIT)
const overlaps = (a: number, size: number, b: number, span: number) => a < b + span && a + size > b
const supported = (x: number, left: number) => overlaps(x, PLAYER_WIDTH, left, 2 * UNIT)

// Switches, spikes and the goal share the same inner contact rectangle.
export function touches(s: State, x: number, y: number) {
  return (
    overlaps(s.x, PLAYER_WIDTH, x * UNIT + 24, UNIT - 48) &&
    overlaps(s.y, UNIT, y * UNIT + 32, UNIT - 32)
  )
}

export function initial(world: World): State {
  const { x, y } = world.spawn
  const under = world.rows[cell(y) + 1]?.[cell(x)] ?? '.'
  return {
    x,
    y,
    vx: 0,
    vy: 0,
    frame: 0,
    input: 0,
    bouncing: false,
    grounded: solid(under, 0) || under === '=',
    mask: 0,
    status: 'playing',
  }
}

function checkInput(input: number) {
  if (!Number.isInteger(input) || input < 0 || input > 15 || (input & 3) === 3)
    throw new Error('无效的按键组合')
}

// Pure transition. Saving/restoring a branch only requires keeping the old state.
export function step(world: World, old: State, input: number): State {
  const contact = movePlayer(world, old, input)
  return settlePlayer(world, contact, contact.toggles)
}

type Contact = { state: State; toggles: number; goal: boolean }

// Movement always sees the previous mask, even when several players hit switches.
export function movePlayer(world: World, old: State, input: number): Contact {
  checkInput(input)
  if (old.status !== 'playing') return { state: old, goal: false, toggles: 0 }
  const { rows, movers } = world
  const state: State = { ...old, frame: old.frame + 1, input, grounded: false }
  const dir = input & RIGHT ? 1 : input & LEFT ? -1 : 0
  const target = dir * (input & RUN ? 32 : 18)
  const accel = old.grounded ? (dir && dir * old.vx < 0 ? 3 : dir ? 1 : 2) : dir ? 1 : 0
  state.vx += Math.max(-accel, Math.min(accel, target - old.vx))
  if (old.grounded && input & JUMP && !(old.input & JUMP)) {
    state.vy = Math.abs(state.vx) >= 25 ? -67 : -59
  }
  // Releasing jump cuts the upward velocity. Spring and stomp impulses are independent.
  if (state.vy < -36 && !old.bouncing && !(input & JUMP)) state.vy = -36
  state.vy = Math.min(80, state.vy + (state.vy < 0 ? 2 : 3))

  let carry = 0,
    lift = 0
  if (old.grounded) {
    for (const m of movers) {
      if (
        m.tile === '<' &&
        old.y + UNIT === movingY(m, old.frame) &&
        supported(old.x, movingX(m, old.frame))
      ) {
        carry = movingX(m, state.frame) - movingX(m, old.frame)
        lift = movingY(m, state.frame) - movingY(m, old.frame)
        break
      }
    }
  }
  // Axis-separated collisions, all displacements strictly smaller than a tile.
  const dx = state.vx + carry
  const side = cell(old.x + dx + (dx > 0 ? PLAYER_WIDTH - 1 : 0))
  state.x += dx
  for (let y = cell(old.y); y <= cell(old.y + UNIT - 1); y++) {
    if (side < 0 || side >= world.width || solid(rows[y]?.[side] ?? '.', old.mask)) {
      state.x = dx > 0 ? side * UNIT - PLAYER_WIDTH : (side + 1) * UNIT
      state.vx = 0
      break
    }
  }
  const x0 = cell(state.x),
    x1 = cell(state.x + PLAYER_WIDTH - 1)
  const dy = state.vy + lift
  const down = dy >= 0
  const edge = cell(old.y + dy + (down ? UNIT - 1 : 0))
  const land = (top: number, bounce = 0) => {
    state.y = top - UNIT
    state.vy = bounce ? -bounce : 0
    state.bouncing = bounce > 0
    state.grounded = !bounce
  }
  state.y += dy
  if (!down && edge < 0) {
    state.y = 0
    state.vy = 0
  }
  for (let x = x0; x <= x1; x++) {
    const tile = rows[edge]?.[x] ?? '.'
    if (solid(tile, old.mask)) {
      if (down) land(edge * UNIT)
      else {
        state.vy = 0
        state.y = (edge + 1) * UNIT
      }
    } else if (down && old.y + UNIT <= edge * UNIT && (tile === '=' || tile === '*')) {
      land(edge * UNIT, tile === '*' ? 92 : 0)
      if (tile === '*') break
    }
  }
  // Both a lift and a stomp can move the player up after the static collision pass.
  const landOnMover = (top: number, bounce = 0) => {
    const head = cell(top - UNIT)
    if (head < 0 || [x0, x1].some((x) => solid(rows[head]?.[x] ?? '.', old.mask)))
      state.status = 'crushed'
    else land(top, bounce)
  }
  for (const m of movers) {
    const left = movingX(m, state.frame)
    const top = movingY(m, state.frame)
    // Test crossing relative to the moving surface, even between whole grid lines.
    const above = old.y + UNIT <= movingY(m, old.frame)
    if (m.tile === '<') {
      if (supported(state.x, left) && above && state.y + UNIT >= top && state.vy >= 0) landOnMover(top)
    } else if (overlaps(state.x, PLAYER_WIDTH, left, UNIT) && overlaps(state.y, UNIT, top, UNIT)) {
      if (above && state.vy >= 0) landOnMover(top, 68)
      else state.status = 'enemy'
    }
    if (state.status !== 'playing') return { state, goal: false, toggles: 0 }
  }
  if (state.y >= world.height * UNIT) state.status = 'pit'
  if (state.status !== 'playing') return { state, goal: false, toggles: 0 }

  let goal = false,
    toggles = 0
  for (let y = cell(state.y); y <= cell(state.y + UNIT - 1); y++) {
    for (let x = x0; x <= x1; x++) {
      const tile = rows[y]?.[x]
      if (!tile || !touches(state, x, y)) continue
      if (tile === '^') state.status = 'spikes'
      if (tile === 'G') goal = true
      if ('123'.includes(tile) && !touches(old, x, y)) toggles |= 1 << (Number(tile) - 1)
    }
  }
  return { state, goal, toggles }
}

// Resolve support, crushing and the finish against the combined switch entries.
export function settlePlayer(world: World, contact: Contact, toggles: number): State {
  const { state: moved, goal } = contact
  if (moved.status !== 'playing' && moved.status !== 'spikes') return moved
  const state = toggles ? { ...moved, mask: moved.mask ^ toggles } : moved
  if (toggles) {
    const { rows, movers } = world
    const x0 = cell(state.x),
      x1 = cell(state.x + PLAYER_WIDTH - 1)
    if (state.grounded) {
      // A switch can remove the player's support on this very frame.
      const below = rows[cell(state.y) + 1]
      state.grounded =
        [x0, x1].some((x) => below?.[x] === '=' || solid(below?.[x] ?? '.', state.mask)) ||
        movers.some(
          (m) =>
            m.tile === '<' &&
            state.y + UNIT === movingY(m, state.frame) &&
            supported(state.x, movingX(m, state.frame)),
        )
    }
    for (let y = cell(state.y); y <= cell(state.y + UNIT - 1); y++) {
      for (let x = x0; x <= x1; x++) {
        if (solid(rows[y]?.[x] ?? '.', state.mask)) state.status = 'crushed'
      }
    }
  }
  if (state.status === 'playing') {
    if (goal) return { ...state, status: 'won' }
    if (state.frame >= LIMIT) return { ...state, status: 'timeout' }
  }
  return state
}

export type Move = [frames: number, keys: number]
export function compress(inputs: number[]): Move[] {
  const moves: Move[] = []
  for (const input of inputs) {
    const last = moves.at(-1)
    if (last?.[1] === input) last[0]++
    else moves.push([1, input])
  }
  return moves
}

// Time and switch history are derived from input, never trusted from the submission.
export function verify(world: World, moves: Move[]) {
  const states = [initial(world)]
  replayInto(world, moves, states)
  return states
}

// Keep the simulated prefix for diagnostics even on a rejected submission.
export function replayInto(world: World, moves: Move[], states: State[]) {
  if (!Array.isArray(moves) || moves.length > LIMIT) throw new Error('解法格式错误')
  for (const move of moves) {
    if (!Array.isArray(move) || move.length !== 2) throw new Error('解法应为 [帧数, 按键] 序列')
    const [frames, keys] = move
    if (!Number.isInteger(frames) || frames <= 0 || frames > LIMIT + 1 - states.length)
      throw new Error('帧数无效或超出时限')
    for (let i = 0; i < frames; i++) {
      const prev = states.at(-1)!
      if (prev.status !== 'playing') throw new Error('游戏结束后仍有输入')
      states.push(step(world, prev, keys))
    }
  }
  if (states.at(-1)!.status !== 'won') throw new Error('该解法未能通关当前地图')
}
