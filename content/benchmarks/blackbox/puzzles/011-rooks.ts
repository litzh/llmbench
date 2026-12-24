import { board, definePuzzle, ink } from '../../../../packages/engine/blackbox/puzzles.ts'

// 难度 4，用 15 次查询从同行、同列的限制推到全局最优。
// 前两道试题的行列黑格计数都相同。第二题若贪心选左上角，只能选到两个。
const blank = '.....'
const blocked = ['.##..', '#....', '#....', blank, blank]
const greedy = ['##...', '#....', '..#..', blank, blank]

export default definePuzzle<string[]>({
  title: '散落的棋子',
  tags: ['public', 'optimization'],
  kind: 'grid',
  level: 4,
  group: 'featured',
  limit: 15,
  description: '输入一幅 5×5 图案，用 5 个字符串表示各行，# 是黑格，. 是白格。输出一个非负整数。',
  schema: board(5),
  initial: ['.#...', '##...', blank, blank, blank],
  samples: [
    ['###..', blank, blank, blank, blank],
    ['##...', '##...', blank, blank, blank],
    ['#....', '.#...', '..#..', blank, blank],
  ],
  tests: [
    blocked,
    greedy,
    ['#...#', '.#...', '.#...', '...#.', '#....'],
    ['##...', '.##..', '..##.', '...##', '#....'],
  ],
  extra: [
    Array(5).fill(blank),
    Array(5).fill('#####'),
    Array(5).fill('..#..'),
    [blank, blank, '..#..', blank, blank],
    [blank, blank, '#####', blank, blank],
    ['..#..', '..#..', '#####', '..#..', '..#..'],
    ['#....', '.#...', '..#..', '...#.', '....#'],
    ['....#', '...#.', '..#..', '.#...', '#....'],
    ['##...', '#....', blank, blank, blank],
    ['#....', '#....', '.####', blank, blank],
    ['###..', '##...', '##...', '##...', '...##'],
    ['#..#.', '##...', '##...', '....#', '..#..'],
    ['#####', '####.', '###..', '##...', '#....'],
  ],
  alternates: [
    blocked.toReversed(),
    greedy.toReversed(),
    ['#....', '...#.', '.#...', '.#...', '#...#'],
    ['#....', '...##', '..##.', '.##..', '##...'],
  ],
  generate: (r) => {
    const density = 1 + r(5)
    return Array.from({ length: 5 }, () =>
      Array.from({ length: 5 }, () => (r(10) < density ? '#' : '.')).join(''),
    )
  },
  features: (g, output) => [
    ink(g),
    g.filter((row) => row.includes('#')).length,
    [...g[0]].filter((_, i) => g.some((row) => row[i] === '#')).length,
    3 * Number(output),
  ],
  solve: (g) => {
    function best(row: number, used: number): number {
      if (row === g.length) return 0
      let count = best(row + 1, used)
      for (let col = 0; col < g.length; col++) {
        const bit = 1 << col
        if (g[row][col] === '#' && !(used & bit)) {
          count = Math.max(count, 1 + best(row + 1, used | bit))
        }
      }
      return count
    }
    return best(0, 0)
  },
  rule: '从黑格中选出尽可能多的格子，使任意两个都不在同一行或同一列。输出最多能选出的格子数。',
  checks: [
    [Array(5).fill(blank), 0],
    [Array(5).fill('#####'), 5],
    [blocked, 2],
    [greedy, 3],
    [['..#..', '..#..', '#####', '..#..', '..#..'], 2],
    [['##...', '.##..', '..##.', '...##', '#....'], 5],
  ],
})
