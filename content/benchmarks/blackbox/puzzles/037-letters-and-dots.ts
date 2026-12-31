import { definePuzzle, z } from '../../../../packages/engine/blackbox/puzzles.ts'

// 难度 4。先交换 L、R 的次序，再插入点，测出朝向与距离的作用。
// RRLL 和 RLRL 都有两对，结果却为 4 和 2。RR.L 得 2，排除优先最早的 R。
// 10 次足以检验穿过点、方向、嵌套和未配对的尾部。
const flip = (s: string) =>
  [...s]
    .reverse()
    .map((c) => (c === 'R' ? 'L' : c === 'L' ? 'R' : '.'))
    .join('')
const tests = ['.R.R.L', 'RRL.L.LR.L', 'RR.RLLL..R.L', 'R..LL.RR..L']
export default definePuzzle<string>({
  title: '两种字母和点',
  tags: ['auto-generate', 'process'],
  author: { model: 'gpt-6.3-astra', effort: 'high', date: '2026-12-31' },
  level: 4,
  limit: 10,
  kind: 'json',
  description: '输入由大写字母 L、R 和英文句点 . 组成的字符串，长度为 1～20。输出一个非负整数。',
  schema: z.string().regex(/^[LR.]{1,20}$/),
  initial: 'RL...LR.RL',
  samples: ['L..R', 'R.L', 'LRRLL', 'R.L.RL'],
  tests,
  extra: [
    'L',
    'R',
    '.',
    'LL',
    'RR',
    'RL',
    'LR',
    'R..L',
    'L.R',
    'RRLL',
    'RLRL',
    'RR.L',
    'R.LL',
    'RR..L.L',
    'R.R..LL',
    'RRLRL',
    'RL.RL',
    'L..RR..LLL',
    'L.R...L.RR..L.LLL.R',
    '..RR.L.',
    '.'.repeat(20),
    'R'.repeat(10) + 'L'.repeat(10),
    'LR'.repeat(10),
    'R' + '.'.repeat(18) + 'L',
    'LLLL..RRRR',
    'R.L.R.L.R.L.R.L.R.L.',
    'LLRR...LLRR',
    'RLR.RL..LRLL',
    'R...RRLL...L',
  ],
  alternates: [
    ...tests.map((s, i) => (i === 3 ? '.' + s : flip(s))),
    'R...RLL.L..L',
    'RLRL.LR.L',
    'RRL..R.LL',
  ],
  generate: (r) => {
    const n = 5 + r(16),
      alphabet = ['LR.', 'LLRR.', 'RRRL..', 'RLLL..'][r(4)]
    return Array.from({ length: n }, () => alphabet[r(alphabet.length)]).join('')
  },
  features: (s, o) => [
    s.length,
    s.split('.').length - 1,
    Math.abs(s.split('L').length - s.split('R').length),
    Math.sqrt(Number(o)) * 2,
  ],
  solve: (s) => {
    const right: number[] = []
    let sum = 0
    for (const [i, c] of [...s].entries()) {
      if (c === 'R') right.push(i)
      if (c === 'L' && right.length) sum += i - right.pop()!
    }
    return sum
  },
  rule: '从左向右，每遇到 L 就和它左边尚未配对的最近一个 R 配对，找不到就跳过，输出所有配对在原串中的下标差之和。',
  checks: [
    ['LR', 0],
    ['R..L', 3],
    ['RRLL', 4],
    ['RLRL', 2],
    ['RR.L', 2],
    ['RR..L.L', 9],
    ['R..LL.RR..L', 6],
    ['R'.repeat(10) + 'L'.repeat(10), 100],
  ],
})
