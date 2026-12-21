import { initial, LIMIT, movePlayer, settlePlayer, type State, type Move } from '../game.ts'
import type { Arena, Pair, Side } from './maps.ts'

export const TURN = 6
export const RESPAWN = 90
export const sides = [0, 1] as const
export const bots = ['Racer', 'Saboteur', 'Tactician'] as const
export type Bot = (typeof bots)[number]
export type Snapshot = {
  frame: number
  mask: number
  players: Pair<State>
  revive: Pair<number>
  deaths: Pair<number>
  triggered: Pair<number>
  result: Side | 'draw' | null
}
export type Match = { map: string; bots: Pair<Bot | 'Challenger'>; inputs: Pair<Move[]> }

export function start(arena: Arena): Snapshot {
  return {
    frame: 0,
    mask: 0,
    players: [initial(arena.lanes[0]), initial(arena.lanes[1])],
    revive: [0, 0],
    deaths: [0, 0],
    triggered: [0, 0],
    result: null,
  }
}

// One synchronous SDK tick. Neither agent sees the other agent's uncommitted action.
export function simulate(arena: Arena, old: Snapshot, inputs: Pair<number>): Snapshot {
  if (old.result !== null) return old
  const frame = old.frame + 1
  const a = movePlayer(arena.lanes[0], old.players[0], inputs[0])
  const b = movePlayer(arena.lanes[1], old.players[1], inputs[1])
  const toggles = a.toggles | b.toggles
  const mask = old.mask ^ toggles
  const deaths: Pair<number> = [...old.deaths],
    revive: Pair<number> = [...old.revive]
  function finish(i: Side) {
    const world = arena.lanes[i]
    if (revive[i]) {
      if (frame === revive[i]) {
        revive[i] = 0
        return { ...initial(world), frame, mask }
      }
      return { ...old.players[i], mask, frame, input: 0 }
    }
    const state = settlePlayer(world, i === 0 ? a : b, toggles)
    if (state.status !== 'playing' && state.status !== 'won' && state.status !== 'timeout') {
      deaths[i]++
      revive[i] = frame + RESPAWN
    }
    return state.mask === mask ? state : { ...state, mask }
  }
  const players: Pair<State> = [finish(0), finish(1)]
  const wonA = players[0].status === 'won',
    wonB = players[1].status === 'won'
  const result = wonA && wonB ? 'draw' : wonA ? 0 : wonB ? 1 : frame >= LIMIT ? 'draw' : null
  return { frame, mask, players, revive, deaths, triggered: [a.toggles, b.toggles], result }
}

export type Moment = {
  frame: number
  side: Side | 'both'
  kind: 'switch' | 'death' | 'return' | 'finish' | 'draw'
  channel?: number
}
export function replay(arena: Arena, match: Match) {
  if (arena.id !== match.map) throw Error('地图与录像不匹配')
  const inputs = match.inputs.map((moves) => {
    const keys: number[] = []
    for (const [count, key] of moves) {
      if (!Number.isInteger(count) || count < 1 || count + keys.length > LIMIT)
        throw Error('按键时长无效')
      for (let i = 0; i < count; i++) keys.push(key)
    }
    return keys
  })
  if (inputs[0].length !== inputs[1].length) throw Error('双方输入帧数不同')
  let state = start(arena)
  const history = [state],
    events: Moment[] = []
  for (let i = 0; i < inputs[0].length; i++) {
    if (state.result !== null) throw Error('终局后多余的操作')
    const old = state
    state = simulate(arena, old, [inputs[0][i], inputs[1][i]])
    history.push(state)
    const { frame, triggered, result } = state
    for (let channel = 0; channel < 3; channel++) {
      const bit = 1 << channel
      if ((old.mask ^ state.mask) & bit)
        events.push({
          frame,
          kind: 'switch',
          channel,
          side: triggered[0] & triggered[1] & bit ? 'both' : triggered[0] & bit ? 0 : 1,
        })
    }
    for (const side of sides) {
      if (state.deaths[side] > old.deaths[side]) events.push({ frame, side, kind: 'death' })
      if (old.revive[side] && !state.revive[side]) events.push({ frame, side, kind: 'return' })
    }
    if (result !== null)
      events.push(
        result === 'draw'
          ? { frame, side: 'both', kind: 'draw' }
          : { frame, side: result, kind: 'finish' },
      )
  }
  if (state.result === null) throw Error('对战录像不完整')
  return { arena, match, history, events, end: state }
}
