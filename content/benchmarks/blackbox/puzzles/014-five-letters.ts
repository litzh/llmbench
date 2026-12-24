import { definePuzzle, z } from '../../../../packages/engine/blackbox/puzzles.ts'

// AB BC CD 和 AB CD BC 连接相同的人，结果却不同，排除了只看最终连通性的规律。
// 难度 5，15 次查询可先验证交换双方、调整顺序，再验证中间发生新通话后重复通话的效果。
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
  title: '五个字母',
  tags: ['public', 'process'],
  kind: 'json',
  level: 5,
  group: 'featured',
  limit: 15,
  description:
    '输入一个长度为 1～12 的字符串数组。每个字符串由 A、B、C、D、E 中两个不同的字母组成。输出一个非负整数。',
  schema: z.array(z.enum(pairs)).min(1).max(12),
  initial: ['AB', 'BC', 'CD'],
  samples: [
    ['AB', 'CD'],
    ['AB', 'BC'],
    ['AD', 'BC', 'BE', 'DE'],
  ],
  tests: [
    ['AB', 'BA', 'AB'],
    ['AB', 'BC', 'CD', 'DE'],
    ['AB', 'CD', 'BC', 'DE'],
    ['AB', 'BC', 'CD', 'BC', 'AB'],
  ],
  extra: [
    ['AB'],
    ['BA'],
    ['AB', 'AB'],
    ['AB', 'BC', 'AB'],
    ['AB', 'BC', 'AC'],
    ['AB', 'BC', 'CD'],
    ['AB', 'CD', 'BC'],
    ['BA', 'CB', 'DC'],
    ['AB', 'CD', 'AC', 'BD'],
    ['AE', 'AD', 'AC', 'AB'],
    ['AB', 'BC', 'CD', 'DE', 'CD', 'BC', 'AB'],
    Array(12).fill('ED'),
  ],
  alternates: [
    ['CE', 'CE', 'EC'],
    ['AE', 'ED', 'DC', 'CB'],
    ['AE', 'DC', 'DE', 'BC'],
    ['DE', 'ED', 'BC', 'CD', 'BE'],
    ['CA', 'AE', 'EB', 'EA', 'AC'],
  ],
  generate: (r) => Array.from({ length: r(12) + 1 }, () => pairs[r(pairs.length)]),
  features: (x, output) => [
    x.length,
    new Set(x.join('')).size,
    Number(output),
    x.length - new Set(x.map((pair) => [...pair].sort().join(''))).size,
  ],
  solve: (x) => {
    const known = new Map(Array.from('ABCDE', (c) => [c, new Set([c])] as const))
    for (const [a, b] of x) {
      // 每次创建新的集合，后续通话不会改变先前通话对象的知识。
      const shared = new Set([...known.get(a)!, ...known.get(b)!])
      known.set(a, shared)
      known.set(b, shared)
    }
    return [...known.values()].reduce((total, messages) => total + messages.size - 1, 0)
  },
  rule: '五个人起初各有一条独有的消息。按顺序通话，每次双方交换目前知道的全部消息。把每个人新获知的不同消息数相加，自己的初始消息不计。',
  checks: [
    [['AB', 'AB'], 2],
    [['AB', 'BC', 'AB'], 6],
    [['AB', 'BC', 'CD'], 9],
    [['AB', 'CD', 'BC'], 8],
    [['AD', 'BC', 'BE', 'DE'], 12],
    [['AB', 'BC', 'CD', 'DE', 'CD', 'BC', 'AB'], 20],
  ],
})
