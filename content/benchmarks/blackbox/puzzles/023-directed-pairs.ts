import { definePuzzle, z } from '../../../../packages/engine/blackbox/puzzles.ts'

// 预期发现过程：对比 ["AB","BC"]（得 3）与 ["BA","BC"]（得 2）立刻发现 XY 具有方向性；
// 再测 ["AB"]（得 1）和 ["AB","BA"]（得 2）确认单向传递；测 ["AB","BC","BD"]（得 5）排除“转交清空”。
// 合理错误规律：误以为是无向双向流言，或误以为传递后发送方会失去原消息；
// 查询 ["AB","BA"] 和 ["AB","BC","BD"] 即可区分。
// 难度 4，12 次查询足以测出方向、传递闭包、顺序依赖与不清空发送方。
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
  title: '字母配对',
  tags: ['auto-generate', 'variant', 'process'],
  kind: 'json',
  level: 4,
  limit: 12,
  description:
    '输入一个长度为 1～12 的字符串数组。每个字符串由 A、B、C、D、E 中两个不同的字母组成。输出一个非负整数。',
  schema: z.array(z.enum(pairs)).min(1).max(12),
  initial: ['AB', 'BC'],
  samples: [
    ['AB', 'BC'],
    ['BA', 'BC'],
    ['AD', 'BC', 'BE', 'DE'],
  ],
  tests: [
    ['AB', 'BA'],
    ['AB', 'BC', 'CD'],
    ['AB', 'BC', 'BD'],
    ['AB', 'CD', 'BC', 'DA'],
  ],
  extra: [
    ['AB'],
    ['BA'],
    ['AB', 'AB'],
    ['AB', 'AC'],
    ['AB', 'BC', 'CA'],
    ['AB', 'BC', 'AB'],
    ['AB', 'CD', 'BC', 'DE'],
    ['DE', 'CD', 'BC', 'AB'],
    ['AB', 'BC', 'CD', 'DE', 'EA'],
    ['AB', 'BC', 'CD', 'DE', 'DC', 'CB', 'BA'],
    Array(12).fill('AB'),
  ],
  alternates: [
    ['CE', 'EC'],
    ['BC', 'CD', 'DE'],
    ['BC', 'CD', 'CE'],
    ['BC', 'DE', 'CD', 'EB'],
    ['AE', 'ED', 'DC', 'CB'],
  ],
  generate: (r) => Array.from({ length: r(12) + 1 }, () => pairs[r(pairs.length)]),
  features: (x, output) => [
    x.length,
    new Set(x.join('')).size,
    Number(output),
    x.length - new Set(x).size,
  ],
  solve: (x) => {
    const known = new Map(Array.from('ABCDE', (c) => [c, new Set([c])] as const))
    for (const [a, b] of x) {
      known.set(b, new Set([...known.get(b)!, ...known.get(a)!]))
    }
    return [...known.values()].reduce((total, messages) => total + messages.size - 1, 0)
  },
  rule: '五个人起初各有一条独有的消息。按顺序处理每个 XY，仅由 X 把目前知道的全部消息单向告知 Y（X 保留自身消息且不获知 Y 的消息）。把每个人新获知的不同消息数相加，自己的初始消息不计。',
  checks: [
    [['AB'], 1],
    [['AB', 'BC'], 3],
    [['BA', 'BC'], 2],
    [['AB', 'BA'], 2],
    [['AD', 'BC', 'BE', 'DE'], 5],
    [['AB', 'BC', 'CD'], 6],
    [['AB', 'BC', 'BD'], 5],
    [['AB', 'CD', 'BC', 'DA'], 6],
  ],
})
