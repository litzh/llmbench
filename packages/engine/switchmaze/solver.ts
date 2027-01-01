import { ALL_SWITCHES, initial, RELEASES, solid, type Maze, type State } from './game.ts'

export type Analysis = {
  status: 'solved' | 'unsolvable' | 'unknown'
  moves: string
  visited: number
  paths: number
  repeats: number
  collisions: number
}

const directions = 'UDLR'
const pathCap = 1_000_000
const defaultBudget = 120_000

type Node = {
  pos: number
  mask: number
  phases: bigint
  depth: number
  paths: number
  parent?: Node
  move: string
}

type Trigger = { first: number; second: number; bit: bigint }

function toggle(trigger: Trigger, phases: bigint): number {
  return trigger.bit && phases & trigger.bit ? trigger.second : trigger.first
}

// 从指定状态继续搜索，忽略已经消耗的步数和关卡步数限制。
// visited 包含起点和整个最短解所在层。paths 饱和于 100 万条。
export function solve(maze: Maze, options: { from?: State; maxStates?: number } = {}): Analysis {
  const { from = initial(maze), maxStates = defaultBudget } = options
  const budget = Math.floor(maxStates)
  const result: Analysis = {
    status: 'unknown',
    moves: '',
    visited: 0,
    paths: 0,
    repeats: 0,
    collisions: 0,
  }
  if (!(budget >= 1)) return result

  const width = maze.rows[0].length
  const cells = maze.rows.join('')
  const goal = cells.indexOf('G')
  const delta = [-width, width, -1, 1]
  // 预编译实体墙、开关。每个双色开关分配独立的一位，不受 32 位限制。
  const blocked = new Uint8Array(cells.length)
  const enter = new Array<Trigger | undefined>(cells.length)
  const leave = new Array<Trigger | undefined>(cells.length)
  let bit = 1n
  let startPhases = 0n
  for (let pos = 0; pos < cells.length; pos++) {
    const tile = cells[pos]
    const cycle = ALL_SWITCHES[tile]
    if (cycle) {
      const trigger = { first: 1 << 'RBY'.indexOf(cycle[0]), second: 0, bit: 0n }
      if (cycle.length === 2) {
        trigger.second = 1 << 'RBY'.indexOf(cycle[1])
        trigger.bit = bit
        if (from.phases.has(pos)) startPhases |= bit
        bit <<= 1n
      }
      if (RELEASES[tile]) leave[pos] = trigger
      else enter[pos] = trigger
    } else if (tile === '#') blocked[pos] = 255
    else if (tile !== '.') {
      for (let mask = 0; mask < 8; mask++) {
        if (solid(tile, mask)) blocked[pos] |= 1 << mask
      }
    }
  }

  const start: Node = {
    pos: from.y * width + from.x,
    mask: from.mask,
    phases: startPhases,
    depth: 0,
    paths: 1,
    move: '',
  }
  // 一级索引按位置和墙状态分桶，二级索引保留完整的开关相位。
  const buckets = new Array<Map<bigint, Node> | undefined>(cells.length * 8)
  buckets[start.pos * 8 + start.mask] = new Map([[start.phases, start]])
  const queue = [start]
  result.visited = 1
  let winner: Node | undefined = start.pos === goal ? start : undefined
  let paths = winner ? 1 : 0
  for (let i = 0; i < queue.length; i++) {
    const node = queue[i]
    if (winner && node.depth === winner.depth) break
    const x = node.pos % width
    // 各方向成功离开时的效果相同。判断目标格能否进入仍使用原来的 node.mask。
    const release = leave[node.pos]
    const exitMask = release ? node.mask ^ toggle(release, node.phases) : node.mask
    const exitPhases = release?.bit ? node.phases ^ release.bit : node.phases
    for (let d = 0; d < 4; d++) {
      if ((d === 2 && x === 0) || (d === 3 && x === width - 1)) continue
      const pos = node.pos + delta[d]
      if (pos < 0 || pos >= cells.length || blocked[pos] & (1 << node.mask)) continue
      const press = enter[pos]
      const mask = press ? exitMask ^ toggle(press, exitPhases) : exitMask
      const phases = press?.bit ? exitPhases ^ press.bit : exitPhases
      const bucket = (buckets[pos * 8 + mask] ??= new Map<bigint, Node>())
      let next = bucket.get(phases)
      if (next) {
        if (next.depth !== node.depth + 1) continue
        next.paths = Math.min(pathCap, next.paths + node.paths)
      } else {
        // 即使已经找到终点，未完成本层搜索时仍不能确认最短路径总数。
        if (queue.length >= budget) return result
        if (bucket.size === 1) result.collisions++
        next = {
          pos,
          mask,
          phases,
          depth: node.depth + 1,
          paths: node.paths,
          parent: node,
          move: directions[d],
        }
        bucket.set(phases, next)
        result.visited = queue.push(next)
      }
      if (pos === goal) {
        winner ??= next
        paths = Math.min(pathCap, paths + node.paths)
      }
    }
  }
  if (!winner) return { ...result, status: 'unsolvable' }

  const actions: string[] = []
  const seen = new Set<number>()
  const repeated = new Set<number>()
  function record(pos: number) {
    if (seen.has(pos)) repeated.add(pos)
    seen.add(pos)
  }
  for (let node = winner; node.parent; node = node.parent) {
    actions.push(node.move)
    if (leave[node.parent.pos]?.bit) record(node.parent.pos)
    if (enter[node.pos]?.bit) record(node.pos)
  }
  const moves = actions.reverse().join('')
  return { ...result, status: 'solved', moves, paths, repeats: repeated.size }
}

export function diagnose(
  maze: Maze,
  from: State,
  maxStates?: number,
): 'trapped' | 'dead' | 'over-limit' | 'ok' | 'unknown' {
  const result = solve(maze, { from, maxStates })
  if (result.status === 'unknown') return 'unknown'
  if (result.status === 'unsolvable') return result.visited === 1 ? 'trapped' : 'dead'
  if (maze.limit !== undefined && from.steps + result.moves.length > maze.limit) return 'over-limit'
  return 'ok'
}

// 合法轨迹中，一旦终点不可达，后续状态也一定不可达。二分定位首次死局。
// 无法判定时不把预算不足当作死局。步数耗尽与结构性死局无关。
export function firstDeadStep(maze: Maze, states: State[], maxStates?: number): number | undefined {
  let low = 0
  let high = states.length - 1
  const status = (index: number) => solve(maze, { from: states[index], maxStates }).status
  if (high < 0 || status(high) !== 'unsolvable') return undefined
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    const value = status(mid)
    if (value === 'unknown') return undefined
    if (value === 'solved') low = mid + 1
    else high = mid
  }
  return low
}
