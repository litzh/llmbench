import { definePuzzle, z } from '../../../../packages/engine/blackbox/puzzles.ts'

// 难度 5。用 A 的幂次找翻倍上界，再让重复串出现在非开头、非相邻的位置。
// ABCAB 得 5 而 ABCBC 得 4，排除复制任意旧片段。ABAAAABAAA 得 6，
// 先写 ABAAA 再整体复制；从左到右总复制最长可用后缀则要 9 步。
// 13 次可比较翻倍、仅后缀限制、非局部选择和一个独立的长串。
const tests = ['ABBABBBAB', 'ABCABCBCAB', 'DCDCCDCDCC', 'AAABBBAABBBBA']
const rename = (s: string) => [...s].map((c) => 'BCDA'['ABCD'.indexOf(c)]).join('')
export default definePuzzle<string>({
  title: '字母与数值',
  tags: ['auto-generate', 'optimization'],
  author: { model: 'gpt-6.3-astra', effort: 'high', date: '2026-12-31' },
  level: 5,
  limit: 13,
  kind: 'json',
  description: '输入一个由 A、B、C、D 组成的字符串，长度为 1～16。输出一个正整数。',
  schema: z.string().regex(/^[A-D]{1,16}$/),
  initial: 'ABDCDCDCABB',
  samples: ['ABCA', 'AAAAAAAA', 'ABCDABCD', 'ABABAB'],
  tests,
  extra: [
    'A',
    'AA',
    'AAA',
    'AAAA',
    'AAAAA',
    'AAAAAA',
    'AAAAAAAAA',
    'A'.repeat(16),
    'AB',
    'ABA',
    'ABAB',
    'ABACABA',
    'ABCAB',
    'ABCBC',
    'ABCABC',
    'ABCBCC',
    'AABABA',
    'ABACABAC',
    'ABCACBCA',
    'ABCCBC',
    'AABBABBBAB',
    'ABAAAABAAA',
    'ABAABABAAB',
    'ABBABABBAB',
    'ABABBABABB',
    'ABABBBBABBB',
    'ABACAB',
    'ABABABC',
    'ABCD'.repeat(4),
    'AAABBBABBB',
    'ABAABBABA',
    'ABCABABADABABABA',
    'ABAAABAAA',
    'AAAAAAAABAAAAAAA',
    'ABAABAB',
    'ABAABABB',
    'ABABBABA',
    'AABAAABAB',
  ],
  alternates: [...tests.map(rename), 'DDCCCDCCCD', 'DBCDBCBCDB', 'CABBABBABBAB', 'CDCCCCDCCC'],
  generate: (r) => {
    const k = 2 + r(3),
      n = 5 + r(12)
    let s = ''
    while (s.length < n) {
      if (s.length >= 2 && r(3) === 0) s += s.slice(-1 - r(s.length))
      else s += 'ABCD'[r(k)]
    }
    return s.slice(0, n)
  },
  features: (s, o) => [s.length, new Set(s).size, Number(o), s.length - (s.match(/(.)\1*/g) ?? []).length],
  solve: (s) => {
    const cost = [0]
    for (let n = 1; n <= s.length; n++) {
      let best = cost[n - 1] + 1
      for (let k = 2; 2 * k <= n; k++) {
        if (s.slice(n - k, n) === s.slice(n - 2 * k, n - k)) best = Math.min(best, cost[n - k] + 1)
      }
      cost.push(best)
    }
    return cost[s.length]
  },
  rule: '从空串开始，每步可在末尾写一个字母，也可把当前串的任一非空后缀完整复制一次并接在末尾，输出得到目标串所需的最少步数。',
  checks: [
    ['A', 1],
    ['AAAA', 3],
    ['AAAAAAAA', 4],
    ['ABABAB', 4],
    ['ABCAB', 5],
    ['ABCBC', 4],
    ['ABAAAABAAA', 6],
    ['ABABBABABB', 5],
    ['ABCD'.repeat(4), 6],
  ],
})
