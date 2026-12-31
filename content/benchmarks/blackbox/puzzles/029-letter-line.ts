import { definePuzzle, z } from '../../../../packages/engine/blackbox/puzzles.ts'

// 难度 4。先从零值猜回文，再尝试改动末尾。ABA 和 ABAC 分别为 0 和 1，
// 但 ABAC 有两对镜像位置不同，排除按错位对数替换。ABC 又排除只看首尾。
// 14 次可验证重复、奇偶长度，以及首尾不同时优先保留哪一侧。
const alphabet = 'ABCD'

export default definePuzzle<string>({
  title: '一行字母',
  tags: ['auto-generate', 'optimization'],
  author: { model: 'gpt-6.3-astra', effort: 'high', date: '2026-12-31' },
  kind: 'json',
  level: 4,
  limit: 14,
  description: '输入由 A、B、C、D 组成的字符串，长度为 1～12。输出一个非负整数。',
  schema: z.string().regex(/^[ABCD]{1,12}$/),
  initial: 'ACDBCA',
  samples: ['ABBA', 'ACBCA', 'ABCA', 'ABCD'],
  tests: ['ABAC', 'DCABACD', 'AABCCB', 'ABCDABCD'],
  extra: [
    'B', 'AA', 'AB', 'ABC', 'ABA', 'AAAB', 'BAAA', 'AAAAAA', 'ABCDA',
    'ABCCAB', 'ACBCAD', 'ABCDDCBA', 'AAAAAAAAAAAA', 'ABCDABCDABCD', 'ACBDCADBBDCA',
  ],
  alternates: ['CDCB', 'DABACAD', 'DDABBA', 'DCBADCBA', 'ACBDCA', 'CABBA'],
  generate: (r) => {
    const size = 2 + r(3)
    const text = Array.from({ length: 1 + r(12) }, () => alphabet[r(size)])
    if (r(3) === 0) {
      for (let i = 0; i < Math.floor(text.length/2); ++i) text[text.length-1-i] = text[i]
      text[r(text.length)] = alphabet[r(size)]
    }
    return text.join('')
  },
  features: (s, out) => [
    s.length, new Set(s).size, Number(s[0] === s.at(-1)), Number(out)*2,
  ],
  solve: (s) => {
    const n = s.length
    const cost = Array.from({ length: n }, () => Array<number>(n).fill(0))
    for (let i = n-2; i >= 0; --i) {
      for (let j = i+1; j < n; ++j) {
        cost[i][j] = s[i] === s[j] ? cost[i+1][j-1] : 1 + Math.min(cost[i+1][j], cost[i][j-1])
      }
    }
    return cost[0][n-1]
  },
  rule: '只允许在任意位置插入字母，输出把输入变成正读反读相同的字符串所需的最少插入数。',
  checks: [
    ['B', 0], ['ABBA', 0], ['ABAC', 1], ['ABC', 2], ['ABCD', 3],
    ['AABCCB', 2], ['ABCDABCD', 5], ['AAAAAAAAAAAA', 0],
  ],
})
