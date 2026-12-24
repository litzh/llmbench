import { definePuzzle, z } from '../../../../packages/engine/blackbox/puzzles.ts'

export default definePuzzle<number>({
  title: '奇怪的数字',
  tags: ['public', 'structure'],
  kind: 'number',
  level: 1,
  group: 'tool',
  limit: 15,
  description: '输入 1～999999999 之间的整数，输出一个非负整数。',
  schema: z.int().min(1).max(999999999),
  initial: 1986,
  samples: [1234, 8888, 609, 2026],
  tests: [10086, 987654321, 666999, 123578],
  extra: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 444, 800000008, 888888888, 999999999],
  alternates: [80903, 341985672, 446664, 473829, 60099, 4869, 990660, 666000, 108, 68, 30, 414, 888],
  features: (x) => {
    const s = String(x)
    return [s.length, new Set(s).size, Number(s.includes('8')), Number(s.includes('0'))]
  },
  generate: (r) => 1 + r(999999999),
  solve: (x) =>
    Array.from(String(x)).reduce((sum, c) => sum + ('069'.includes(c) ? 1 : c === '8' ? 2 : 0), 0),
  rule: '数十进制数字里的封闭区域。0、6、9 各有一个，8 有两个，4 采用顶部开口的写法。',
})
