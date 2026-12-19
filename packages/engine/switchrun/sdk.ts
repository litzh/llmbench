// This module and its two local imports run directly in Node 24 without dependencies.
import {
  UNIT,
  WIDTH,
  HEIGHT,
  validSize,
  TILES,
  LEFT,
  RIGHT,
  JUMP,
  RUN,
  VERSION,
  LIMIT,
  PLAYER_WIDTH,
  compile,
  validate,
  initial,
  movingX,
  movingY,
  solid,
  step,
  toLevel,
  type Level,
  type Motion,
  type State,
  type World,
  type Move,
} from './game.ts'
import { judge, bind, mapId } from './judge.ts'

export {
  compile,
  validate,
  compress,
  UNIT,
  FPS,
  LIMIT,
  VERSION,
  COST,
  BUDGET,
  PERIODS,
} from './game.ts'
export type { Level, Motion, World, State, Move } from './game.ts'
export { mapId, bind, eventsOf } from './judge.ts'
export type { FrameEvent, Replay, Report } from './judge.ts'

export const Action = { NONE: 0, LEFT, RIGHT, JUMP, RUN } as const

export class MapBuilder {
  private rows: string[][]
  private motion = new Map<string, Motion>()
  name: string

  constructor(width = WIDTH, height = HEIGHT, name = '自制关卡') {
    if (!validSize(width, height))
      throw new RangeError('地图宽 16～64 格，高 10～32 格，总面积最多 1024 格')
    this.rows = Array.from({ length: height }, () => Array(width).fill('.'))
    this.name = name
  }

  private check(x: number, y: number) {
    if (!Number.isInteger(x) || !Number.isInteger(y) || !this.rows[y]?.[x])
      throw new RangeError(`坐标 (${x}, ${y}) 超出地图范围`)
  }

  set(x: number, y: number, tile: string) {
    this.check(x, y)
    if (tile.length !== 1 || !TILES.includes(tile)) throw new Error('未知地图字符')
    if (tile === 'S' || tile === 'G') {
      for (const row of this.rows) {
        const previous = row.indexOf(tile)
        if (previous >= 0) row[previous] = '.'
      }
    }
    if (this.rows[y][x] !== tile) this.motion.delete(`${x},${y}`)
    this.rows[y][x] = tile
    return this
  }

  setSpawn(x: number, y: number) {
    return this.set(x, y, 'S')
  }
  setGoal(x: number, y: number) {
    return this.set(x, y, 'G')
  }

  fill(x: number, y: number, width: number, height: number, tile: string) {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1)
      throw new RangeError('填充区域需要正整数宽高')
    if ((tile === 'S' || tile === 'G') && width * height > 1)
      throw new Error('起点和终点只能占一格')
    this.check(x, y)
    this.check(x + width - 1, y + height - 1)
    for (let j = y; j < y + height; j++) {
      for (let i = x; i < x + width; i++) this.set(i, j, tile)
    }
    return this
  }

  setMotion(x: number, y: number, axis: Motion['axis'], period: number) {
    this.check(x, y)
    if (!'<>'.includes(this.rows[y][x])) throw new Error('该位置没有移动物锚点')
    this.motion.set(`${x},${y}`, { x, y, axis, period })
    return this
  }

  draft(): Level {
    return {
      version: VERSION,
      name: this.name,
      rows: this.rows.map((row) => row.join('')),
      motion: Array.from(this.motion.values(), (m) => ({ ...m })),
    }
  }

  cost() {
    return this.validate().cost
  }
  validate() {
    return validate(this.draft())
  }
  export() {
    return toLevel(compile(this.draft()))
  }
}

export class Game {
  private world: World
  private state: State
  private id: string

  constructor(level: Level | Game) {
    if (level instanceof Game) {
      this.world = level.world
      this.id = level.id
      this.state = level.snapshot()
    } else {
      this.world = compile(level)
      this.id = mapId(this.world)
      this.state = initial(this.world)
    }
  }

  reset() {
    this.state = initial(this.world)
    return this.snapshot()
  }
  clone() {
    return new Game(this)
  }
  snapshot(): State {
    return { ...this.state }
  }
  restore(snapshot: State) {
    const s = snapshot
    if (
      !s ||
      ![s.frame, s.input, s.mask, s.x, s.y, s.vx, s.vy].every(Number.isSafeInteger) ||
      s.frame < 0 ||
      s.frame > LIMIT ||
      s.input < 0 ||
      s.input > 15 ||
      (s.input & 3) === 3 ||
      s.mask < 0 ||
      s.mask > 7 ||
      s.x < 0 ||
      s.x + PLAYER_WIDTH > this.world.width * UNIT ||
      s.y < 0 ||
      s.y >= (this.world.height + 1) * UNIT ||
      typeof s.grounded !== 'boolean' ||
      typeof s.bouncing !== 'boolean' ||
      !['playing', 'won', 'pit', 'spikes', 'crushed', 'enemy', 'timeout'].includes(s.status)
    )
      throw new Error('无效的游戏快照')
    this.state = { ...snapshot }
  }
  getState() {
    return this.snapshot()
  }
  isFinished() {
    return this.state.status === 'won'
  }
  isDead() {
    return !this.isFinished() && this.state.status !== 'playing'
  }
  getTile(x: number, y: number) {
    return this.world.rows[y]?.[x]
  }
  isSolid(x: number, y: number) {
    return (
      x < 0 || x >= this.world.width || y < 0 || solid(this.getTile(x, y) ?? '.', this.state.mask)
    )
  }

