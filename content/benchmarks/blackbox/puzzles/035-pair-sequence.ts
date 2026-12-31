import { definePuzzle, z } from '../../../../packages/engine/blackbox/puzzles.ts'

// 难度 5。比较全相同、互不相交和桥接两组的项；短前缀的差分给出每项贡献。
// AB,CD,BC 为 4，AB,BC,CD 为 6，排除总次数或只看单个字母出现次数。
// AB,CD,AB 为 4，排除仅比较前一项。14 次可试方向、自配、断开和先合后分。
const alphabet = 'ABCDEF'
export default definePuzzle<string[]>({
  title: '二字符数组',
  tags: ['auto-generate', 'process'],
  author: { model: 'gpt-6.3-astra', effort: 'high', date: '2026-12-31' },
  kind: 'json',
  level: 5,
  limit: 14,
  description:
    '输入一个长度为 1～12 的数组，每项是由 A、B、C、D、E、F 中任意两个字母组成的字符串，允许重复字母和重复项。输出一个正整数。',
  schema: z
    .array(z.string().regex(/^[A-F]{2}$/))
    .min(1)
    .max(12),
  initial: ['BD', 'EF', 'ED', 'AA', 'DD'],
  samples: [
    ['AB', 'CD', 'EF'],
    ['AB', 'AB', 'AB'],
    ['AB', 'CD', 'AC'],
    ['AB', 'BC', 'CD', 'EF'],
  ],
  tests: [
    ['AA', 'BB', 'AA', 'BA', 'CC', 'CB'],
    ['AB', 'CD', 'EF', 'BC', 'DE', 'AF', 'CD'],
    ['FA', 'AB', 'BC', 'CD', 'DE', 'EF', 'FA'],
    ['AB', 'BC', 'CA', 'AD', 'BE', 'CF', 'DE', 'EF', 'FD'],
  ],
  extra: [
    ['AA'],
    ['AB'],
    ['AB', 'BA'],
    ['AB', 'AB'],
    ['AA', 'AB'],
    ['AB', 'CD'],
    ['AB', 'BC', 'CD'],
    ['AB', 'CD', 'BC'],
    ['AB', 'CD', 'AB'],
    ['AB', 'CD', 'BA'],
    ['AB', 'AC', 'BC'],
    ['AA', 'AA', 'AA'],
    ['AA', 'BB', 'CC', 'DD', 'EE', 'FF'],
    ['AB', 'BC', 'AB', 'DE', 'DE'],
    ['AB', 'AC', 'DE', 'BD', 'CE'],
    ['AB', 'BC', 'CD', 'AB', 'EF'],
    ['AB', 'CD', 'EF', 'AB', 'CD', 'EF', 'AB', 'CD', 'EF', 'AB', 'CD', 'EF'],
    Array(12).fill('FF'),
  ],
  alternates: [
    ['FF', 'EE', 'FF', 'EF', 'DD', 'DE'],
    ['BA', 'DC', 'FE', 'CB', 'ED', 'FA', 'DC'],
    ['AB', 'BC', 'CD', 'DE', 'EF', 'FA', 'AB'],
    ['BA', 'CB', 'AC', 'DA', 'EB', 'FC', 'ED', 'FE', 'DF'],
  ],
  generate: (r) => {
    const n = 3 + r(4)
    return Array.from({ length: 3 + r(10) }, () => alphabet[r(n)] + alphabet[r(n)])
  },
  features: (xs, o) => [
    xs.length,
    new Set(xs.join('')).size,
    xs.filter((x) => x[0] === x[1]).length,
    Number(o) / 3,
  ],
  solve: (xs) => {
    const last: Record<string, number> = {}
    let sum = 0
    for (const [a, b] of xs) {
      const value = 1 + Math.max(last[a] ?? 0, last[b] ?? 0)
      last[a] = last[b] = value
      sum += value
    }
    return sum
  },
  rule: '依次给每项写下比此前所有与它有共同字母的项的最大标号大 1 的标号，无共同项则写 1，输出所有标号之和。',
  checks: [
    [['AA'], 1],
    [['AB', 'CD', 'EF'], 3],
    [['AB', 'CD', 'BC'], 4],
    [['AB', 'BC', 'CD'], 6],
    [['AB', 'CD', 'AB'], 4],
    [['AB', 'BC', 'CD', 'EF'], 7],
    [['AA', 'BB', 'AA', 'BA', 'CC', 'CB'], 12],
    [Array(12).fill('FF'), 78],
  ],
})
