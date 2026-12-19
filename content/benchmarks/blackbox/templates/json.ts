// 通用 JSON 示例。复制到 ../puzzles/012-letters.ts，试玩时输入带双引号的字符串。
// 单独比较 A、I、B 和 O。A 与 I 都是元音，只有 A 使 a 增加，提示改看字形。
// 难度 3，需要切换到字形视角。10 次查询可以比较单个字母并验证重复计数。
import { definePuzzle, z } from '../../../../packages/engine/blackbox/puzzles.ts'

export default definePuzzle<string>({
  title: '字母盒子',
  kind: 'json',
  level: 3,
  limit: 10,
  description: '输入由 1～10 个大写英文字母组成的字符串。输出含两个非负整数 a 和 b 的对象。',
  schema: z.string().regex(/^[A-Z]{1,10}$/),
  initial: 'ROBOT',
  samples: ['A', 'OTO', 'PAPER'],
  tests: ['BOOK', 'BEE', 'ABBA', 'QI'],
  extra: ['B', 'I', 'QQQ', 'OOOOOOOOOO'],
  generate: (r) => Array.from({ length: r(10) + 1 }, () => 'ABDEIOPQRX'[r(10)]).join(''),
  features: (x) => [x.length, new Set(x).size],
  solve: (x) => ({
    a: Array.from(x).filter((c) => 'ADOPQR'.includes(c)).length,
    b: Array.from(x).filter((c) => c === 'B').length,
  }),
  rule: '按常见无衬线大写字形计数。a 是只有一个封闭区域的字母数，b 是有两个的字母数。',
  checks: [
    ['BEE', { a: 0, b: 1 }],
    ['ABBA', { a: 2, b: 2 }],
    ['PAPER', { a: 4, b: 0 }],
  ],
})
