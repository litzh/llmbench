import { definePuzzle, z } from '../../../../packages/engine/blackbox/puzzles.ts'

// 难度 5。两种数字如何交错都能得 0；三个不同数字的最小差给出第一条非零线索。
// 13968 分成 1368 和 9 得 3，更好的值不可能。就近分配从 1、3 各占一组开始，9 已需跨 6。
// 14 次足以比较顺序、组数、最大跳幅和总路程，再构造前瞻选择的反例。
const tests = ['13968', '918273645', '863257', '169455669911']
export default definePuzzle<string>({
  title: '数字串取值',
  tags: ['auto-generate', 'optimization'],
  author: { model: 'gpt-6.3-astra', effort: 'high', date: '2026-12-31' },
  level: 5,
  limit: 14,
  kind: 'json',
  description: '输入由数字 1～9 组成的字符串，长度为 1～16。输出一个非负整数。',
  schema: z.string().regex(/^[1-9]{1,16}$/),
  initial: '2387165',
  samples: ['19191', '159', '123456', '15263748'],
  tests,
  extra: [
    '1',
    '9',
    '11',
    '19',
    '91',
    '111',
    '121',
    '123',
    '132',
    '135',
    '148',
    '158',
    '194',
    '195',
    '196',
    '1591',
    '1919',
    '12345',
    '31571',
    '496',
    '9295',
    '3181',
    '29169',
    '1234567898765432',
    '31819637',
    '1319637',
    '13791638',
    '148148',
    '146136',
    '151913',
    '1992517',
    '14591459',
    '913725',
    '91925267',
    '135797531',
    '1876324',
    '1783295',
    '13896874',
    '141595',
    '192682',
    '42426871',
    '935741',
    '123456789',
    '192837466',
    '169456951',
    '11559919',
    '118955319',
    '1199551379',
    '1'.repeat(16),
    '19'.repeat(8),
  ],
  alternates: [
    ...tests.map((s) => [...s].map((c) => 10 - Number(c)).join('')),
    '96831',
    '681259',
    '82615317',
    '164391687',
  ],
  generate: (r) => {
    const n = 4 + r(13)
    return Array.from({ length: n }, () => 1 + r(9)).join('')
  },
  features: (s, o) => [
    s.length,
    new Set(s).size,
    Math.max(...Array.from(s, Number)) - Math.min(...Array.from(s, Number)),
    Number(o) * 3,
  ],
  solve: (s) => {
    // 两条序列相互可换，记录刚使用的数字为 last，另一组的末尾为 other，0 表示尚未使用。
    let costs = new Map([[0, 0]])
    let last = Number(s[0])
    for (const symbol of s.slice(1)) {
      const v = Number(symbol)
      const next = new Map<number, number>()
      function keep(tail: number, cost: number) {
        next.set(tail, Math.min(next.get(tail) ?? Infinity, cost))
      }
      for (const [other, score] of costs) {
        keep(other, Math.max(score, Math.abs(v - last)))
        keep(last, Math.max(score, other ? Math.abs(v - other) : 0))
      }
      costs = next
      last = v
    }
    return Math.min(...costs.values())
  },
  rule: '依次把每个数字放到两条序列之一的末尾，使两条序列内部所有相邻数字之差的绝对值中的最大值尽可能小，输出这个最小值，没有相邻项时取 0。',
  checks: [
    ['1', 0],
    ['19191', 0],
    ['159', 4],
    ['123456', 1],
    ['15263748', 1],
    ['13968', 3],
    ['3181', 2],
    ['148148', 3],
    ['151913', 4],
  ],
})
