import { definePuzzle, z } from '../../../../packages/engine/blackbox/puzzles.ts'

// 难度 5。先找所有零值的结构；拉开两组相同字母的间距，比较位移和交换次数。
// ABBA 最少需 2 次，ABBBAA 只需把第一个 A 右移 3 格，按首次出现顺序分组反需 6 次。
// ABBCAAB 两两独立最优共 6 步，顺序成环，实际需要 7 步。15 次可分别检验距离、字母改名、多组全局最优。
export default definePuzzle<string>({
  title: '四字母取值',
  tags: ['auto-generate', 'optimization'],
  author: { model: 'gpt-6.3-astra', effort: 'high', date: '2026-12-31' },
  kind: 'json',
  level: 5,
  limit: 15,
  description: '输入一个由 A、B、C、D 组成的字符串，长度为 1～14。输出一个非负整数。',
  schema: z.string().regex(/^[A-D]{1,14}$/),
  initial: 'BADCACBB',
  samples: ['CCAAAB', 'ABAB', 'ABBA', 'ABCABC'],
  tests: ['ABBBAA', 'ABBCAAB', 'DCCABDBAAD', 'CABBCADDBACD'],
  extra: [
    'A',
    'AB',
    'BA',
    'ABA',
    'BAA',
    'ABBBBA',
    'ABBBBAA',
    'AABBBAA',
    'ABBAB',
    'ABAC',
    'ABCA',
    'ABCD',
    'DCBA',
    'AAAAA',
    'ABCCBBAA',
    'ABCBA',
    'ABBCCA',
    'ABCCBA',
    'AABBAA',
    'CBACBA',
    'ABCCAB',
    'ABBCAC',
    'CABABCCB',
    'BCAACBBAC',
    'ABBCCAAB',
    'AABBCAAAB',
    'AABBBCAAAB',
    'ABABABABABABAB',
    'A'.repeat(14),
    'ABCDABCDABCDAB',
    'AAAABBBBCCCCDD',
  ],
  alternates: ['BAAABB', 'BCCABBC', 'DAABCDCBBD', 'DACCBADDCABD', 'AABBCCBCA', 'BDCABBDCACDD'],
  generate: (r) => {
    const n = 2 + r(3)
    return Array.from({ length: 4 + r(11) }, () => 'ABCD'[r(n)]).join('')
  },
  features: (s, o) => [s.length, new Set(s).size, (s.match(/(.)\1*/g) ?? []).length, Number(o)],
  solve: (s) => {
    // 枚举最前面一组的颜色。将同色元素依序向左挪，代价为各自跨过的异色数。
    const best = (t: string): number => {
      if (!t) return 0
      let answer = Infinity
      for (const c of new Set(t)) {
        let cost = 0,
          rest = ''
        for (const letter of t) {
          if (letter === c) cost += rest.length
          else rest += letter
        }
        answer = Math.min(answer, cost + best(rest))
      }
      return answer
    }
    return best(s)
  },
  rule: '每步交换两个相邻字符，输出使每种出现过的字母各自连成一整段所需的最少步数，各段的先后顺序不限。',
  checks: [
    ['CCAAAB', 0],
    ['ABAB', 1],
    ['ABBA', 2],
    ['ABBBAA', 3],
    ['ABCABC', 3],
    ['ABCCBA', 6],
    ['ABBCAAB', 7],
    ['ABCDABCDABCDAB', 33],
    ['ABABABABABABAB', 21],
  ],
})
