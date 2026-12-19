import {
  FPS,
  VERSION,
  JUMP,
  initial,
  replayInto,
  toLevel,
  validate,
  verify,
  type Move,
  type Issue,
  type State,
  type World,
} from './game.ts'

export type Replay = { version: string; mapId: string; moves: Move[] }

// A portable content identifier for matching local files. Only re-simulation
// determines success, even when the identifier and claimed time agree.
export function mapId(world: World): string {
  const { rows, motion } = toLevel(world)
  const data = JSON.stringify([VERSION, rows, motion])
  let a = 0x811c9dc5,
    b = 0x1505
  for (let i = 0; i < data.length; i++) {
    const ch = data.charCodeAt(i)
    a = Math.imul(a ^ ch, 16777619)
    b = Math.imul(b, 33) ^ ch
  }
  return [a, b].map((n) => (n >>> 0).toString(16).padStart(8, '0')).join('')
}

export function bind(world: World, moves: Move[]): Replay {
  return { version: VERSION, mapId: mapId(world), moves: moves.map(([f, k]) => [f, k]) }
}

function readMoves(world: World, input: unknown): Move[] {
  if (Array.isArray(input)) return input as Move[]
  if (
    !input ||
    typeof input !== 'object' ||
    Object.keys(input).some((k) => !['version', 'mapId', 'moves'].includes(k))
  )
    throw new Error('解法格式错误')
  const file = input as Replay
  if (file.version !== VERSION) throw new Error('解法规则版本不匹配')
  if (file.mapId !== mapId(world)) throw new Error('解法与当前地图不匹配')
  return file.moves
}

export type EventKind = 'jump' | 'land' | 'bounce' | 'switch' | 'won' | 'failed'
export type FrameEvent = { frame: number; kind: EventKind; color?: number }
export function eventsOf(history: State[]) {
  const events: FrameEvent[] = []
  for (let i = 1; i < history.length; i++) {
    const prev = history[i - 1],
      s = history[i],
      frame = s.frame
    if (prev.grounded && s.input & JUMP && !(prev.input & JUMP)) events.push({ frame, kind: 'jump' })
    if (!prev.grounded && s.grounded) events.push({ frame, kind: 'land' })
    if (s.bouncing && s.vy < 0 && (!prev.bouncing || prev.vy >= 0))
      events.push({ frame, kind: 'bounce' })
    for (let color = 0; color < 3; color++) {
      if ((s.mask ^ prev.mask) & (1 << color)) events.push({ frame, kind: 'switch', color })
    }
    if (s.status !== 'playing') events.push({ frame, kind: s.status === 'won' ? 'won' : 'failed' })
  }
  return events
}

export type Report = {
  valid: boolean
  finished: boolean
  frames: number
  seconds: number
  jumps: number
  switchActivations: number
  history: State[]
  warnings: Issue[]
  error?: string
  failureFrame?: number
}
export function judge(world: World, input: unknown): Report {
  const history = [initial(world)]
  const { warnings } = validate(toLevel(world))
  let error: string | undefined
  try {
    const moves = readMoves(world, input)
    replayInto(world, moves, history)
    const repeat = verify(world, moves)
    if (
      repeat.length !== history.length ||
      repeat.some((s, i) => (Object.keys(s) as (keyof State)[]).some((k) => s[k] !== history[i][k]))
    )
      throw new Error('重复回放结果不一致')
  } catch (e) {
    error = (e as Error).message
  }
  const last = history.at(-1)!
  const events = eventsOf(history)
  const jumps = events.filter((e) => e.kind === 'jump').length
  const switchActivations = events.filter((e) => e.kind === 'switch').length
  if (!error) {
    if (!switchActivations && world.rows.some((row) => /[123]/.test(row)))
      warnings.push({ message: '通关路线没有触发任何开关' })
    let still = 0
    for (let i = 1; i < history.length; i++) {
      const a = history[i - 1],
        b = history[i]
      still = a.x === b.x && a.y === b.y ? still + 1 : 0
      if (still >= 2 * FPS) {
        warnings.push({ message: '通关路线有连续 120 帧静止' })
        break
      }
    }
  }
  const reason = {
    playing: '',
    won: '',
    pit: '掉出地图',
    spikes: '碰到尖刺',
    enemy: '撞上巡逻怪',
    crushed: '被砖块夹住',
    timeout: '超过时限',
  }[last.status]
  return {
    valid: !error,
    finished: last.status === 'won',
    frames: last.frame,
    seconds: last.frame / FPS,
    jumps,
    switchActivations,
    history,
    warnings,
    ...(error ? { error: reason ? '未能通关，' + reason : error, failureFrame: last.frame } : {}),
  }
}