  getEntities(frame = this.state.frame) {
    if (!Number.isSafeInteger(frame) || frame < 0) throw new RangeError('帧号应为非负整数')
    return this.world.movers.map((m) => ({
      ...m,
      left: movingX(m, frame),
      top: movingY(m, frame),
      width: (m.tile === '<' ? 2 : 1) * UNIT,
    }))
  }

  // Include time, switch mask, jump edge and bounce mode. Position alone is not a sufficient key.
  stateKey() {
    const s = this.state
    return [
      this.id,
      s.frame,
      s.x,
      s.y,
      s.vx,
      s.vy,
      s.input,
      +s.grounded,
      +s.bouncing,
      s.mask,
      s.status,
    ].join(':')
  }

  step(input: number) {
    this.state = step(this.world, this.state, input)
    return this.snapshot()
  }

  simulate(inputs: Iterable<number>) {
    for (const input of inputs) {
      if (this.state.status !== 'playing') break
      this.state = step(this.world, this.state, input)
    }
    return this.snapshot()
  }

  replay(moves: Move[]) {
    return bind(this.world, moves)
  }
}

export function verify(level: Level, solution: unknown) {
  return judge(compile(level), solution)
}

// SVG labels are limited to engine tile characters. Never insert arbitrary map names or markup.
export function preview(level: Level, history: State[] = []) {
  const world = compile(level)
  const size = 24
  const w = world.width * size,
    h = world.height * size
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">`,
    '<defs><pattern id="grid" width="24" height="24" patternUnits="userSpaceOnUse"><path d="M0 24V0H24" fill="none" stroke="#343752"/></pattern></defs>',
    '<rect width="100%" height="100%" fill="#15172b"/><rect width="100%" height="100%" fill="url(#grid)"/>',
  ]
  const colors = ['#ff7482', '#60b6ff', '#ffda65']
  const tileColors: Record<string, string> = {
    '#': '#5b7284',
    '=': '#cfa890',
    '*': '#ef94ff',
    '^': '#e47898',
    S: '#67ebc2',
    G: '#f5edaa',
    '<': '#a2e1ff',
    '>': '#f8ad91',
  }
  for (const m of world.movers) {
    const x = m.x * size,
      y = m.y * size
    const dx = m.axis === 'x' ? 72 : 0,
      dy = m.axis === 'y' ? 72 : 0
    const width = (m.tile === '<' ? 2 : 1) * size
    parts.push(
      `<rect x="${x + 1}" y="${y + 1}" width="${width + dx - 2}" height="${size + dy - 2}" fill="#253456" stroke="#90ceff" stroke-dasharray="4 3"/>`,
    )
    parts.push(
      `<text x="${x + dx + width / 2}" y="${y + dy + 16}" fill="#fff" font-family="monospace" font-size="11" text-anchor="middle">${m.period}</text>`,
    )
  }
  for (const [j, row] of world.rows.entries()) {
    for (let i = 0; i < row.length; i++) {
      const tile = row[i]
      if (tile === '.') continue
      const x = i * size,
        y = j * size
      const color = tileColors[tile] ?? colors['123RBYrby'.indexOf(tile) % 3]
      const ghost = 'rby'.includes(tile)
      const label = tile === '<' ? '&lt;' : tile === '>' ? '&gt;' : tile
      parts.push(
        `<rect x="${x + 1}" y="${y + 1}" width="${tile === '<' ? 46 : 22}" height="22" rx="3" stroke="${color}" fill="${ghost ? 'none' : color}"${ghost ? ' stroke-dasharray="4 3"' : ''}/>`,
      )
      if (tile !== '#')
        parts.push(
          `<text x="${x + 12}" y="${y + 17}" font-size="16" font-family="monospace" text-anchor="middle" fill="${ghost ? color : '#15172b'}">${label}</text>`,
        )
    }
  }
  if (history.length) {
    if (history.some((s) => !Number.isSafeInteger(s.x) || !Number.isSafeInteger(s.y)))
      throw new Error('轨迹坐标应为有限整数')
    const px = (units: number) => ((units * size) / UNIT).toFixed(2)
    const points = history
      .map((s) => px(s.x + PLAYER_WIDTH / 2) + ',' + px(s.y + UNIT / 2))
      .join(' ')
    parts.push(
      `<polyline points="${points}" fill="none" stroke="#fff" stroke-width="2" stroke-dasharray="4 2"/>`,
    )
  }
  parts.push('</svg>')
  return parts.join('\n')
}
