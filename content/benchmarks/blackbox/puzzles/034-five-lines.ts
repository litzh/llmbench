import { board, definePuzzle, ink } from '../../../../packages/engine/blackbox/puzzles.ts'

// 难度 5。先延长单行，再闭合一个环，最后在环上加尾巴。
// 一条 5 格直线需 3 轮，实心 2×2 不动，但后者加一条 3 格的尾巴也需 3 轮。
// 对角 5 点只需 1 轮。15 次可区分单轮计数、方向、隔空影响、端点和闭环。
const b = '.....'
const square = ['##...', '##...', b, b, b]
const tail = ['#####', '##...', b, b, b]
const fork = ['..#..', '..#..', '#####', '..#..', '..#..']
const bent = ['#####', '....#', '#####', '#....', '#####']
const two = ['##...', '##...', '..#..', '...##', '...##']
const knots = ['##...', '##...', '.#...', '.####', '...##']

export default definePuzzle<string[]>({
  title: '五行黑白格',
  tags: ['auto-generate', 'process'],
  author: { model: 'gpt-6.3-astra', effort: 'high', date: '2026-12-31' },
  kind: 'grid',
  level: 5,
  limit: 15,
  description: '输入一个 5×5 方阵，用 5 个字符串从上到下表示各行，# 是黑格，. 是白格。输出一个非负整数。',
  schema: board(5),
  initial: ['.##..', '###..', '...##', '....#', '....#'],
  samples: [['#....', b, b, b, b], ['#####', b, b, b, b], square, ['###..', '##...', b, b, b]],
  tests: [bent, two, ['##...', '##...', '.#...', '.###.', '..#..'], knots],
  extra: [
    Array(5).fill(b),
    Array(5).fill('#####'),
    tail,
    fork,
    ['##...', b, b, b, b],
    ['###..', b, b, b, b],
    ['####.', b, b, b, b],
    ['##...', '.#...', b, b, b],
    ['#....', '.#...', '..#..', '...#.', '....#'],
    ['###..', '#.#..', '###..', b, b],
    ['#####', '#...#', '#...#', '#...#', '#####'],
    ['#####', '#...#', '#.#.#', '#...#', '#####'],
    ['#####', b, '..#..', b, '#####'],
    ['#.#.#', '.#.#.', '#.#.#', '.#.#.', '#.#.#'],
    ['####.', '#..#.', '####.', '...#.', '...##'],
    ['#...#', '#...#', '#####', '..#..', '..#..'],
  ],
  alternates: [
    bent.toReversed(),
    ['...##', '...##', '..#..', '##...', '##...'],
    ['..#..', '.###.', '.#...', '##...', '##...'],
    knots.toReversed(),
    tail.toReversed(),
  ],
  generate: (r) => {
    const density = 2 + r(6)
    return Array.from({ length: 5 }, () =>
      Array.from({ length: 5 }, () => (r(10) < density ? '#' : '.')).join(''),
    )
  },
  features: (g, o) => [ink(g), 3 * Number(o), g.filter((row) => row.includes('##')).length],
  solve: (g) => {
    let turns = 0
    while (true) {
      const next = g.map((row, i) =>
        [...row]
          .map((v, j) => {
            const near = [row[j - 1], row[j + 1], g[i - 1]?.[j], g[i + 1]?.[j]]
            return near.filter((c) => c === '#').length < 2 ? '.' : v
          })
          .join(''),
      )
      if (ink(next) === ink(g)) return turns
      g = next
      turns++
    }
  },
  rule: '每轮同时擦去上下左右合计不足两个黑邻居的所有黑格，直到不再变化，输出实际擦掉了黑格的轮数。',
  checks: [
    [tail, 3],
    [square, 0],
    [fork, 3],
    [bent, 9],
    [two, 1],
    [knots, 0],
    [Array(5).fill(b), 0],
    [['#....', '.#...', '..#..', '...#.', '....#'], 1],
  ],
})
