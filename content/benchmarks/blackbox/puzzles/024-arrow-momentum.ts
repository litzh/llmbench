import { definePuzzle, z } from '../../../../packages/engine/blackbox/puzzles.ts'

// 预期发现过程：先测纯单向串 LLL（得 [1,2,2]）和 LLLLLL（得 [1,2,2,3,3,3]）发现同向连续移动会按 1,2,3... 加速跨格；
// 再测 RL（得 [3,3]）发现离开时翻转箭头，测 RRL（得 [2,3,3]）确认加速会直接跳过中间格且转向时步长重置为 1。
// 合理错误规律：套用恒定步长 1 的翻转箭头模型（会把 LLL 算成 [1,2,3]、把 RRL 算成 [5,6,3]），
// 或以为加速跨过中间格时也会顺带翻转中间格（测 RRRLLL 得 [8,5,6,6,5,8] 可区分）。
// 难度 5，15 次查询足以分离同向加速、转向重置与跳跃不翻转中间格。
export default definePuzzle<string>({
  title: '方向序列',
  tags: ['auto-generate', 'variant', 'process'],
  kind: 'json',
  level: 5,
  limit: 15,
  description: '输入一个长度为 1～12 的字符串，只包含 L 和 R。输出一个与输入等长的正整数数组。',
  schema: z.string().regex(/^[LR]{1,12}$/),
  initial: 'RRL',
  samples: ['LR', 'RL', 'RRL'],
  tests: ['LLL', 'RLRL', 'RRLL', 'RRRLLL'],
  extra: [
    'L',
    'R',
    'LL',
    'RR',
    'RRR',
    'RLL',
    'LLRR',
    'RRRR',
    'RLLR',
    'LLLLLL',
    'RLRLRL',
    'LRRLRLLRRLRR',
    'RRRRRRLLLLLL',
  ],
  alternates: [
    'LLLL',
    'LRLR',
    'RLLRL',
    'LRRLL',
    'RRRLRL',
    'LLLRRR',
    'RRLRLL',
  ],
  generate: (r) => Array.from({ length: 1 + r(12) }, () => (r(2) ? 'R' : 'L')).join(''),
  features: (s, output) => {
    const out = output as number[]
    return [
      s.length,
      s.split('R').length - 1,
      Math.max(...out),
      out.reduce((a, b) => a + b, 0),
    ]
  },
  solve: (s) =>
    [...s].map((_, start) => {
      const a = [...s]
      let i = start,
        lastDir = 0,
        speed = 0,
        steps = 0
      while (i >= 0 && i < a.length) {
        const d = a[i] === 'R' ? 1 : -1
        a[i] = a[i] === 'R' ? 'L' : 'R'
        speed = d === lastDir ? speed + 1 : 1
        lastDir = d
        i += d * speed
        steps++
      }
      return steps
    }),
  rule: '从每个位置独立出发（每次出发前恢复原串），按当前格箭头方向移动并翻转刚离开的格子（L↔R）。同方向连续移动时步长依次递增（1、2、3…），直接跳过中间格；一旦转向步长重置为 1。算上越界的最后一步，按起点顺序输出步数。',
  checks: [
    ['LR', [1, 1]],
    ['RL', [3, 3]],
    ['LLL', [1, 2, 2]],
    ['RRL', [2, 3, 3]],
    ['RRRR', [3, 2, 2, 1]],
    ['RLRL', [3, 6, 6, 3]],
    ['RRLL', [5, 3, 3, 5]],
    ['RRRLLL', [8, 5, 6, 6, 5, 8]],
  ],
})
