import { definePuzzle, z } from '../../../../packages/engine/blackbox/puzzles.ts'

// 难度 1。先看重复位置是否保持，再把 25 换成 52。两者都得到 12，排除按数值大小排名。
// 10 次可试单字符、穿插重复、全换符号以及九种数字都出现的长串。
export default definePuzzle<string>({
  title: '两行数字',
  tags: ['auto-generate', 'structure'],
  author: { model: 'gpt-6.3-astra', effort: 'high', date: '2026-12-31' },
  kind: 'digits',
  level: 1,
  limit: 10,
  description: '输入长度为 1～15、只含 1～9 的数字串。输出一个等长的数字串，也只含 1～9。',
  schema: z.string().regex(/^[1-9]{1,15}$/),
  initial: '3983',
  samples: ['777', '8585', '43994'],
  tests: ['91191', '6632663', '987654321', '5135182358'],
  extra: ['1', '9', '25', '52', '2225', '542345', '123456789987654', '999999999999999'],
  alternates: ['17717', '3324332', '986754321', '8348321482'],
  generate: (r) => {
    const pool = Array.from({ length: 2 + r(8) }, () => String(1 + r(9)))
    return Array.from({ length: 1 + r(15) }, () => pool[r(pool.length)]).join('')
  },
  features: (s) => [s.length, new Set(s).size, [...s].filter((d, i) => d === s[i-1]).length],
  solve: (s) => {
    const order = [...new Set(s)]
    return [...s].map((d) => order.indexOf(d) + 1).join('')
  },
  rule: '从左往右按首次出现的先后给每种数字依次编号为 1、2、3……，将每个数字换成它的编号。',
  checks: [
    ['52', '12'],
    ['8585', '1212'],
    ['6632663', '1123112'],
    ['987654321', '123456789'],
    ['5135182358', '1231245314'],
  ],
})
