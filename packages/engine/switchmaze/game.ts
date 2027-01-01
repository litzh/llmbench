export type Maze = { name: string; rows: string[]; limit?: number }
export type Direction = 'U' | 'D' | 'L' | 'R'
export type State = {
  x: number
  y: number
  steps: number
  mask: number
  // 只记录下次触发第二种颜色的格子，编号为 y * width + x。
  phases: ReadonlySet<number>
  status: 'playing' | 'won' | 'lost'
}
export type Verdict = {
  ok: boolean
  message: string
  moves: string
  states: State[]
  errorStep?: number
}

export const SWITCHES: Record<string, string> = {
  '1': 'R',
  '2': 'B',
  '3': 'Y',
  '4': 'RY',
  '5': 'YR',
  '6': 'RB',
  '7': 'BR',
  '8': 'BY',
  '9': 'YB',
}
export const RELEASES: Record<string, string> = Object.fromEntries(
  Array.from('HIJKLMNOP', (tile, i) => [tile, SWITCHES[i + 1]]),
)
export const ALL_SWITCHES: Record<string, string> = { ...SWITCHES, ...RELEASES }
const colors = 'RBY'
const tiles = '#.SGRBYrby' + Object.keys(ALL_SWITCHES).join('')
const deltas: Record<Direction, [number, number]> = {
  U: [0, -1],
  D: [0, 1],
  L: [-1, 0],
  R: [1, 0],
}

export function validate(value: unknown): string[] {
  if (!value || typeof value !== 'object') return ['地图必须是对象']
  const { name, limit, rows } = value as Partial<Maze>
  const errors: string[] = []
  if (typeof name !== 'string' || !name.trim()) errors.push('请填写地图名称')
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 9999))
    errors.push('步数上限应为 1 到 9999 的整数')
  if (!Array.isArray(rows) || rows.length < 3 || rows.length > 32)
    return [...errors, '地图高度应为 3 到 32 格']
  const width = rows[0]?.length
  if (typeof rows[0] !== 'string' || width < 3 || width > 32)
    return [...errors, '地图宽度应为 3 到 32 格']
  let starts = 0
  let goals = 0
  for (const [y, row] of rows.entries()) {
    if (typeof row !== 'string' || row.length !== width)
      return [...errors, `第 ${y + 1} 行应为长度 ${width} 的字符串`]
    for (let x = 0; x < width; x++) {
      if (!tiles.includes(row[x])) return [...errors, `第 ${y + 1} 行第 ${x + 1} 列的字符无效`]
      if (row[x] === 'S') starts++
      if (row[x] === 'G') goals++
    }
  }
  if (starts !== 1) errors.push('地图需要恰好一个起点 S')
  if (goals !== 1) errors.push('地图需要恰好一个终点 G')
  return errors
}

function check(maze: Maze) {
  const errors = validate(maze)
  if (errors.length) throw new Error(errors.join('，'))
}

export function initial(maze: Maze): State {
  check(maze)
  return spawn(maze)
}

function spawn(maze: Maze): State {
  const y = maze.rows.findIndex((row) => row.includes('S'))
  const x = maze.rows[y].indexOf('S')
  return { x, y, steps: 0, mask: 0, phases: new Set(), status: 'playing' }
}

export function solid(tile: string, mask: number): boolean {
  if (tile === '#') return true
  const bit = colors.indexOf(tile.toUpperCase())
  return bit >= 0 && Boolean(mask & (1 << bit)) === (tile === tile.toLowerCase())
}

// 手动游玩中撞墙不消耗步数。验证器通过对象相等识别这类非法指令。
export function step(maze: Maze, state: State, move: Direction): State {
  if (state.status !== 'playing') return state
  const [dx, dy] = deltas[move]
  const x = state.x + dx
  const y = state.y + dy
  const tile = maze.rows[y]?.[x]
  if (!tile || solid(tile, state.mask)) return state

  let mask = state.mask
  let phases: Set<number> | undefined
  function trigger(cycle: string, key: number) {
    if (!cycle) return
    const second = state.phases.has(key)
    mask ^= 1 << colors.indexOf(cycle[second ? 1 : 0])
    if (cycle.length === 2) {
      phases ??= new Set(state.phases)
      if (second) phases.delete(key)
      else phases.add(key)
    }
  }
  // 只在确认能走后结算两格。落脚处即使变成实体墙，也不撤销这一步。
  const width = maze.rows[0].length
  trigger(RELEASES[maze.rows[state.y][state.x]], state.y * width + state.x)
  trigger(SWITCHES[tile], y * width + x)
  const steps = state.steps + 1
  const status = tile === 'G' ? 'won' : steps === maze.limit ? 'lost' : 'playing'
  return { x, y, steps, mask, phases: phases ?? state.phases, status }
}

