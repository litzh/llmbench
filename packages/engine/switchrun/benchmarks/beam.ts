import {
  compile,
  compress,
  initial,
  solid,
  step,
  LEFT,
  RIGHT,
  RUN,
  JUMP,
  UNIT,
  PLAYER_WIDTH,
  type Level,
  type Move,
  type State,
  type World,
} from '../game.ts'

// 把角色暂时看成可以向四个方向移动的点，从所有终点开关状态反向求距离。
// 这张表只用于排序。跳跃、惯性、移动物等仍由真实物理模拟判定。
function distances(world: World) {
  const { width, rows } = world
  const cells = rows.join('')
  const size = cells.length
  const dist = new Int16Array(size * 8).fill(10000)
  const queue: number[] = []
  const goal = cells.indexOf('G')
  for (let mask = 0; mask < 8; mask++) {
    const id = mask * size + goal
    dist[id] = 0
    queue.push(id)
  }
  for (const id of queue) {
    const pos = id % size
    const x = pos % width
    const color = '123'.indexOf(cells[pos])
    // 正向进入开关格时翻转通道，反向出格时撤销翻转。
    const before = Math.floor(id / size) ^ (color < 0 ? 0 : 1 << color)
    for (const p of [x ? pos - 1 : -1, x + 1 < width ? pos + 1 : -1, pos - width, pos + width]) {
      if (p < 0 || p >= size || cells[p] === '^' || solid(cells[p], before)) continue
      const prev = before * size + p
      if (dist[prev] === 10000) {
        dist[prev] = dist[id] + 1
        queue.push(prev)
      }
    }
  }
  return (s: State) => {
    const x = (s.x + PLAYER_WIDTH / 2) / UNIT
    const y = s.y / UNIT + 0.5
    const col = Math.floor(x)
    const row = Math.floor(y)
    if (row >= world.height) return 10000
    const id = s.mask * size + row * width + col
    const here = dist[id]
    // 同一格内，优先保留朝距离更短的邻格前进的状态。
    const dx = x - col - 0.5 + (s.vx * 4) / UNIT
    const dy = y - row - 0.5 + (s.vy * 2) / UNIT
    const horizontal =
      col + 1 < width && dist[id + 1] < here ? dx : col && dist[id - 1] < here ? -dx : 0
    const vertical =
      row && dist[id - width] < here
        ? -dy
        : row + 1 < world.height && dist[id + width] < here
          ? dy
          : 0
    return here - horizontal - vertical - (s.grounded ? 2.5 : 0) - Math.abs(s.vx) / 32
  }
}

type Node = { state: State; from?: Node; score: number }

function moves(node: Node) {
  const inputs = Array<number>(node.state.frame)
  while (node.from) {
    inputs.fill(node.state.input, node.from.state.frame, node.state.frame)
    node = node.from
  }
  return compress(inputs)
}

const stride = 6
const width = 96
const directions = [RUN | RIGHT, RUN | LEFT, 0]

export function solve(map: Level, budget: { timeMs: number }): Move[] {
  if (!(budget.timeMs > 0)) return []
  const deadline = performance.now() + budget.timeMs * 0.95
  const { name, rows, motion, version } = map
  const world = compile({ name, rows, motion, version })
  const score = distances(world)
  let beam: Node[] = [{ state: initial(world), score: 0 }]
  while (beam.length && performance.now() < deadline) {
    const next = new Map<string, Node>()
    let best: Node | undefined
    for (const node of beam) {
      const s = node.state
      const jump = s.grounded ? !(s.input & JUMP) : s.vy < -36 && !s.bouncing
      for (const hold of jump ? [0, JUMP] : [0]) {
        for (const dir of directions) {
          let state = s
          for (let i = 0; i < stride && state.status === 'playing'; i++)
            state = step(world, state, dir | hold)
          if (state.status === 'won' && (!best || state.frame < best.state.frame))
            best = { state, from: node, score: 0 }
          if (state.status !== 'playing') continue
          const key = [
            state.x >> 5,
            state.y >> 5,
            Math.round(state.vx / 5),
            Math.round(state.vy / 6),
            state.mask,
            +state.grounded,
            +state.bouncing,
            hold,
          ].join(',')
          const cost = score(state)
          const old = next.get(key)
          if (!old || old.score > cost) next.set(key, { state, from: node, score: cost })
        }
      }
    }
    if (best) return moves(best)
    // 每格每种开关状态最多占八席，避免同一跳跃的细微差别挤掉其他路线。
    const used = new Map<number, number>()
    beam = []
    for (const node of Array.from(next.values()).sort((a, b) => a.score - b.score)) {
      const s = node.state
      const cell =
        (s.mask * world.height + Math.floor(s.y / UNIT)) * world.width + Math.floor(s.x / UNIT)
      const count = used.get(cell) ?? 0
      if (count >= 8) continue
      used.set(cell, count + 1)
      beam.push(node)
      if (beam.length === width) break
    }
  }
  return []
}
