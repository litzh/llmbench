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

// 估计穿越地形和开关的距离。移动物、跳跃高度和速度只在 step 中判定。
function estimate(world: World) {
  const { width, rows } = world
  const cells = rows.join('')
  const area = cells.length
  const distance = new Int16Array(area * 8).fill(-1)
  const queue: number[] = []
  const goal = cells.indexOf('G')
  for (let mask = 0; mask < 8; mask++) {
    const id = mask * area + goal
    distance[id] = 0
    queue.push(id)
  }
  for (const id of queue) {
    const pos = id % area
    const x = pos % width
    const color = '123'.indexOf(cells[pos])
    const before = Math.floor(id / area) ^ (color < 0 ? 0 : 1 << color)
    for (const p of [x ? pos - 1 : -1, x + 1 < width ? pos + 1 : -1, pos - width, pos + width]) {
      if (p < 0 || p >= area || cells[p] === '^' || solid(cells[p], before)) continue
      const prev = before * area + p
      if (distance[prev] < 0) {
        distance[prev] = distance[id] + 1
        queue.push(prev)
      }
    }
  }
  return distance
}

type Path = { state: State; from?: Path; tap?: boolean }
type Candidate = Path & { score: number; cell: number; key: number }

function moves(node: Path) {
  const inputs = Array<number>(node.state.frame)
  while (node.from) {
    inputs.fill(node.state.input, node.from.state.frame, node.state.frame)
    if (node.tap) inputs[node.from.state.frame] |= JUMP
    node = node.from
  }
  return compress(inputs)
}

const directions = [RIGHT | RUN, LEFT | RUN, 0]
const stride = 6
const width = 192

// 每 1/8 格划一档，速度也按区间合并。键只用于裁剪，模拟始终保留精确状态。
// 64×32 格以下最多需 512×256 个位置区间，水平和竖直速度分别用 17、32 档。
function stateKey(s: State, phase: number) {
  let key = ((phase * 8 + s.mask) * 512 + (s.x >> 5)) * 256 + (s.y >> 5)
  key = (key * 17 + Math.round((s.vx + 32) / 4)) * 32 + Math.round((s.vy + 92) / 6)
  return key * 8 + (s.grounded ? 4 : 0) + (s.bouncing ? 2 : 0) + (s.input & JUMP ? 1 : 0)
}

export function solve(map: Level, budget: { timeMs: number }): Move[] {
  if (!(budget.timeMs > 0)) return []
  const deadline = performance.now() + budget.timeMs * 0.95
  const { name, rows, motion, version } = map
  const world = compile({ name, rows, motion, version })
  const distance = estimate(world)
  const seen = new Set<number>()
  const visits = new Uint32Array(distance.length)
  let beam: Path[] = [{ state: initial(world) }]
  while (beam.length && performance.now() < deadline) {
    const next = new Map<number, Candidate>()
    let won: Path | undefined
    // 720 是全部移动周期的公倍数，每 18 帧一个区间，允许等平台再试。
    const frame = beam[0].state.frame + stride
    const phase = world.movers.length ? Math.floor((frame % 720) / 18) : 0
    for (const node of beam) {
      const s = node.state
      const jump = s.grounded ? !(s.input & JUMP) : s.vy < -36 && !s.bouncing
      // 起跳时也试单帧点按，适合低矮通道。
      const durations = !jump ? [0] : s.grounded ? [0, stride, 1] : [0, stride]
      for (const hold of durations) {
        for (const dir of directions) {
          let state = s
          for (let i = 0; i < stride && state.status === 'playing'; i++) {
            state = step(world, state, i < hold ? dir | JUMP : dir)
          }
          if (state.status === 'won' && (!won || state.frame < won.state.frame)) {
            won = { state, from: node, tap: hold === 1 }
          }
          if (state.status !== 'playing') continue
          const x = Math.floor((state.x + PLAYER_WIDTH / 2) / UNIT)
          const y = Math.floor(state.y / UNIT + 0.5)
          if (y >= world.height) continue
          const cell = (state.mask * world.height + y) * world.width + x
          const key = stateKey(state, phase)
          if (seen.has(key)) continue
          const cost = distance[cell] < 0 ? distance.length : distance[cell]
          // 多次走过的格子降权。开关变化后的同一位置仍值得重新探索。
          const score =
            cost + visits[cell] * 2 - (state.grounded ? 2.5 : 0) - Math.abs(state.vx) / 32
          const old = next.get(key)
          if (!old || old.score > score)
            next.set(key, { state, from: node, tap: hold === 1, score, cell, key })
        }
      }
    }
    if (won) return moves(won)
    const used = new Map<number, number>()
    beam = []
    for (const node of Array.from(next.values()).sort((a, b) => a.score - b.score)) {
      const count = used.get(node.cell) ?? 0
      if (count >= 6) continue
      used.set(node.cell, count + 1)
      beam.push(node)
      seen.add(node.key)
      visits[node.cell]++
      if (beam.length === width) break
    }
  }
  return []
}
