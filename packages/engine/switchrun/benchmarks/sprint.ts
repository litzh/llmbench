import {
  compile,
  compress,
  initial,
  step,
  LEFT,
  RIGHT,
  RUN,
  JUMP,
  LIMIT,
  UNIT,
  type Level,
  type Move,
  type State,
} from '../game.ts'

type Landing = { state: State; from?: Landing; hold: number }

// 一直朝旗杆方向冲刺。只在地面决定起跳时机和高度，空中保持方向。
export function solve(map: Level, budget: { timeMs: number }): Move[] {
  if (!(budget.timeMs > 0)) return []
  const deadline = performance.now() + budget.timeMs * 0.95
  const { name, rows, motion, version } = map
  const world = compile({ name, rows, motion, version })
  const goalX = world.rows.join('').indexOf('G') % world.width
  const run = RUN | (goalX * UNIT < world.spawn.x ? LEFT : RIGHT)
  const layers: Landing[][] = Array.from({ length: LIMIT + 1 }, () => [])
  layers[0].push({ state: initial(world), hold: 0 })
  const seen = new Set<string>()
  let best: Landing | undefined
  let expanded = 0
  // 用到达帧分层，同一落点优先保留更早抵达的路线。
  search: for (const layer of layers) {
    for (const node of layer) {
      const s = node.state
      if (best && s.frame >= best.state.frame) break search
      const key = [s.x, s.y, s.vx, s.mask, s.input & JUMP, world.movers.length ? s.frame : 0].join(
        ',',
      )
      if (seen.has(key)) continue
      seen.add(key)
      if (++expanded > 3000 || performance.now() >= deadline) break search
      for (const hold of s.input & JUMP ? [0] : [0, 1, 5, 9, 16]) {
        let next = s
        do {
          const keys = next.frame - s.frame < hold ? run | JUMP : run
          next = step(world, next, keys)
        } while (!next.grounded && next.status === 'playing' && next.frame - s.frame < 120)
        const child = { state: next, from: node, hold }
        if (next.status === 'won' && (!best || next.frame < best.state.frame)) best = child
        if (next.status === 'playing' && next.grounded) layers[next.frame].push(child)
      }
    }
  }
  if (!best) return []
  const inputs = Array<number>(best.state.frame).fill(run)
  for (let node = best; node.from; node = node.from) {
    const start = node.from.state.frame
    inputs.fill(run | JUMP, start, Math.min(start + node.hold, node.state.frame))
  }
  return compress(inputs)
}
