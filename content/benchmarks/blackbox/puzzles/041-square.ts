import { board, definePuzzle, ink } from '../../../../packages/engine/blackbox/puzzles.ts'

// 难度 5。比较有缺口的框与完整框。先封一处再观察，分清新增和原有的封闭区域。
// 四个角斜挡住中心十字，左右封死、上下仍通。堵住中心同时留下两侧各一格，结果为 2。
// 14 次可检验四邻、边界、分叉、多个入口、旧洞以及两个互不影响的空间。
const boardOf = (s: string) => s.split('/')
const transpose = (g: string[]) => [...g[0]].map((_, i) => g.map((row) => row[i]).join(''))
const closed = boardOf('...../.###./.#.#./.###./.....')
const small = boardOf('...../.#.#./.#.#./.###./.....')
const big = boardOf('##.##/#...#/#...#/#...#/#####')
const twoDoors = boardOf('#####/#...#/#...#/#...#/#..##')
const old = boardOf('#####/#.#.#/###.#/#...#/##.##')
const cross = boardOf('...../.#.#./#...#/.#.#./.....')
const tests = [
  old,
  cross,
  boardOf('#.###/#.#.#/###.#/###.#/###.#'),
  boardOf('##.##/#...#/#...#/#...#/##.##'),
]
export default definePuzzle<string[]>({
  title: '黑白方块',
  tags: ['auto-generate', 'optimization'],
  author: { model: 'gpt-6.3-astra', effort: 'high', date: '2026-12-31' },
  level: 5,
  limit: 14,
  kind: 'grid',
  description: '输入一个 5×5 方阵，用 5 个字符串从上到下表示各行，# 是黑格，. 是白格。输出一个非负整数。',
  schema: board(5),
  initial: boardOf('##.##/#...#/#...#/#.#.#/#####'),
  samples: [closed, small, big, twoDoors],
  tests,
  extra: [
    Array(5).fill('.....'),
    Array(5).fill('#####'),
    small.toReversed(),
    big.toReversed(),
    twoDoors.toReversed(),
    ...[
      '#####/#...#/#####/...../.....',
      '##.##/#...#/#####/...../.....',
      '...../.#.#./#...#/.###./.....',
      '#####/#...#/#...#/#...#/#####',
      '#####/#...#/#.#.#/#...#/##.##',
      '...../..#../.#.#./..#../.....',
      '...../...../.#.#./..#../.....',
      '..#../.#.#./#...#/.#.#./.....',
      '#####/#.#.#/#.#.#/#.#.#/#.#.#',
      '#####/#.#.#/#.#.#/#.#.#/###.#',
      '...##/##.##/#...#/##.##/#####',
      '##.##/#...#/##.##/#...#/#####',
      '..#../.#.#./#...#/.#.#./..#..',
      '#.###/#...#/##.##/#...#/###.#',
      '#####/#...#/#.#.#/#...#/####.',
      '#.###/#...#/#####/#...#/##.##',
      '##.##/#.#.#/#...#/#.#.#/##.##',
      '...../..#../...../...../.....',
      '#..../.#.#./#...#/.#.#./.....',
      '..#../.#.#./#...#/.#.#./#..#.',
      '...#./.#.#./#...#/.#.#./....#',
      '.#.#./.#.#./#...#/.#.#./.#.#.',
    ].map(boardOf),
  ],
  alternates: [...tests.map(transpose), transpose(big), transpose(small), transpose(twoDoors)],
  generate: (r) => {
    const frame = r(2) === 0,
      density = 2 + r(6)
    const gate = r(4) * 5 + 1 + r(3)
    return Array.from({ length: 5 }, (_, i) =>
      Array.from({ length: 5 }, (_, j) => {
        const rim = i === 0 ? j : i === 4 ? 5 + j : j === 0 ? 10 + i : j === 4 ? 15 + i : -1
        if (frame && rim >= 0) return rim === gate ? '.' : '#'
        return r(10) < density ? '#' : '.'
      }).join(''),
    )
  },
  features: (g, o) => [ink(g), ink([g[0], g[4], ...g.slice(1, 4).map((s) => s[0] + s[4])]), Number(o) * 2],
  solve: (g) => {
    // 逐个白格试涂，比较涂前涂后仍为白色的内部位置能否沿白格走到边缘。
    const white = g.join('')
    function reachable(block: number) {
      const seen = new Set<number>()
      const visit = (i: number, j: number) => {
        const p = 5 * i + j
        if (i < 0 || i >= 5 || j < 0 || j >= 5 || p === block || white[p] !== '.' || seen.has(p)) return
        seen.add(p)
        visit(i + 1, j)
        visit(i - 1, j)
        visit(i, j + 1)
        visit(i, j - 1)
      }
      for (let k = 0; k < 5; k++) {
        visit(k, 0)
        visit(k, 4)
        visit(0, k)
        visit(4, k)
      }
      return seen.size
    }
    const before = reachable(-1)
    let best = 0
    for (let p = 0; p < 25; p++) if (white[p] === '.') best = Math.max(best, before - reachable(p) - 1)
    return best
  },
  rule: '最多把一个白格涂黑，求有多少个保留的白格能因此从原本可以沿上下左右的白格到达方阵边缘变为不能到达，取最大值。',
  checks: [
    [closed, 0],
    [small, 2],
    [big, 9],
    [twoDoors, 0],
    [old, 5],
    [cross, 2],
    [Array(5).fill('#####'), 0],
    [boardOf('...../...../.#.#./..#../.....'), 1],
  ],
})
