import { JUMP, RIGHT, RUN, UNIT, step, type State, type World } from '../game.ts'
import { simulate, TURN, type Bot, type Snapshot } from './battle.ts'
import type { Arena, Side } from './maps.ts'

export type Agent = { act(state: Snapshot, budget: { timeMs: number }): number[] }
type Plan = { wait: number; jump: number; hold: number }
const fast = RIGHT | RUN
const horizon = TURN * 13
const sprint: Plan = { wait: 0, jump: 0, hold: 0 }
function key(plan: Plan, t: number) {
  return (t < plan.wait ? 0 : fast) | (t >= plan.jump && t < plan.jump + plan.hold ? JUMP : 0)
}

// Short open-loop plans are scored afresh on every observation. An airborne
// player can finish a jump, or release first and schedule the next takeoff.
function choices(player: State, brake: boolean) {
  const plans = [sprint]
  for (let jump = 0; jump <= TURN * 9; jump += TURN) {
    for (const hold of [1, 6, 18]) plans.push({ wait: 0, jump, hold })
  }
  // Braking is a timing adjustment, never a stationary wait loop.
  if (brake && player.grounded && player.vx >= 20)
    for (const wait of [6, 12, 18]) {
      plans.push({ wait, jump: 0, hold: 0 }, { wait, jump: wait, hold: 18 })
    }
  return plans
}

function progress(world: World, s: State, finish: number) {
  if (s.status === 'won') return 500 + (horizon - finish)
  // These courses run west to east. Prefer a safe landing to hovering above the flag.
  const dy = Math.abs(s.y / UNIT - world.rows.findIndex((row) => row.includes('G')))
  const near = world.width - s.x / UNIT < 9
  return (s.x / UNIT) * 5 + s.vx / 32 - (near ? dy * 1.7 : 0) + (s.grounded ? 0.3 : 0)
}
function solo(world: World, player: State, plan: Plan) {
  let s = player
  for (let t = 0; t < horizon; t++) {
    s = step(world, s, key(plan, t))
    if (s.status === 'won') return progress(world, s, t)
    if (s.status !== 'playing') return -300 + t
  }
  return progress(world, s, horizon)
}

// Predict both a racing line and a line that seeks switches. No reading the
// opponent's actual commands, including when the runner invokes us second.
function forecast(world: World, player: State, stop: number) {
  let line = sprint,
    counter = sprint,
    high = -Infinity,
    highAttack = -Infinity
  for (const plan of choices(player, false)) {
    if (performance.now() >= stop) break
    let s = player,
      flips = 0,
      t = 0
    for (; t < horizon && s.status === 'playing'; t++) {
      const old = s
      s = step(world, s, key(plan, t))
      if (s.mask !== old.mask) flips++
    }
    // Both predictions use the same trajectory. A shared winner also lets us
    // skip the second contest simulation for every candidate response.
    const value = s.status === 'playing' || s.status === 'won' ? progress(world, s, t) : -300 + t
    const score = value - plan.hold * 0.01
    const attack = value + flips * 32 - plan.hold * 0.01
    if (score > high) {
      high = score
      line = plan
    }
    if (attack > highAttack) {
      highAttack = attack
      counter = plan
    }
  }
  return { line, counter }
}

export function init(bot: Bot, arena: Arena, side: Side): Agent {
  const world = arena.lanes[side]
  const other = side === 0 ? 1 : 0
  function contest(state: Snapshot, plan: Plan, opponent: Plan) {
    let sim = state,
      t = 0,
      disrupted = 0,
      activated = false
    for (; t < horizon && sim.result === null; t++) {
      const me = key(plan, t),
        them = key(opponent, t)
      sim = simulate(arena, sim, side === 0 ? [me, them] : [them, me])
      if (sim.deaths[side] > state.deaths[side]) return -300 + t
      if (sim.triggered[side]) activated = true
      if (activated && sim.deaths[other] > state.deaths[other]) disrupted = 1
    }
    if (sim.result === other) return -500 + t
    const danger = sim.players[other]
    const denial = disrupted * (bot === 'Saboteur' ? 78 : 38)
    return (
      progress(world, sim.players[side], t) +
      denial -
      (danger.status === 'playing' ? (danger.x / UNIT) * (bot === 'Saboteur' ? 3 : 1.5) : 0)
    )
  }
  return {
    act(state, budget) {
      // Bound forecasting too, especially on a cold VM. Leave time for the
      // last rollout, VM overhead and returning the six keys to the referee.
      const begin = performance.now()
      const stop = begin + budget.timeMs * 0.65
      const self = state.players[side],
        rival = state.players[other]
      const alone = bot === 'Racer' || !!state.revive[other]
      const prediction = alone
        ? null
        : forecast(arena.lanes[other], rival, begin + budget.timeMs * 0.25)
      const line = prediction?.line ?? sprint
      const counter = bot === 'Tactician' && prediction ? prediction.counter : line
      let high = -Infinity,
        best = sprint
      for (const plan of choices(self, true)) {
        if (performance.now() >= stop) break
        const normal = alone ? solo(world, self, plan) : contest(state, plan, line)
        if (counter !== line && performance.now() >= stop) break
        const worst = counter === line ? normal : Math.min(normal, contest(state, plan, counter))
        const score = 0.25 * normal + 0.75 * worst - plan.hold * 0.01 - plan.wait * 0.02
        if (score > high) {
          best = plan
          high = score
        }
      }
      return Array.from({ length: TURN }, (_, t) => key(best, t))
    },
  }
}
