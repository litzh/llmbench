import { definePuzzle, z } from '../../../../packages/engine/blackbox/puzzles.ts'

// 预期发现过程：公开样例均为无环通话，结果与经典并集流言模型（总持有数）完全一致；
// 查询重复通话 ["AB","AB"] 得 3（而非 7）或环路 ["AB","BC","AC"] 得 7（而非 11）后，
// 立刻打破并集先验，发现两人共同已知的秘密会相互抵消（对称差 XOR）。
// 合理错误规律：直接套用经典并集流言传播模型；["AB","AB"] 或 ["AB","BC","AC"] 即可一击证伪。
// 难度 4，12 次查询足以检验反先验、环路、顺序和幂等性。
const pairs = [
  'AB',
  'AC',
  'AD',
  'AE',
  'BA',
  'BC',
  'BD',
  'BE',
  'CA',
  'CB',
  'CD',
  'CE',
  'DA',
  'DB',
  'DC',
  'DE',
  'EA',
  'EB',
  'EC',
  'ED',
] as const

export default definePuzzle<string[]>({
  title: '成对字母',
  tags: ['auto-generate', 'variant', 'process'],
  kind: 'json',
  level: 4,
  limit: 12,
  description:
    '输入一个长度为 1～12 的字符串数组。每个字符串由 A、B、C、D、E 中两个不同的字母组成。输出一个非负整数。',
  schema: z.array(z.enum(pairs)).min(1).max(12),
  initial: ['AB', 'BC', 'AC'],
  samples: [
    ['AB', 'CD'],
    ['AB', 'BC'],
    ['AD', 'BC', 'BE', 'DE'],
  ],
  tests: [
    ['AB', 'AB'],
    ['AB', 'BC', 'AC'],
    ['AB', 'BC', 'CD', 'AD'],
    ['AB', 'BC', 'CD', 'BC', 'AB'],
  ],
  extra: [
    ['AB'],
    ['BA'],
    ['AB', 'BA'],
    ['AB', 'BA', 'AB'],
    ['AB', 'BC', 'AB'],
    ['AB', 'CD', 'AC', 'BD'],
    ['AB', 'BC', 'CD', 'DE'],
    ['AB', 'BC', 'CD', 'DE', 'EA'],
    ['AB', 'BC', 'CD', 'DE', 'CD', 'BC', 'AB'],
    ['AE', 'AD', 'AC', 'AB'],
    Array(12).fill('AB'),
  ],
  alternates: [
    ['CE', 'CE'],
    ['AC', 'CD', 'AD'],
    ['BC', 'CD', 'DE', 'BE'],
    ['DE', 'EC', 'CA', 'EC', 'DE'],
    ['AE', 'ED', 'DC', 'CB', 'BA'],
  ],
  generate: (r) => Array.from({ length: r(12) + 1 }, () => pairs[r(pairs.length)]),
  features: (x, output) => [
    x.length,
    new Set(x.join('')).size,
    Number(output),
    x.length - new Set(x.map((pair) => [...pair].sort().join(''))).size,
  ],
  solve: (x) => {
    const known: Record<string, number> = { A: 1, B: 2, C: 4, D: 8, E: 16 }
    for (const [a, b] of x) {
      const next = known[a] ^ known[b]
      known[a] = next
      known[b] = next
    }
    let total = 0
    for (let bits of Object.values(known)) {
      while (bits) {
        total += bits & 1
        bits >>= 1
      }
    }
    return total
  },
  rule: '五个人起初各持有 1 条自己的秘密。按顺序通话，每次双方只保留仅由其中一人知道的秘密，两人都已知的秘密会同时失效（集合取对称差 XOR）。最终输出五人当前持有的秘密总数。',
  checks: [
    [['AB', 'CD'], 9],
    [['AB', 'BC'], 10],
    [['AD', 'BC', 'BE', 'DE'], 17],
    [['AB', 'AB'], 3],
    [['AB', 'BC', 'AC'], 7],
    [['AB', 'BC', 'CD', 'AD'], 12],
  ],
})
