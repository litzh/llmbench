import { definePuzzle, list } from '../../../../packages/engine/blackbox/puzzles.ts'

// 难度 5。递增和递减数组同为三角数，把最小项移到中间后，两侧能同时处理。
// [1,3,2,4] 得 9，按局部低谷同时删会得 6。[2,1,3] 得 5，若拼合两边则得 6。
// 12 次可分清极值方向、同时删除、是否保留间隙和多轮次序。
const digits = (s: string) => Array.from(s, Number)
const tests = ['322421', '931276', '31214161718', '2542363154'].map(digits)
export default definePuzzle<number[]>({
  title: '一列数',
  tags: ['auto-generate', 'structure'],
  author: { model: 'gpt-6.3-astra', effort: 'high', date: '2026-12-31' },
  level: 5,
  limit: 12,
  kind: 'json',
  description: '输入一个长度为 1～12 的整数数组，每项为 1～9，允许重复。输出一个正整数。',
  schema: list(12),
  initial: [4, 1, 2, 6, 1, 6],
  samples: ['444', '1234', '2134', '31313'].map(digits),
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
    '1324',
    '3412',
    '3142',
    '31524',
    '32523452',
    '9311',
    '941322112',
    '2112',
    '443211',
    '13254',
    '853319411622',
    '111111111111',
    '999999999999',
    '123456789',
    '987654321',
    '1122331122',
    '24213',
    '3114233',
    '12341738315',
    '41143213',
    '4192391642',
  ].map(digits),
  alternates: [
    ...tests.map((a) => a.toReversed()),
    ...['523532', '673152', '41216181315', '3215345272'].map(digits),
  ],
  generate: (r) => {
    const n = 3 + r(10),
      k = 2 + r(8)
    return Array.from({ length: n }, () => 1 + r(k))
  },
  features: (a, o) => [
    a.length,
    new Set(a).size,
    a.filter((x) => x === Math.min(...a)).length,
    Number(o) / 3,
  ],
  solve: (a) => {
    // 每个非空段先为全段支付一轮，再由全部最低点分成若干独立子段。
    function total(row: number[]): number {
      if (!row.length) return 0
      const low = Math.min(...row)
      let sum = row.length,
        start = 0
      for (let i = 0; i <= row.length; i++) {
        if (i === row.length || row[i] === low) {
          sum += total(row.slice(start, i))
          start = i + 1
        }
      }
      return sum
    }
    return total(a)
  },
  rule: '每轮从每个仍连续的非空段中同时删去该段的所有最小值，空位永久隔开两侧，输出每个位置被删除时的轮号之和，首轮编号为 1。',
  checks: [
    [[4, 4, 4], 3],
    [[1, 2, 3, 4], 10],
    [[2, 1, 3], 5],
    [[1, 3, 2, 4], 9],
    [[2, 1, 1, 2], 6],
    [[3, 1, 3, 1, 3], 8],
    [[3, 2, 2, 4, 2, 1], 13],
    [[1, 2, 3, 4, 5, 6, 7, 8, 9], 45],
  ],
})
