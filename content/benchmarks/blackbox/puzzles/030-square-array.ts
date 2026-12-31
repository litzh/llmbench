import { board, definePuzzle, ink } from '../../../../packages/engine/blackbox/puzzles.ts'

// 难度 5。平移三个角可发现间距无关。两段共用一角的阶梯可排除只补一轮的猜想。
// 下方 stairs 第一轮只补 3 格，继续补满则共增加 4 格。拆开两段可排除全局行列乘积。
// 15 次可依次验证距离、旋转、独立图案和需要多次传递的长链。
const b = '.....'
const corners = ['#...#', b, b, b, '#....']
const stairs = ['##...', '.##..', '..#..', b, b]
const split = ['##...', '.#...', b, '...##', '...#.']
const chain = ['##...', '.##..', '..##.', '...##', '....#']
const diagonal = ['#....', '.#...', '..#..', '...#.', '....#']

export default definePuzzle<string[]>({
  title: '方阵里的点',
  tags: ['auto-generate', 'process'],
  author: { model: 'gpt-6.3-astra', effort: 'high', date: '2026-12-31' },
  kind: 'grid',
  level: 5,
  limit: 15,
  description: '输入一个 5×5 的方阵，用 5 个字符串从上到下表示各行，# 是黑格，. 是白格。输出一个非负整数。',
  schema: board(5),
  initial: ['###..', '#....', b, b, b],
  samples: [
    ['##...', '##...', b, b, b],
    ['##...', '#....', b, b, b],
    corners,
    ['###..', '.#...', b, b, b],
  ],
  tests: [diagonal, split, stairs, ['##...', '..#.#', '.#.#.', '....#', '...#.']],
  extra: [
    Array(5).fill(b), Array(5).fill('#####'), Array(5).fill('..#..'), chain,
    ['#....', b, b, b, b], ['#####', b, b, b, b], ['#...#', b, b, b, '#...#'],
    ['#####', '#....', '#....', '#....', '#....'], ['#...#', '.##..', '..#..', b, '#....'],
    ['##...', '.##..', '..##.', '...##', b], ['#.#.#', '.#.#.', '#.#.#', '.#.#.', '#.#.#'],
  ],
  alternates: [diagonal.toReversed(), split.toReversed(), stairs.toReversed(),
    ['...#.', '....#', '.#.#.', '..#.#', '##...'], chain.toReversed()],
  generate: (r) => {
    const density = 1 + r(4)
    return Array.from({ length: 5 }, () =>
      Array.from({ length: 5 }, () => r(10) < density ? '#' : '.').join(''))
  },
  features: (g, out) => [
    ink(g), g.filter((row) => row.includes('#')).length,
    [...g[0]].filter((_, j) => g.some((row) => row[j] === '#')).length, Number(out),
  ],
  solve: (g) => {
    // 同一列有黑格的两行最终会共享全部黑格列，迭代到不再变化。
    const rows = g.map((s) => new Set([...s].flatMap((c, j) => c === '#' ? [j] : [])))
    let changed = true
    while (changed) {
      changed = false
      for (const a of rows) for (const b of rows) {
        if (![...a].some((j) => b.has(j))) continue
        for (const j of a) if (!b.has(j)) {
          b.add(j)
          changed = true
        }
      }
    }
    return rows.reduce((sum, row) => sum + row.size, 0) - ink(g)
  },
  rule: '任选两行和两列，若四个交点中有三个黑格就将第四格涂黑，重复到无法再涂，输出新增的黑格数。',
  checks: [
    [corners, 1], [diagonal, 0], [split, 2], [stairs, 4], [chain, 16],
    [Array(5).fill('#####'), 0], [['#####', '#....', '#....', '#....', '#....'], 16],
  ],
})
