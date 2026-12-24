import { definePuzzle, z } from '../../../../packages/engine/blackbox/puzzles.ts'

// 难度 4，12 次查询可从单对 10 推到多对同时移动，再验证阻塞。
// 1101010 与 1011100 都需要交换 9 次，轮数却分别为 4 和 5。
export default definePuzzle<string>({
  title: '黑白序列',
  tags: ['public', 'process'],
  kind: 'json',
  level: 4,
  group: 'featured',
  limit: 12,
  description: '输入一个长度为 1～20 的字符串，只包含 0 和 1。输出一个非负整数。',
  schema: z.string().regex(/^[01]{1,20}$/),
  initial: '1100',
  samples: ['0011', '110', '1010'],
  tests: ['01100', '1101010', '1011100', '0010101011'],
  extra: [
    '0',
    '1',
    '10',
    '01',
    '00',
    '11',
    '1100',
    '100',
    '0101',
    '101010',
    '111000',
    '0111110',
    '0'.repeat(20),
    '1'.repeat(20),
    '01'.repeat(10),
    '10'.repeat(10),
    '1'.repeat(10) + '0'.repeat(10),
    '0'.repeat(10) + '1'.repeat(10),
  ],
  alternates: ['11001', '1010100', '1100010', '0101010101', '1111000', '1100110'],
  generate: (r) => Array.from({ length: r(20) + 1 }, () => r(2)).join(''),
  features: (s, output) => [
    s.length,
    s.split('1').length - 1,
    s.split('10').length - 1,
    Number(output),
  ],
  solve: (s) => {
    let rounds = 0
    while (s.includes('10')) {
      s = s.replaceAll('10', '01')
      rounds++
    }
    return rounds
  },
  rule: '每轮同时把所有相邻的 10 换成 01，直到没有 10 为止，输出所用轮数。',
  checks: [
    ['0011', 0],
    ['1100', 3],
    ['101010', 3],
    ['111000', 5],
    ['1101010', 4],
    ['1011100', 5],
    ['1'.repeat(10) + '0'.repeat(10), 19],
  ],
})
