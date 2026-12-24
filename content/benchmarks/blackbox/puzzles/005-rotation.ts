import { definePuzzle, board, draw, ink } from '../../../../packages/engine/blackbox/puzzles.ts'

const blank = ['.....', '.....', '.....', '.....', '.....']

export default definePuzzle<string[]>({
  title: '黑色方块',
  tags: ['public', 'structure'],
  kind: 'grid',
  level: 3,
  group: 'featured',
  limit: 15,
  description: '输入一幅 5×5 图案，用 5 个字符串表示各行，# 是黑格，. 是白格。输出一个非负整数。',
  schema: board(5),
  initial: blank,
  samples: [
    ['#....', ...blank.slice(1)],
    ['#...#', ...blank.slice(1)],
    ['.....', '.....', '..#..', '.....', '.....'],
  ],
  tests: [
    ['##...', '.....', '.....', '.....', '.....'],
    ['#.#.#', '.....', '#.#.#', '.....', '#.#.#'],
    ['.#.#.', '.....', '.....', '.....', '.....'],
    ['.#...', '....#', '.....', '.....', '...#.'],
  ],
  extra: [
    blank,
    Array(5).fill('#####'),
    ['.#...', '....#', '.....', '#....', '...#.'],
    ['#....', '.....', '..#..', '.....', '....#'],
  ],
  alternates: [
    ['.....', '..##.', '.....', '.....', '.....'],
    ['..#..', '.#.#.', '#...#', '.#.#.', '..#..'],
    ['.#...', '.....', '.....', '.#...', '.....'],
    ['...#.', '#....', '.....', '....#', '.....'],
    ['.....', '..#..', '.#.#.', '..#..', '.....'],
    ['.#.#.', '.....', '#...#', '.....', '.#.#.'],
  ],
  features: (g, output) => [ink(g), Number(g[2][2] === '#'), output === 0 ? 10 : 0, Number(output)],
  generate: (r) => draw(5, r),
  solve: (g) => {
    const additions = new Set<number>()
    for (let row = 0; row < 5; row++)
      for (let col = 0; col < 5; col++) {
        if (g[row][col] !== '#') continue
        let i = row,
          j = col
        for (let turn = 0; turn < 3; turn++) {
          ;[i, j] = [j, 4 - i]
          if (g[i][j] === '.') additions.add(i * 5 + j)
        }
      }
    return additions.size
  },
  rule: '最少补多少个黑格，才能让图案绕中心旋转 90° 后和原图完全重合？',
})