function legend(switches: Record<string, string>): string {
  return Object.entries(switches)
    .map(([tile, cycle]) => `${tile}=${cycle.split('').join('→')}`)
    .join('，')
}

function tileRules(maze: Maze): string[] {
  const cycle = '单色开关每次触发同一种颜色，双色开关从箭头左边的颜色开始交替循环。'
  const hasRelease = maze.rows.some((row) => [...row].some((tile) => RELEASES[tile]))
  if (!hasRelease) {
    return [
      'R、B、Y 分别代表红、蓝、黄墙。大写初始为实体，小写 r、b、y 初始可通行。',
      '每次进入开关格，立即翻转对应颜色的所有墙。实体变为可通行，可通行变为实体。',
      cycle,
      legend(SWITCHES) + '。',
      '每个开关格独立记录下次触发的颜色。即使数字相同，触发一个格子也不会推进另一个格子的循环。',
    ]
  }
  return [
    'R、B、Y 分别是初始为实体的红、蓝、黄墙，r、b、y 分别是初始可通行的红、蓝、黄墙。',
    '每步先按移动前的墙判断能否进入目标格。撞墙或越界时不触发任何开关。',
    '数字是普通开关，只在进入时触发。字母 H 至 P 是松发开关，只在成功离开时触发。',
    '移动成功后，先触发离开的松发开关（若有），再触发进入的普通开关（若有）。',
    '每次触发都翻转对应颜色的所有墙。实体变为可通行，可通行变为实体。同色翻转两次会复原。',
    '若落脚处变成实体墙，这一步仍有效，可以从该格离开，但在它恢复可通行前不能再次进入。',
    cycle,
    legend(SWITCHES) + '。',
    legend(RELEASES) + '。',
    '每个开关格独立记录下次触发的颜色，即使符号相同也互不影响。只有实际触发时，该格才推进循环。',
  ]
}

export function prompt(maze: Maze): string {
  check(maze)
  return [
    '请独立推理这道 Switch Maze 迷宫题。禁止编写或执行代码、使用工具或调用求解器。',
    '从 S 出发到达 G，优先保证路线可行，再尽量减少步数。地图从上往下排列，每行从左到右。',
    '每步移动一格，U 上、D 下、L 左、R 右。不能越界或进入实体墙，首次到达 G 必须立即结束。',
    '# 是永久实体墙，. 是空地。起点、终点和开关都可通行。',
    ...tileRules(maze),
    '',
    '```text',
    ...maze.rows,
    '```',
    '',
    '只输出一行由 U、D、L、R 组成的移动序列，不要附加说明、标点或代码。',
  ].join('\n')
}

export function verify(maze: Maze, answer: string): Verdict {
  const states: State[] = []
  let moves = ''
  const fail = (message: string, errorStep?: number): Verdict => ({
    ok: false,
    message,
    errorStep,
    states,
    moves,
  })
  const errors = validate(maze)
  if (errors.length) return fail(errors.join('，'))
  let state = spawn(maze)
  states.push(state)
  if (typeof answer !== 'string' || answer.length > 65536)
    return fail('请提交不超过 65536 个字符的文本')
  const text = answer.trim()
  const block = /^```(?:text|txt|plaintext)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/i.exec(text)
  const sequence = (block?.[1] ?? text).replace(/\s/g, '').toUpperCase()
  if (!sequence) return fail('请输入移动序列')
  moves = sequence.match(/^[UDLR]*/)![0]
  for (const move of moves) {
    const n = state.steps + 1
    if (state.status === 'won') return fail(`已到达终点，第 ${n} 步为多余指令`, n)
    if (state.status === 'lost') return fail(`第 ${n} 步超出步数上限`, n)
    const next = step(maze, state, move as Direction)
    if (next === state) {
      const [dx, dy] = deltas[move as Direction]
      const x = state.x + dx
      const y = state.y + dy
      const tile = maze.rows[y]?.[x]
      const reason = tile ? `撞墙（第 ${y + 1} 行第 ${x + 1} 列，${tile}）` : '越界'
      return fail(`第 ${n} 步 ${move} ${reason}`, n)
    }
    state = next
    states.push(state)
  }
  if (moves.length < sequence.length) {
    const n = moves.length + 1
    return fail(`第 ${n} 步指令无效，只允许 U、D、L、R`, n)
  }
  if (state.status === 'lost') return fail('步数已用完，未到达终点', state.steps)
  if (state.status !== 'won') return fail(`执行了 ${state.steps} 步，未到达终点`)
  return { ok: true, message: `验证通过，${state.steps} 步到达终点`, moves, states }
}
