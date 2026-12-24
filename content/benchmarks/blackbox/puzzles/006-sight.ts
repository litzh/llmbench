import { definePuzzle, list, numbers } from '../../../../packages/engine/blackbox/puzzles.ts'

export default definePuzzle<number[]>({
  title: '隐形的直线',
  tags: ['public', 'structure'],
  kind: 'list',
  level: 3,
  group: 'featured',
  limit: 12,
  description: '输入 1～12 个整数，每个数在 1～9 之间。输出等长的非负整数数组。',
  schema: list(12),
  initial: [4, 1, 3, 2],
  samples: [
    [1, 2, 3, 4, 5],
    [5, 4, 3, 2, 1],
    [3, 1, 4, 2],
  ],
  tests: [
    [4, 2, 3, 1, 5],
    [7, 2, 6, 3, 5, 1],
    [3, 1, 2, 3, 1],
    [6, 6, 4, 2, 6],
  ],
  extra: [[9], [1], [2, 2], [5, 1, 5], [5, 4, 2, 5, 1], [9, 8, 7, 6, 5, 4, 3, 2, 1], Array(12).fill(4)],
  generate: (r) => numbers(12, r),
  alternates: [
    [5, 3, 6, 1, 4],
    [6, 3, 9, 2, 7, 4],
    [4, 2, 3, 4, 2],
    [5, 5, 1, 3, 5],
  ],
  features: (x) => [
    x.length,
    new Set(x).size,
    x.filter((v, i) => v === x[i - 1]).length,
    x.filter((v, i) => v > x[i - 1]).length,
  ],
  solve: (x) =>
    x.map((n, i) => {
      let j = i + 1
      while (j < x.length && x[j] < n) j++
      return j - i
    }),
  rule: '从每个位置向右数，计入自己和连续比自己小的数，遇到第一个大于等于自己的数就停下，不计入它。',
})
