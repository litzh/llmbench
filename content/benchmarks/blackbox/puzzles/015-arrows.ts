import { definePuzzle, z } from '../../../../packages/engine/blackbox/puzzles.ts'

// 难度 5，用 15 次查询比较单向、相向、镜像和多次折返。
// LR 一步就能离开，RL 并不会无限循环。向两端加箭头可区分固定反弹和逐格翻转。
export default definePuzzle<string>({
  title: '左右之间',
  tags: ['public', 'process'],
  kind: 'json',
  level: 5,
  group: 'featured',
  limit: 15,
  description: '输入一个长度为 1～12 的字符串，只包含 L 和 R。输出一个与输入等长的正整数数组。',
  schema: z.string().regex(/^[LR]{1,12}$/),
  initial: 'RL',
  samples: ['LLL', 'LR', 'RRL'],
  tests: ['LLRR', 'RLL', 'RLRL', 'LRRLL'],
  extra: [
    'L',
    'R',
    'RL',
    'LL',
    'RR',
    'RRR',
    'RLR',
    'LRL',
    'LLR',
    'LRR',
    'RRLL',
    'RRRLL',
    'LLRRL',
    'RLLRL',
    'RLRRL',
    'RLRLR',
    'LRRLR',
    'LLLLLLLLLLLL',
    'RRRRRRRRRRRR',
    'LLLLLLRRRRRR',
    'RRRRRRLLLLLL',
    'RLRLRLRLRLRL',
    'LRLRLRLRLRLR',
    'RRLLRRLLRRLL',
  ],
  alternates: [
    'LLLR',
    'LRRR',
    'RLLR',
    'LRRL',
    'RRLR',
    'LRLL',
    'RLRLL',
    'RRLRL',
    'RRLLR',
    'LLRLR',
    'LRLRL',
    'RRRLR',
    'RLLLL',
    'RLLLR',
    'LRLLR',
    'LLRLL',
  ],
  generate: (r) => Array.from({ length: r(12) + 1 }, () => (r(2) ? 'L' : 'R')).join(''),
  features: (s, output) => [
    5 * s.length,
    s.split('R').length - 1,
    s.split('RL').length - 1,
    Math.max(...(output as number[])) / s.length,
  ],
  solve: (s) =>
    Array.from(s, (_, start) => {
      const arrows = [...s]
      let i = start,
        steps = 0
      // 若永远不出界，被无限次访问的最左格也会无限次向左走，矛盾。
      while (i >= 0 && i < arrows.length) {
        const right = arrows[i] === 'R'
        arrows[i] = right ? 'L' : 'R'
        i += right ? 1 : -1
        steps++
      }
      return steps
    }),
  rule: '从每个位置独立出发，L 向左、R 向右。每走一步就翻转刚离开的箭头，算上走出边界的最后一步。每次出发前恢复原串，按起点顺序输出步数。',
  checks: [
    ['LR', [1, 1]],
    ['RL', [3, 3]],
    ['RRL', [5, 6, 3]],
    ['RLL', [3, 6, 5]],
    ['RLRL', [3, 8, 8, 3]],
    ['RRLL', [5, 10, 10, 5]],
    ['LRRLL', [1, 6, 11, 10, 5]],
  ],
})
