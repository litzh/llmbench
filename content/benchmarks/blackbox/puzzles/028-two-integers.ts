import { definePuzzle, z } from '../../../../packages/engine/blackbox/puzzles.ts'

// 难度 3。交换两个数后结果不变。固定 x = 6，把 y 从 5 改成 6 或 8，
// 输出依次为 10、6、12，排除 x+y-1。比较 x+y 与输出的差，检查成倍放大。
// 12 次可覆盖互质、整除、非整除但有公因数及交换顺序四组对照。
type Pair = { x: number; y: number }
const side = z.int().min(1).max(24)
const pair = (x: number, y: number): Pair => ({ x, y })

export default definePuzzle<Pair>({
  title: '两个正整数',
  tags: ['auto-generate', 'algebra'],
  author: { model: 'gpt-6.3-astra', effort: 'high', date: '2026-12-31' },
  kind: 'json',
  level: 3,
  limit: 12,
  description: '输入含两个整数 x 和 y 的对象，x、y 都在 1～24 之间。输出一个正整数。',
  schema: z.strictObject({ x: side, y: side }),
  initial: pair(7, 6),
  samples: [pair(1, 5), pair(3, 4), pair(6, 8), pair(5, 5)],
  tests: [pair(12, 7), pair(16, 24), pair(21, 7), pair(15, 12)],
  extra: [
    pair(1, 1), pair(24, 24), pair(1, 24), pair(24, 1), pair(24, 23),
    pair(6, 6), pair(6, 5), pair(5, 6), pair(6, 7), pair(6, 9), pair(6, 10), pair(6, 12),
  ],
  alternates: [pair(7, 12), pair(24, 16), pair(7, 21), pair(12, 15)],
  generate: (r) => {
    const scale = 1 + r(4)
    const span = Math.floor(24 / scale)
    return pair((1 + r(span)) * scale, (1 + r(span)) * scale)
  },
  features: ({ x, y }, out) => [Math.min(x, y), Math.max(x, y), x+y-Number(out), Number(x > y)],
  solve: ({ x, y }) => {
    // 逐列数对角线穿过的格子。恰好在格点换列时，两边各自只计穿过内部的行。
    let total = 0
    for (let col = 0; col < x; ++col)
      total += Math.ceil((col+1)*y/x) - Math.floor(col*y/x)
    return total
  },
  rule: '输出 x 与 y 的和减去它们的最大公约数，也就是 x 列 y 行方格中一条对角线穿过内部的格子数。',
  checks: [
    [pair(1, 1), 1], [pair(5, 6), 10], [pair(6, 8), 12], [pair(16, 24), 32],
    [pair(21, 7), 21], [pair(15, 12), 24], [pair(23, 24), 46],
  ],
})
