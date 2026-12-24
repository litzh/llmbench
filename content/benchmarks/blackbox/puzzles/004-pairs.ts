import { definePuzzle, z } from '../../../../packages/engine/blackbox/puzzles.ts'

// 比较 AABB、ABBA 和 ABAB，排除“包含其他字母就计分”。再重命名验证只看相对位置。
// 难度 3，12 次查询足够枚举两对的关系，再用三对以上的输入检验能否相加。
export default definePuzzle<string>({
  title: '成双的字母',
  tags: ['public', 'structure'],
  kind: 'json',
  level: 3,
  limit: 12,
  description:
    '输入一个由大写字母 A～H 组成的非空字符串。每个出现的字母都恰好出现两次。输出一个非负整数。',
  schema: z
    .string()
    .regex(/^[A-H]{2,16}$/)
    .refine((s) => [...new Set(s)].every((c) => s.split(c).length === 3))
    .describe('每个出现的字母恰好出现两次'),
  initial: 'ABACBC',
  samples: ['ABCCBA', 'ABBCAC', 'CADBACDB'],
  tests: ['ABCABC', 'ABCDDCBA', 'ABCDBADC', 'ABDCAEBCED'],
  extra: [
    'AA',
    'HH',
    'AABB',
    'ABBA',
    'ABAB',
    'ABACBC',
    'ABCACB',
    'HAFHAF',
    'AABBCCDDEEFFGGHH',
    'ABCDEFGHHGFEDCBA',
    'ABCDEFGHABCDEFGH',
  ],
  alternates: ['HGFHGF', 'ABBACDDC', 'EFGHFEHG', 'ABCADBECDE'],
  generate: (r) => {
    const letters = [...'ABCDEFGH']
    const pair = Array.from({ length: 1 + r(8) }, () => letters.splice(r(letters.length), 1)[0])
    const bag = [...pair, ...pair]
    return Array.from({ length: bag.length }, () => bag.splice(r(bag.length), 1)[0]).join('')
  },
  features: (s, output) => [s.length, Number(output), output === 0 ? 8 : 0],
  solve: (s) => {
    const open: string[] = []
    let total = 0
    for (const c of s) {
      const i = open.indexOf(c)
      if (i < 0) open.push(c)
      else {
        // 此时排在 c 后面且尚未闭合的每个字母恰好与 c 交叉一次。
        total += open.length - i - 1
        open.splice(i, 1)
      }
    }
    return total
  },
  rule: '把相同的字母用弧线连起来，统计相交的弧线对数。两个字母的四次出现交替排列时计 1 次。',
  checks: [
    ['ABBA', 0],
    ['ABAB', 1],
    ['ABCABC', 3],
    ['CADBACDB', 5],
    ['ABDCAEBCED', 7],
    ['ABCDEFGHABCDEFGH', 28],
  ],
})
