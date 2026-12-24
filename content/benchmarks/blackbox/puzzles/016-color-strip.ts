import { definePuzzle, z } from '../../../../packages/engine/blackbox/puzzles.ts'

// 难度 5，15 次查询可逐步排除字符数、连续段数和简单的回文配对。
// ABCBA 和 ABACB 的字母频数和连续段数相同，后者需要多涂一次。
export default definePuzzle<string>({
  title: '彩色纸带',
  tags: ['public', 'optimization'],
  kind: 'json',
  level: 5,
  limit: 15,
  description: '输入一个长度为 1～12 的字符串，只包含 A、B、C、D。输出一个正整数。',
  schema: z.string().regex(/^[ABCD]{1,12}$/),
  initial: 'ABA',
  samples: ['AABBA', 'ABAB', 'ABCBA'],
  tests: ['ABACA', 'ABACB', 'ABACABA', 'ABCABC'],
  extra: [
    'A',
    'D',
    'AA',
    'AB',
    'ABA',
    'AABB',
    'ABBA',
    'ABC',
    'ABCA',
    'ABCD',
    'ABCAB',
    'ABCACB',
    'ABACADA',
    'ABCDCBA',
    'AABBCCBBAA',
    'ABCDBACD',
    'AAAAAAAAAAAA',
    'ABABABABABAB',
    'ABCDABCDABCD',
    'ABCDDCBAABCD',
  ],
  alternates: ['DBDAD', 'DBDAC', 'BCBDB', 'CADCD', 'BCBABCB', 'ACDACD', 'BDCDBDC'],
  generate: (r) => {
    const colors = 2 + r(3)
    return Array.from({ length: 1 + r(12) }, () => 'ABCD'[r(colors)]).join('')
  },
  features: (s, output) => [
    s.length,
    new Set(s).size,
    [...s].filter((c, i) => c !== s[i - 1]).length,
    Number(output),
  ],
  solve: (s) => {
    // dp[i][j] 是闭区间 [i,j] 的最少次数，下三角代表空区间。
    const dp = Array.from(s, () => Array<number>(s.length).fill(0))
    for (let i = s.length - 1; i >= 0; i--) {
      dp[i][i] = 1
      for (let j = i + 1; j < s.length; j++) {
        let best = 1 + dp[i + 1][j]
        for (let k = i + 1; k <= j; k++) {
          // 把涂 k 的那一笔延伸到 i，再覆盖中间的格子。
          if (s[i] === s[k]) best = Math.min(best, dp[i + 1][k - 1] + dp[k][j])
        }
        dp[i][j] = best
      }
    }
    return dp[0][s.length - 1]
  },
  rule: '从空白纸带开始，每次把任意一段连续格子涂成同一种颜色，可以覆盖旧颜色。输出得到目标图案的最少涂色次数。',
  checks: [
    ['AABBA', 2],
    ['ABAB', 3],
    ['ABCBA', 3],
    ['ABACB', 4],
    ['ABACABA', 4],
    ['ABCABC', 5],
    ['ABCDCBA', 4],
    ['ABABABABABAB', 7],
  ],
})
