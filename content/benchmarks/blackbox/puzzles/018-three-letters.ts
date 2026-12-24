import { definePuzzle, z } from '../../../../packages/engine/blackbox/puzzles.ts'

// 预期发现过程：先查所有长度为 2 的组合测出有向循环合并表（AB→C、BC→A、CA→B，反向与同色不动）；
// 再查 ABC（得 CC）排除从右向左合并（会得 AA），查 ABCAB（得 CBB）排除单轮同步合并（会得 CCC）。
// 合理错误规律：误以为任意相邻异色对都合并（如 BA 也变 C），或按每轮同步不重叠方式合并；
// 查询 BA（得 BA）和 ABCAB（得 CBB）即可区分。
// 难度 4，12 次查询足以测完长度 2 反应表并验证链式合并顺序。
const reaction: Record<string, string> = { AB: 'C', BC: 'A', CA: 'B' }

export default definePuzzle<string>({
  title: '三字母串',
  tags: ['auto-generate', 'process'],
  kind: 'json',
  level: 4,
  limit: 12,
  description: '输入一个长度为 1～12 的字符串，只包含字母 A、B、C。输出一个非空字符串。',
  schema: z.string().regex(/^[ABC]{1,12}$/),
  initial: 'ABCA',
  samples: ['AB', 'BA', 'BAB', 'ABCA'],
  tests: ['ABC', 'ABCAB', 'CABAC', 'BBABCA'],
  extra: [
    'A',
    'B',
    'C',
    'AA',
    'BB',
    'CC',
    'BC',
    'CB',
    'CA',
    'AC',
    'BCA',
    'CAB',
    'ABA',
    'CBC',
    'CAC',
    'ABBC',
    'BABC',
    'CCBA',
    'ABCABCABCABC',
    'CBACBACBACBA',
  ],
  alternates: ['BCABC', 'CABCA', 'ABCBCA', 'CCABAB', 'AABBC', 'BBCCA', 'CCAAB'],
  generate: (r) => Array.from({ length: 1 + r(12) }, () => 'ABC'[r(3)]).join(''),
  features: (s, output) => [
    s.length,
    String(output).length,
    new Set(s).size,
    [...s].filter((c, i) => i > 0 && c !== s[i - 1]).length,
  ],
  solve: (s) => {
    const a = [...s]
    while (true) {
      let idx = -1
      for (let i = 0; i + 1 < a.length; i++) {
        if (reaction[a[i] + a[i + 1]]) {
          idx = i
          break
        }
      }
      if (idx < 0) break
      a.splice(idx, 2, reaction[a[idx] + a[idx + 1]])
    }
    return a.join('')
  },
  rule: '按循环顺序 A→B→C→A，反复将最左侧一对正向相邻的异色字母（AB→C、BC→A、CA→B）合并为第三种字母，直到没有可合并的相邻对为止。',
  checks: [
    ['AB', 'C'],
    ['BA', 'BA'],
    ['ABC', 'CC'],
    ['BAB', 'A'],
    ['ABCA', 'CB'],
    ['ABCAB', 'CBB'],
    ['CABAC', 'BBAC'],
    ['BBABCA', 'A'],
  ],
})
