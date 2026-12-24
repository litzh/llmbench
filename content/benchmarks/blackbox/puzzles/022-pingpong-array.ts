import { definePuzzle, list, numbers } from '../../../../packages/engine/blackbox/puzzles.ts'

// 预期发现过程：先测 [1,1,1] 与 [1,3,1] 会发现输出总和等于元素之和，看似和单向轮转相同；
// 再测 [2,2]（得 [4,3]）或 [3,1,2]（得 [6,2,4]），立刻发现第二轮从右向左扫描，从而锁定往返蛇形扫描。
// 合理错误规律：套用经典单向 Round-Robin（会把 [2,2] 算成 [3,4]、把 [3,1,2] 算成 [6,2,5]）；
// 查询 [2,2] 或 [2,1,2] 即可一击证伪。
// 难度 5，12 次查询足以排除单向轮转、按大小排序，并验证奇数轮/偶数轮的折返方向。
export default definePuzzle<number[]>({
  title: '第四组数字',
  tags: ['auto-generate', 'variant', 'process'],
  kind: 'list',
  level: 5,
  limit: 12,
  description: '输入一个长度为 1～8 的整数数组，每个整数在 1～9 之间。输出一个等长的正整数数组。',
  schema: list(8),
  initial: [2, 1, 2],
  samples: [
    [1, 3, 1],
    [3, 1, 2],
    [2, 4, 1, 3],
  ],
  tests: [
    [2, 2],
    [2, 1, 2],
    [1, 2, 3, 4],
    [4, 3, 2, 1],
  ],
  extra: [
    [1],
    [9],
    [1, 1, 1],
    [2, 2, 2],
    [3, 3, 2],
    [3, 2, 3],
    [2, 3, 2, 3],
    [5, 1, 5, 1, 5],
    [9, 9, 9, 9, 9, 9, 9, 9],
    [1, 2, 3, 4, 5, 6, 7, 8],
    [8, 7, 6, 5, 4, 3, 2, 1],
  ],
  alternates: [
    [2, 3],
    [3, 1, 3],
    [2, 3, 1, 4],
    [4, 2, 3, 1],
    [3, 2, 2, 3],
    [1, 4, 2, 4, 1],
  ],
  generate: (r) => numbers(8, r),
  features: (x, output) => {
    const out = output as number[]
    return [
      x.length,
      Math.max(...x),
      x.reduce((a, b) => a + b, 0),
      out[0] - out[out.length - 1],
    ]
  },
  solve: (x) => {
    const cur = [...x]
    const out = Array<number>(x.length).fill(0)
    let t = 0,
      dir = 1,
      rem = x.length
    while (rem > 0) {
      const start = dir === 1 ? 0 : x.length - 1
      const end = dir === 1 ? x.length : -1
      for (let i = start; i !== end; i += dir) {
        if (cur[i] > 0) {
          t++
          cur[i]--
          if (cur[i] === 0) {
            out[i] = t
            rem--
          }
        }
      }
      dir = -dir
    }
    return out
  },
  rule: '从左向右把每个尚未归零的数减 1，到达右端后调头从右向左把每个尚未归零的数减 1，如此来回往返（跳过零）。按原位置记录每个数在第几次减法时归零。',
  checks: [
    [
      [1, 3, 1],
      [1, 5, 3],
    ],
    [
      [2, 2],
      [4, 3],
    ],
    [
      [3, 1, 2],
      [6, 2, 4],
    ],
    [
      [2, 4, 1, 3],
      [7, 10, 3, 9],
    ],
    [
      [2, 1, 2],
      [5, 2, 4],
    ],
    [
      [1, 2, 3, 4],
      [1, 7, 8, 10],
    ],
    [
      [4, 3, 2, 1],
      [10, 9, 5, 4],
    ],
  ],
})
