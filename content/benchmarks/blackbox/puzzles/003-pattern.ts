import {
  definePuzzle,
  z,
  board,
  draw,
  ink,
  tiles,
  type Tiles,
} from '../../../../packages/engine/blackbox/puzzles.ts'

export default definePuzzle<Tiles>({
  title: '图案发生器',
  tags: ['public', 'structure'],
  kind: 'tiles',
  level: 2,
  limit: 10,
  description:
    '输入对象含 a、b 两幅 2×2 图案，输出一幅 4×4 图案。每幅图案用字符串数组表示各行，# 是黑格，. 是白格。',
  schema: z.strictObject({ a: board(2), b: board(2) }),
  initial: tiles(['#.', '.#'], ['.#', '##']),
  samples: [tiles(['#.', '##'], ['##', '.#'])],
  tests: [
    tiles(['.#', '#.'], ['.#', '##']),
    tiles(['##', '..'], ['#.', '.#']),
    tiles(['..', '.#'], ['##', '#.']),
    tiles(['#.', '.#'], ['.#', '#.']),
  ],
  extra: [
    tiles(['..', '..'], ['##', '##']),
    tiles(['##', '##'], ['..', '..']),
    tiles(['##', '##'], ['##', '##']),
  ],
  generate: (r) => tiles(draw(2, r), draw(2, r)),
  features: ({ a, b }) => [ink(a), ink(b), Number(a[0] === a[1]), Number(b[0] === b[1])],
  solve: ({ a, b }) =>
    a.flatMap((row) =>
      b.map((pattern) => Array.from(row, (c) => (c === '#' ? pattern : '..')).join('')),
    ),
  rule: '将 a 的每个黑格换成一整幅 b，每个白格换成同样大小的空白。',
})
