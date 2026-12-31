import { definePuzzle, z } from '../../../../packages/engine/blackbox/puzzles.ts'

// 难度 4。用原路折返和围方格发现两种消除，试绕路而未闭合的情形。
// RUL 有 3 步，RULD 为 0，RULDU 为 1，排除只消相反步、取端点距离和数去重边。
// 13 次可检验整圈、局部小圈、重复到达已删除的点与交叠路线。
const move: Record<string, [number, number]> = { U: [0, 1], D: [0, -1], R: [1, 0], L: [-1, 0] }

export default definePuzzle<string>({
  title: '字母与整数',
  tags: ['auto-generate', 'process'],
  author: { model: 'gpt-6.3-astra', effort: 'high', date: '2026-12-31' },
  kind: 'json',
  level: 4,
  limit: 13,
  description: '输入一个由 U、D、L、R 组成的字符串，长度为 1～20。输出一个非负整数。',
  schema: z.string().regex(/^[UDLR]{1,20}$/),
  initial: 'UURRDDLULDR',
  samples: ['RRUU', 'RLU', 'URDL', 'RUULLD'],
  tests: ['RURDLDR', 'RRUULLDDRUUL', 'RRRRUULLDR', 'RURDLURULD'],
  extra: [
    'D',
    'UD',
    'RRLL',
    'RUL',
    'RULD',
    'RULDU',
    'RULDR',
    'RULDRU',
    'RULDRUL',
    'RULDRULD',
    'UUURDDLUUR',
    'URRDLULDDRU',
    'UURDD',
    'URDRUL',
    'RDLLUR',
    'URRRDLLL',
    'LURRDLU',
    'RRULDRUUL',
    'UUUURRRRDDDDLLLLURDL',
    'RRRRRRRRRRRRRRRRRRRR',
    'RL'.repeat(10),
  ],
  alternates: ['LULDRDL', 'LLUURRDDLUUR', 'LLLLUURRDL', 'LULDRULURD', 'ULDRULDLUR'],
  generate: (r) => Array.from({ length: 5 + r(16) }, () => 'UDLR'[r(4)]).join(''),
  features: (s, o) => [
    s.length,
    Number(o),
    new Set(s).size,
    Math.abs([...s].reduce((t, c) => t + move[c][0], 0)) +
      Math.abs([...s].reduce((t, c) => t + move[c][1], 0)),
  ],
  solve: (s) => {
    let x = 0,
      y = 0
    const path = ['0,0']
    for (const c of s) {
      x += move[c][0]
      y += move[c][1]
      const key = x + ',' + y
      const i = path.indexOf(key)
      if (i < 0) path.push(key)
      else path.length = i + 1
    }
    return path.length - 1
  },
  rule: '从原点按 U、D、L、R 上下左右各走一格，一到当前保留路径上已有的点就立即擦掉刚形成的整段回路，输出最后保留的步数。',
  checks: [
    ['RUL', 3],
    ['RULD', 0],
    ['RULDU', 1],
    ['RUULLD', 6],
    ['RURDLDR', 3],
    ['RRUULLDDRUUL', 4],
    ['URRRDLLL', 0],
    ['UUUURRRRDDDDLLLLURDL', 0],
  ],
})
