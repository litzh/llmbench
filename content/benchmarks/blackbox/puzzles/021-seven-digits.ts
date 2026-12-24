import { definePuzzle, z } from '../../../../packages/engine/blackbox/puzzles.ts'

// 预期发现过程：先测 [1,2] 和 [2,1] 发现非交换性，测 [0,4] 得 [0,1] 发现模 7 回绕，
// 测 [1,2,2] 得 [1,3,1] 发现连续两次以同一点对称会弹回原位，从而锁定 (2y - x) mod 7 的左折叠轨迹。
// 合理错误规律：误以为只依赖相邻输入对 (2*a[i] - a[i-1]) mod 7 而非上一步输出 out[i-1]；
// 查询 [1,2,2]（得 [1,3,1] 而非 [1,3,2]）即可一击区分。
// 难度 4，10 次查询足以测出幂等、非交换、模 7 回绕与状态折叠。
export default definePuzzle<number[]>({
  title: '七个数字',
  tags: ['auto-generate', 'algebra'],
  kind: 'list',
  level: 4,
  limit: 10,
  description: '输入 1～10 个整数，每个数在 0～6 之间。输出等长的整数数组。',
  schema: z.array(z.int().min(0).max(6)).min(1).max(10),
  initial: [1, 2, 2],
  samples: [
    [3, 3, 3],
    [1, 2],
    [1, 4, 2, 5],
  ],
  tests: [
    [2, 1],
    [1, 2, 2],
    [0, 4, 1, 6],
    [2, 5, 0, 3, 6],
  ],
  extra: [
    [0],
    [6],
    [0, 0],
    [0, 4],
    [4, 0],
    [0, 1, 2, 3, 4, 5, 6],
    [6, 5, 4, 3, 2, 1, 0],
    [1, 5, 1, 5, 1, 5],
    [3, 0, 3, 6, 3, 0],
    [0, 6, 1, 5, 2, 4, 3, 0, 6, 1],
  ],
  alternates: [
    [5, 4],
    [2, 4, 4],
    [6, 3, 0, 5],
    [1, 6, 2, 5, 3],
    [4, 1, 5, 2, 6, 0],
  ],
  generate: (r) => Array.from({ length: 1 + r(10) }, () => r(7)),
  features: (x, output) => {
    const out = output as number[]
    return [
      x.length,
      new Set(x).size,
      x.reduce((a, b) => a + b, 0),
      out.reduce((a, b) => a + b, 0),
    ]
  },
  solve: (x) => {
    const out = [x[0]]
    for (let i = 1; i < x.length; i++) {
      out.push((((2 * x[i] - out[i - 1]) % 7) + 7) % 7)
    }
    return out
  },
  rule: '在 0～6 围成的七点圆环（模 7）上，从首项出发，每一步将当前位置关于下一个输入数字做中心对称跳转，即 out[i] = (2 * a[i] - out[i-1]) mod 7，按步输出落点。',
  checks: [
    [
      [3, 3, 3],
      [3, 3, 3],
    ],
    [
      [1, 2],
      [1, 3],
    ],
    [
      [2, 1],
      [2, 0],
    ],
    [
      [1, 2, 2],
      [1, 3, 1],
    ],
    [
      [0, 4],
      [0, 1],
    ],
    [
      [1, 4, 2, 5],
      [1, 0, 4, 6],
    ],
    [
      [2, 5, 0, 3, 6],
      [2, 1, 6, 0, 5],
    ],
  ],
})
