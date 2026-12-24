import { definePuzzle, z } from '../../../../packages/engine/blackbox/puzzles.ts'

export default definePuzzle<string>({
  title: '神秘的数字串',
  tags: ['public', 'structure'],
  kind: 'digits',
  level: 4,
  group: 'featured',
  limit: 15,
  description: '输入长度为 1～12 的数字字符串，只含 1～9，相邻数字不同。输出一个数字字符串。',
  schema: z.string().regex(/^(?!.*([1-9])\1)[1-9]{1,12}$/),
  initial: '179',
  samples: ['139', '246', '358'],
  tests: ['1379', '9173', '682', '493'],
  extra: ['1', '12', '13', '15', '17', '19', '24', '28', '37', '46', '191', '15951', '137913791379'],
  alternates: ['3197', '7193', '714', '817', '468', '172', '137', '7931'],
  features: (x, output) => [x.length, String(output).length - x.length],
  generate: (r) => {
    let x = String(r(9) + 1)
    const length = r(12) + 1
    while (x.length < length) {
      const d = String(1 + r(9))
      if (!x.endsWith(d)) x += d
    }
    return x
  },
  solve: (x) => {
    let result = x[0]
    for (let i = 1; i < x.length; i++) {
      const a = Number(x[i - 1]) - 1,
        b = Number(x[i]) - 1
      if (((a % 3) + (b % 3)) % 2 === 0 && (Math.floor(a / 3) + Math.floor(b / 3)) % 2 === 0)
        result += String(1 + (a + b) / 2)
      result += x[i]
    }
    return result
  },
  rule: '把 1～9 按行排成九宫格，依次连接输入的数字。直线经过的中间数字也要写下，重复经过时照常记录。',
})
