import { definePuzzle, z } from '../../../../packages/engine/blackbox/puzzles.ts'

// 难度 3。从恒等排列只修改一个数，观察影响会不会沿着引用关系传回去。
// [2,1,3,4,5,6] 与 [2,1,2,4,5,6] 中第三项输出从 1 变 3，而它进入的环只有两项。
// 12 次可分别构造自环、二环、带尾环和汇合的两条支路。
const identity = [1, 2, 3, 4, 5, 6]
const chain = [2, 3, 4, 5, 6, 6]
const lasso = [2, 1, 2, 4, 5, 6]

export default definePuzzle<number[]>({
  title: '六个位置',
  tags: ['auto-generate', 'process'],
  author: { model: 'gpt-6.3-astra', effort: 'high', date: '2026-12-31' },
  kind: 'list',
  level: 3,
  limit: 12,
  description: '输入一个长度为 6 的整数数组，每项为 1～6，允许重复。输出一个长度为 6 的整数数组，每项也为 1～6。',
  schema: z.array(z.int().min(1).max(6)).length(6),
  initial: [2, 3, 1, 3, 4, 6],
  samples: [identity, [2, 1, 3, 4, 5, 6], [2, 3, 3, 4, 5, 6]],
  tests: [[4, 4, 4, 4, 4, 4], [3, 1, 2, 6, 5, 4], [2, 3, 4, 2, 4, 5], [6, 4, 2, 1, 6, 6]],
  extra: [
    chain, lasso, [2, 3, 4, 5, 6, 1], [6, 5, 4, 3, 2, 1], [1, 1, 1, 1, 1, 1],
    [2, 1, 4, 3, 6, 5], [1, 1, 2, 2, 4, 4], [4, 6, 4, 5, 6, 4],
  ],
  alternates: [[3, 3, 3, 3, 3, 3], [2, 3, 1, 4, 6, 5], [4, 1, 2, 5, 1, 4], [2, 5, 1, 2, 6, 6]],
  generate: (r) => Array.from({ length: 6 }, () => 1 + r(6)),
  features: (xs, out) => [
    new Set(xs).size, xs.filter((v,i) => v === i+1).length,
    Math.max(...(out as number[])), new Set(out as number[]).size,
  ],
  solve: (xs) => xs.map((_, start) => {
    const seen = new Set<number>()
    let i = start
    while (!seen.has(i)) {
      seen.add(i)
      i = xs[i] - 1
    }
    return seen.size
  }),
  rule: '位置从 1 开始编号，从各位置分别出发，每次跳到当前位置所写的编号，直到首次重访，按起点顺序输出访问过的不同位置数。',
  checks: [
    [identity, [1, 1, 1, 1, 1, 1]],
    [chain, [6, 5, 4, 3, 2, 1]],
    [lasso, [2, 2, 3, 1, 1, 1]],
    [[2, 3, 4, 2, 4, 5], [4, 3, 3, 3, 4, 5]],
    [[6, 4, 2, 1, 6, 6], [2, 4, 5, 3, 2, 1]],
  ],
})
