import { definePuzzle, list, numbers } from '../../../../packages/engine/blackbox/puzzles.ts'

export default definePuzzle<number[]>({
  title: '数字机器',
  tags: ['public', 'structure'],
  kind: 'list',
  level: 2,
  limit: 12,
  description: '输入 1～9 个整数，每个数在 1～9 之间。输出一个整数数组。',
  schema: list(9),
  initial: [4, 1, 3, 2],
  samples: [
    [3, 1, 4, 1],
    [2, 5, 3],
  ],
  tests: [
    [3, 3, 1],
    [1, 4, 2, 2, 5],
    [6, 2, 2, 2],
    [1, 1, 1, 1, 7],
  ],
  extra: [[1], [9], [1, 2, 3, 4], [4, 2, 1, 3], [3, 3, 3], Array(9).fill(1), Array(9).fill(9)],
  alternates: [
    [2, 4, 2],
    [4, 3, 1, 3, 6],
    [3, 3, 7, 3],
    [2, 2, 6, 2, 2],
  ],
  features: (x) => [x.length, new Set(x).size, Math.max(...x)],
  generate: (r) => numbers(9, r),
  solve: (x) => Array.from({ length: Math.max(...x) }, (_, i) => x.filter((h) => h > i).length),
  rule: '把输入画成柱状图，从下往上数每一层有多少个方块。',
})
