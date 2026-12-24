import { definePuzzle, list, numbers } from '../../../../packages/engine/blackbox/puzzles.ts'

// 难度 3，输出长度提示按高度逐层观察。10 次查询可对比等高、低谷和多个峰。
// [3,3,1,1] 与 [3,1,3,1] 的每层方块数相同，第二层的段数却不同。
export default definePuzzle<number[]>({
  title: '第三组数字',
  tags: ['public', 'structure'],
  kind: 'list',
  level: 3,
  limit: 10,
  description: '输入一个长度为 1～10 的整数数组，每个数在 1～9 之间。输出一个正整数数组。',
  schema: list(10),
  initial: [2, 1, 2],
  samples: [
    [3, 1, 3],
    [2, 4, 1, 3, 3],
    [3, 1, 4, 1, 5],
  ],
  tests: [
    [3, 3, 1, 1],
    [3, 1, 3, 1],
    [5, 2, 4, 3, 5],
    [2, 5, 1, 4, 2, 4, 1, 3],
  ],
  extra: [
    [1],
    [9],
    [1, 2, 3, 4, 5],
    [5, 4, 3, 2, 1],
    [2, 1, 2],
    [4, 4, 2, 4, 4],
    [4, 3, 2, 3, 4],
    [2, 5, 2, 5, 2],
    Array(10).fill(1),
    Array(10).fill(9),
    [9, 1, 9, 1, 9, 1, 9, 1, 9, 1],
  ],
  alternates: [
    [1, 1, 3, 3],
    [1, 3, 1, 3],
    [5, 3, 4, 2, 5],
    [3, 1, 4, 2, 4, 1, 5, 2],
  ],
  generate: (r) => numbers(10, r),
  features: (x, output) => [
    x.length,
    Math.max(...x),
    Math.max(...(output as number[])),
    new Set(x).size,
  ],
  solve: (x) =>
    Array.from(
      { length: Math.max(...x) },
      (_, h) => x.filter((v, i) => v > h && (i === 0 || x[i - 1] <= h)).length,
    ),
  rule: '把数组画成柱状图，从下往上逐层统计这一层有多少段连续的方块。',
  checks: [
    [
      [3, 3, 1, 1],
      [1, 1, 1],
    ],
    [
      [3, 1, 3, 1],
      [1, 2, 2],
    ],
    [
      [5, 2, 4, 3, 5],
      [1, 1, 2, 3, 2],
    ],
    [
      [3, 1, 4, 1, 5],
      [1, 3, 3, 2, 1],
    ],
  ],
})
