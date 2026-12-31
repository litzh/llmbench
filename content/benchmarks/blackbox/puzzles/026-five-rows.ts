import { board, definePuzzle, ink } from '../../../../packages/engine/blackbox/puzzles.ts'

// 难度 2。让两个黑格由隔开变成共边，输出减少 2。再围出一个白格，
// 3×3 空心框与实心块分别为 16 和 12，可区分只算外圈的猜测。
// 10 次够比较角接触、贴边、分离和带孔的情况。
const b = '.....'
const frame = ['###..', '#.#..', '###..', b, b]
const solid = ['###..', '###..', '###..', b, b]
const diagonal = ['#....', '.#...', '..#..', '...#.', '....#']
const edge = ['#####', '#...#', '#...#', '#...#', '#####']

export default definePuzzle<string[]>({
  title: '五行图案',
  tags: ['auto-generate', 'structure'],
  author: { model: 'gpt-6.3-astra', effort: 'high', date: '2026-12-31' },
  kind: 'grid',
  level: 2,
  limit: 10,
  description: '输入 5 个长度为 5 的字符串，依次表示一幅图案的各行，# 是黑格，. 是白格。输出一个非负整数。',
  schema: board(5),
  initial: [b, '.##..', '..#..', b, b],
  samples: [[b, b, '..#..', b, b], ['##...', b, b, b, b], ['##...', '##...', b, b, b]],
  tests: [diagonal, frame, Array(5).fill('#####'), ['##..#', '.#..#', '.###.', '....#', '...##']],
  extra: [
    Array(5).fill(b), solid, edge, ['#....', b, b, b, b], [b, b, '#####', b, b],
    ['#.#.#', '.#.#.', '#.#.#', '.#.#.', '#.#.#'],
    ['#####', '#.#.#', '#####', '#.#.#', '#####'],
  ],
  alternates: [
    diagonal.toReversed(), frame.toReversed(), ['#####', '#####', '##.##', '#####', '#####'],
    ['##..#', '##..#', '..##.', '..#..', '...##'],
  ],
  generate: (r) => {
    const density = 1 + r(7)
    return Array.from({ length: 5 }, () =>
      Array.from({ length: 5 }, () => r(8) < density ? '#' : '.').join(''))
  },
  features: (g, out) => [ink(g), Number(out)/2, g.filter((row) => row.includes('#')).length],
  solve: (g) => {
    let total = 0
    for (let y = 0; y < 5; ++y) {
      for (let x = 0; x < 5; ++x) {
        if (g[y][x] !== '#') continue
        total += 4
        if (g[y][x-1] === '#') total -= 2
        if (g[y-1]?.[x] === '#') total -= 2
      }
    }
    return total
  },
  rule: '把黑格拼成的图形的所有边界长度相加，包括孔洞边界及贴着画幅边缘的部分，每条格边长为 1。',
  checks: [[frame, 16], [solid, 12], [edge, 32], [diagonal, 20], [Array(5).fill(b), 0]],
})
