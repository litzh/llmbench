import { definePuzzle, list } from '../../../../packages/engine/blackbox/puzzles.ts'

// 难度 5。旋转整段和对调首尾相邻项都只需少量操作，换成内部对调时性质改变。
// [1,3,2,4] 有长 3 的非降子序列却要 2 步。[2,4,2,1,3] 能保留两个 2 和一个 3。
// 14 次允许依次比较前移、后移、两端同时使用，以及重复项跨越保留段的情形。
const digits = (s: string) => Array.from(s, Number)
const tests = ['2153443', '25341425', '135792468', '3114233'].map(digits)
export default definePuzzle<number[]>({
  title: '数组中的数',
  tags: ['auto-generate', 'optimization'],
  author: { model: 'gpt-6.3-astra', effort: 'high', date: '2026-12-31' },
  level: 5,
  limit: 14,
  kind: 'json',
  description: '输入一个长度为 1～11 的整数数组，每项为 1～9，允许重复。输出一个非负整数。',
  schema: list(11),
  initial: [6, 2, 5, 4, 1, 5],
  samples: ['11234', '4321', '2341', '1324'].map(digits),
  tests,
  extra: [
    '1',
    '9',
    '12',
    '21',
    '11',
    '123',
    '213',
    '132',
    '321',
    '211',
    '121',
    '212',
    '122',
    '3412',
    '3142',
    '31524',
    '32523452',
    '2134',
    '4123',
    '2314',
    '14235',
    '13425',
    '13524',
    '31425',
    '15342',
    '24213',
    '13243',
    '13452',
    '14523',
    '331244123',
    '534122345',
    '18273645',
    '1122331122',
    '13352247',
    '317242354',
    '2135453211',
    '123456789',
    '987654321',
    '99999999999',
    '11223344551',
    '12121212121',
    '12345678911',
    '132546879',
    '1234554321',
  ].map(digits),
  alternates: [
    ...tests.map((a) => a.toReversed().map((x) => 10 - x)),
    ...['4192391642', '3113324', '223141552'].map(digits),
  ],
  generate: (r) => {
    const n = 4 + r(8),
      k = 2 + r(8)
    return Array.from({ length: n }, () => 1 + r(k))
  },
  features: (a, o) => [
    a.length,
    new Set(a).size,
    a.slice(1).filter((x, i) => x < a[i]).length,
    Number(o) * 2,
  ],
  solve: (a) => {
    // 所有没被挪动的项必占据最终排序结果中的一整段。
    const sorted = a.toSorted((x, y) => x - y)
    let keep = 0
    for (let i = 0; i < a.length; i++) {
      let j = i
      for (const v of a) if (v === sorted[j]) j++
      keep = Math.max(keep, j - i)
    }
    return a.length - keep
  },
  rule: '每步将任意一项抽出并放到整个数组的开头或末尾，输出将数组排成非降序所需的最少步数。',
  checks: [
    [[1], 0],
    [[3, 2, 1], 2],
    [[1, 3, 2, 4], 2],
    [[2, 3, 4, 1], 1],
    [[4, 1, 2, 3], 1],
    [[2, 4, 2, 1, 3], 2],
    [[1, 3, 5, 7, 9, 2, 4, 6, 8], 7],
    [[3, 1, 1, 4, 2, 3, 3], 2],
  ],
})
