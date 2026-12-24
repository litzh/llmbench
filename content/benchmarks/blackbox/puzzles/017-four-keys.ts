import { definePuzzle, z } from '../../../../packages/engine/blackbox/puzzles.ts'

// 预期发现过程：先查 A、AA、AAA 发现递增追加；再查 AAAB 与 AAAC 区分循环右移和整体反转；
// 再查 AD、ADA、AAABD 发现 D 追加首尾之和且不推进计数器，最后测空数组下的 B、C、D。
// 合理错误规律：只测 AAAD 会得到 [1,2,3,4]，误以为 D 与 A 相同或只是追加长度加一；
// 查询 AAADA（得 [1,2,3,4,4]）或 AAABD（得 [3,1,2,5]）即可直接区分。
// 难度 4，12 次查询足以逐个隔离四条指令并验证组合与边界。
export default definePuzzle<string>({
  title: '四个按键',
  tags: ['auto-generate', 'process'],
  kind: 'json',
  level: 4,
  limit: 12,
  description: '输入一个长度为 1～12 的字符串，只包含字母 A、B、C、D。输出一个整数数组。',
  schema: z.string().regex(/^[ABCD]{1,12}$/),
  initial: 'AABDC',
  samples: ['AAA', 'AAAB', 'AAABDC'],
  tests: ['ADA', 'AAAC', 'AAABD', 'AABDAD'],
  extra: [
    'A',
    'B',
    'C',
    'D',
    'BCD',
    'AD',
    'AA',
    'AB',
    'AC',
    'AAB',
    'AAC',
    'AAD',
    'AAAD',
    'AAADA',
    'ADDD',
    'ADBA',
    'ABCDCBA',
    'AADBD',
    'AAAABBBBCCCC',
    'ADADADADADAD',
  ],
  alternates: [
    'ADD',
    'AAACB',
    'AAABBD',
    'AABACD',
    'AACAD',
    'AABCDA',
    'AAADBC',
    'AADACD',
  ],
  generate: (r) => {
    const len = 1 + r(12)
    return Array.from({ length: len }, (_, i) =>
      i === 0 && r(4) < 3 ? 'A' : 'ABCD'[r(4)],
    ).join('')
  },
  features: (s, output) => {
    const arr = output as number[]
    return [
      s.length,
      s.split('A').length - 1,
      s.split('D').length - 1,
      arr.length,
      arr.at(-1) ?? 0,
    ]
  },
  solve: (s) => {
    const arr: number[] = []
    let k = 1
    for (const ch of s) {
      if (ch === 'A') arr.push(k++)
      else if (ch === 'B') {
        if (arr.length > 1) arr.unshift(arr.pop()!)
      } else if (ch === 'C') arr.reverse()
      else if (ch === 'D') {
        if (arr.length > 0) arr.push(arr[0] + arr[arr.length - 1])
      }
    }
    return arr
  },
  rule: '维护一个初始为空的数组和从 1 开始的计数器 k。依次执行字母：A 追加 k 并令 k 加 1；B 把末尾元素移到开头；C 反转整个数组；D 在非空时把当前首尾元素之和追加到末尾且不改变 k。',
  checks: [
    ['B', []],
    ['AAA', [1, 2, 3]],
    ['AAAB', [3, 1, 2]],
    ['AAAC', [3, 2, 1]],
    ['ADA', [1, 2, 2]],
    ['AAABD', [3, 1, 2, 5]],
    ['AAABDC', [5, 2, 1, 3]],
    ['AABDAD', [2, 1, 3, 3, 5]],
  ],
})
