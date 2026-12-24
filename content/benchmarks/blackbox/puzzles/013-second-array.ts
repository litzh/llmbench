import { definePuzzle, list, numbers } from '../../../../packages/engine/blackbox/puzzles.ts'

// 最大输出等于输入之和。把 [2,2,2] 改为 [2,1,2]，前者第一项不受影响，末项提前。
// 难度 5，用 12 次查询区分按大小排序、累计求和与按位置轮流处理，再验证并列情况。
export default definePuzzle<number[]>({
  title: '第二组数字',
  tags: ['public', 'process'],
  kind: 'list',
  level: 5,
  group: 'featured',
  limit: 12,
  description: '输入一个长度为 1～8 的整数数组，每个整数在 1～9 之间。输出一个等长的正整数数组。',
  schema: list(8),
  initial: [3, 2, 1],
  samples: [
    [3, 1, 2],
    [1, 3, 1],
    [2, 4, 1, 3],
  ],
  tests: [
    [3, 3, 1, 2],
    [1, 4, 2, 1, 3],
    [2, 2, 1, 2],
    [4, 1, 3, 2, 4, 1],
  ],
  extra: [
    [1],
    [9],
    [1, 1, 1],
    [2, 2, 2],
    [2, 1, 2],
    [1, 2, 2],
    [3, 2, 1],
    [1, 2, 3],
    [9, 1, 1, 1],
    [1, 1, 1, 9],
    [1, 9, 1, 9, 1, 9, 1, 9],
    Array(8).fill(1),
    Array(8).fill(9),
  ],
  alternates: [
    [3, 1, 2, 3],
    [1, 3, 1, 2, 4],
    [2, 1, 2, 2],
    [1, 4, 3, 2, 1, 4],
  ],
  generate: (r) => numbers(8, r),
  features: (x) => [
    x.length,
    Math.max(...x),
    x.length - new Set(x).size,
    x.filter((n) => n === 1).length,
  ],
  solve: (x) => {
    const remaining = x.slice()
    const times = Array<number>(x.length)
    let time = 0
    while (remaining.some((n) => n > 0)) {
      for (let i = 0; i < remaining.length; i++) {
        if (remaining[i] === 0) continue
        time++
        if (--remaining[i] === 0) times[i] = time
      }
    }
    return times
  },
  rule: '从左向右循环，每次把一个尚未归零的数减 1，跳过零。按原位置记录每个数在第几次减法时归零。',
  checks: [
    [[5], [5]],
    [
      [2, 2, 2],
      [4, 5, 6],
    ],
    [
      [2, 1, 2],
      [4, 2, 5],
    ],
    [
      [1, 2, 2],
      [1, 4, 5],
    ],
    [
      [4, 1, 3, 2, 4, 1],
      [14, 2, 12, 9, 15, 6],
    ],
  ],
})
