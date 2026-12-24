import { definePuzzle, z } from '../../../../packages/engine/blackbox/puzzles.ts'

// 对比 AAA / AAB 可发现最后一步决定整列朝向。相邻两项配对后和相同，提示第一次折叠。
// 难度 4，15 次可比较短串并验证多次翻面。只反转横向顺序而忽略层序会算错 AA。
export default definePuzzle<string>({
  title: '两个按钮',
  tags: ['public', 'process'],
  kind: 'json',
  level: 4,
  group: 'featured',
  limit: 15,
  description: '输入一个长度为 1～7 的字符串，只包含字母 A 和 B。输出一个正整数数组。',
  schema: z.string().regex(/^[AB]{1,7}$/),
  initial: 'AB',
  samples: ['AA', 'BB', 'ABA'],
  tests: ['BAA', 'BBB', 'ABBA', 'AAAB'],
  extra: [
    'A',
    'B',
    'AB',
    'BA',
    'AAA',
    'AAB',
    'AAAAA',
    'BBBBB',
    'ABAAB',
    'BABBA',
    'ABABAB',
    'BABAAB',
    'AAAAAAA',
    'BBBBBBB',
    'ABBABAB',
    'BAABABA',
  ],
  // 17 个短备用输入足以覆盖 15 次查询，保留长串给程序复测。
  alternates: [
    'ABB',
    'BAB',
    'BBA',
    'AAAA',
    'AABA',
    'AABB',
    'ABAA',
    'ABAB',
    'ABBB',
    'BAAA',
    'BAAB',
    'BABA',
    'BABB',
    'BBAA',
    'BBAB',
    'BBBA',
    'BBBB',
  ],
  generate: (r) => Array.from({ length: r(7) + 1 }, () => (r(2) ? 'A' : 'B')).join(''),
  features: (s) => [
    10 * s.length,
    s.split('A').length - 1,
    [...s].filter((c, i) => i > 0 && c !== s[i - 1]).length,
  ],
  solve: (s) => {
    // 每一列从上向下存放纸片。翻到另一边时列的顺序和列内顺序一起颠倒。
    let stacks = Array.from({ length: 2 ** s.length }, (_, i) => [i + 1])
    for (const c of s) {
      const middle = stacks.length / 2
      const left = stacks.slice(0, middle)
      const right = stacks.slice(middle)
      const [moving, fixed] = c === 'A' ? [left, right] : [right, left]
      stacks = moving.reverse().map((stack, i) => [...stack.reverse(), ...fixed[i]])
    }
    return stacks[0]
  },
  rule: '在纸带上从左到右编号 1 到 2 的 n 次方，n 为输入长度。依次对折，A 将左半翻到右半上方，B 将右半翻到左半上方。最后从上到下读出编号。',
  checks: [
    ['A', [1, 2]],
    ['B', [2, 1]],
    ['AA', [3, 2, 1, 4]],
    ['AB', [4, 1, 2, 3]],
    ['ABA', [5, 4, 1, 8, 7, 2, 3, 6]],
    ['AAA', [7, 2, 3, 6, 5, 4, 1, 8]],
    ['AAB', [8, 1, 4, 5, 6, 3, 2, 7]],
  ],
})
