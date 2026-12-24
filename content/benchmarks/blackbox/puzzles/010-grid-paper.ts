import { definePuzzle, z } from '../../../../packages/engine/blackbox/puzzles.ts'

// 难度 4，15 次查询可比较方框大小、重画、共边和内部切分。
// RULDRULD 两次回到原点却只围出一块。RRUULLDDRUU 没有走回起点也能再围一块。
const moves = { U: [0, 1], D: [0, -1], L: [-1, 0], R: [1, 0] } as const

export default definePuzzle<string>({
  title: '方格纸',
  tags: ['public', 'structure'],
  kind: 'json',
  level: 4,
  group: 'featured',
  limit: 15,
  description: '输入一个长度为 1～30 的字符串，只包含 U、D、L、R。输出一个非负整数。',
  schema: z.string().regex(/^[UDLR]{1,30}$/),
  initial: 'RULD',
  samples: ['RUL', 'RRUULLDD', 'RULDRRUL'],
  tests: ['RRLL', 'RULDRULD', 'RULDLDRU', 'RRUULLDDRUU'],
  extra: [
    'U',
    'UD',
    'RULD',
    'RULDD',
    'RULDDRUL',
    'RULDURDL',
    'RULDDLRU',
    'RRULLD',
    'RRUULLDDUURRDDLL',
    'RRUULLDDRUUDLDRR',
    'RRRUULLLDDRUUDDRUU',
    'RULDRULDLDRU',
    'RULDRDLULDRULURD',
    'R'.repeat(30),
    'UD'.repeat(15),
    'URDL'.repeat(7) + 'UR',
    'RULD'.repeat(7) + 'RR',
  ],
  alternates: ['UDDU', 'UUDD', 'URDLURDL', 'DLURDLUR', 'URDLDLUR', 'LLUURRDDLUU', 'UURRDDLLURR'],
  generate: (r) => {
    // 交替使用自由路径和带方框的路径，避免随机样本大多没有封闭区域。
    const walk = (n: number) => Array.from({ length: n }, () => 'UDLR'[r(4)]).join('')
    if (r(2)) return walk(1 + r(30))
    const box = 'R'.repeat(r(3) + 1) + 'U'.repeat(r(3) + 1)
    const loop = box + box.replaceAll('R', 'L').replaceAll('U', 'D')
    return walk(r(5)) + loop + walk(r(15))
  },
  features: (s, output) => [s.length, new Set(s).size, 3 * Number(output)],
  solve: (s) => {
    let x = 0,
      y = 0,
      regions = 0
    const vertices = new Set(['0,0'])
    const edges = new Set<string>()
    for (const c of s) {
      const from = x + ',' + y
      const [dx, dy] = moves[c as keyof typeof moves]
      x += dx
      y += dy
      const to = x + ',' + y
      const edge = [from, to].sort().join('|')
      // 连续路径始终连通。只有用新边连到已访问顶点时才会多围出一块。
      if (!edges.has(edge) && vertices.has(to)) regions++
      edges.add(edge)
      vertices.add(to)
    }
    return regions
  },
  rule: '在方格纸上按 U、D、L、R 向上、下、左、右各画一步，重合的线只算一条。输出最后围成的封闭区域数。',
  checks: [
    ['RRLL', 0],
    ['RRUULLDD', 1],
    ['RULDRULD', 1],
    ['RULDURDL', 1],
    ['RULDLDRU', 2],
    ['RULDRRUL', 2],
    ['RRUULLDDRUU', 2],
    ['RRRUULLLDDRUUDDRUU', 3],
  ],
})
