// 复制到 ../puzzles/011-counter.ts。换题时保留导入路径，替换示例内容。
// 将相同数字打乱排列。1122 和 1212 分别得到 2 和 4，可排除“不同数字的个数”。
// 难度 2，一组对照就能发现相邻关系。12 次查询足够继续验证首尾、零和长段。
import { definePuzzle, z } from '../../../../packages/engine/blackbox/puzzles.ts'

export default definePuzzle<number>({
  title: '神秘计数器',
  kind: 'number',
  level: 2,
  limit: 12,
  description: '输入 1～999999999 之间的整数，输出一个正整数。',
  schema: z.int().min(1).max(999999999),
  initial: 1221,

  // 仅填输入。框架用 solve 生成答案。以下四组输入互不重复。
  samples: [777, 1100, 1212],
  tests: [10001, 90909, 112222, 1234556],
  extra: [1, 10, 111111111, 101010101, 987654321],
  alternates: [23332, 12121, 555511, 1123456],

  // r(n) 返回 0 到 n-1 的整数。故意生成一些相邻重复的数字。
  generate: (r) => {
    let s = String(1 + r(9))
    const length = 1 + r(9)
    while (s.length < length) s += r(3) === 0 ? s.at(-1) : String(r(10))
    return Number(s)
  },
  features: (x, output) => [String(x).length, new Set(String(x)).size, Number(output)],

  solve: (x) => {
    const s = String(x)
    return Array.from(s).filter((digit, i) => i === 0 || digit !== s[i - 1]).length
  },
  rule: '把连续相同的数字合为一段，数一共有几段。',

  // 手算的 [输入, 期望输出]，用于发现参考实现写错的情况。不会额外加入试卷。
  checks: [
    [7, 1],
    [10001, 3],
    [112222, 2],
    [1234556, 6],
  ],
})
