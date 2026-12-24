import { z } from 'zod'
import { canonical, ensure } from '../types.ts'
import {
  editors,
  puzzleTagLabels,
  type EditorKind,
  type Example,
  type Puzzle,
  type PuzzleAuthor,
  type Value,
} from './puzzles.ts'

const slugPattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/
const tagPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

const editorKindSchema = z.enum(['json', 'number', 'digits', 'list', 'grid', 'tiles'])

export const forgePuzzleSchema = z.strictObject({
  slug: z.string().min(2).max(40).regex(slugPattern, 'slug 须为小写字母、数字和短横线'),
  title: z.string().trim().min(1).max(40),
  kind: editorKindSchema,
  level: z.int().min(1).max(5),
  limit: z.int().min(1).max(60),
  tags: z
    .array(z.string().max(40).regex(tagPattern))
    .max(6)
    .optional(),
  description: z.string().trim().min(5).max(600),
  rule: z.string().trim().min(5).max(400),
  initial: z.json(),
  samples: z.array(z.json()).min(1).max(12),
  tests: z.array(z.json()).length(4),
  checks: z.array(z.tuple([z.json(), z.json()])).max(32).optional(),
  validate: z.string().trim().min(10).max(8192),
  generate: z.string().trim().min(10).max(8192),
  solve: z.string().trim().min(10).max(8192),
})

export type ForgePuzzleInput = z.infer<typeof forgePuzzleSchema>

export const forgeBatchSchema = z.array(forgePuzzleSchema).min(1).max(12)

export interface VerifiedForgePuzzle extends ForgePuzzleInput {
  examples: Example[]
  testExamples: Example[]
  hidden: Example[]
  reserve: Example[]
  metrics: {
    solveLines: number
    ruleLength: number
    uniqueOutputs: number
    totalChecked: number
  }
}

const forbiddenSourcePatterns: [RegExp, string][] = [
  [/\bimport\s*(?:[\w*{]|\()/, '代码中禁止使用 import'],
  [/\bexport\s+/, '代码中禁止使用 export'],
  [/\brequire\s*\(/, '代码中禁止使用 require'],
  [/\beval\s*\(/, '代码中禁止使用 eval'],
  [/\bFunction\s*\(/, '代码中禁止使用 Function 构造器'],
  [/\b(?:process|globalThis|window|document|fetch|XMLHttpRequest|WebSocket)\b/, '代码中禁止访问宿主或网络对象'],
  [/\bMath\.random\b/, '禁止使用 Math.random，请只使用框架传入的 rand(max)'],
  [/\bDate\b/, '禁止使用 Date（必须保持纯函数确定性）'],
]

export function checkSourceSafety(label: string, source: string) {
  for (const [pattern, message] of forbiddenSourcePatterns) {
    ensure(!pattern.test(source), `${label}：${message}`)
  }
}

export function validateEditorExamples(
  kind: EditorKind,
  examples: Example[],
  label: string,
) {
  const [inputSchema, outputSchema] = editors[kind]
  for (const item of examples) {
    const parsedIn = inputSchema.safeParse(item.input)
    ensure(
      parsedIn.success && canonical(parsedIn.data) === canonical(item.input),
      `${label} 的输入不符合 ${kind} 编辑器格式：${JSON.stringify(item.input)}`,
    )
    const parsedOut = outputSchema.safeParse(item.output)
    ensure(
      parsedOut.success && canonical(parsedOut.data) === canonical(item.output),
      `${label} 的输出不符合 ${kind} 编辑器格式：${JSON.stringify(item.output)}`,
    )
  }
}

export function checkBehaviorDuplicate(
  slug: string,
  kind: EditorKind,
  probes: Example[],
  existing: Puzzle[],
) {
  if (probes.length < 4) return
  for (const prev of existing) {
    if (prev.kind !== kind) continue
    let compared = 0
    let matched = 0
    for (const pair of probes) {
      try {
        const expected = prev.evaluate(pair.input).output
        compared++
        if (canonical(expected) === canonical(pair.output)) matched++
      } catch {}
    }
    if (compared >= 4 && matched === compared) {
      throw Error(
        `${slug} 的输入输出行为与已有题目 ${prev.id}「${prev.title}」完全重合（${matched}/${compared}），请设计原创规律`,
      )
    }
  }
}

export function normalizeForgeTags(tags?: string[]) {
  const clean = (tags ?? []).filter((t) => t !== 'public' && t !== 'auto-generate')
  return ['auto-generate', ...new Set(clean)]
}

export function countNonEmptyLines(code: string) {
  return code
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean).length
}

export function renderPuzzleTs(
  puzzle: VerifiedForgePuzzle,
  opts: {
    author: PuzzleAuthor
    title?: string
    rule?: string
    level?: number
    limit?: number
    tags?: string[]
  },
) {
  const title = (opts.title ?? puzzle.title).trim()
  const rule = (opts.rule ?? puzzle.rule).trim()
  const level = opts.level ?? puzzle.level
  const limit = opts.limit ?? puzzle.limit
  const tags = normalizeForgeTags(opts.tags ?? puzzle.tags)
  const checks =
    puzzle.checks && puzzle.checks.length
      ? puzzle.checks
      : puzzle.examples.slice(0, 3).map((e) => [e.input, e.output] as [Value, Value])

  const indent = (src: string) => src.trim().replaceAll('\r\n', '\n')

  return [
    '// @ts-nocheck',
    '// 由 BlackBox 工坊审核收录（纯 JS 规则函数已通过 QuickJS 沙箱与盲写复现验证）',
    "import { definePuzzle, editorInput } from '../../../../packages/engine/blackbox/puzzles.ts'",
    '',
    indent(puzzle.validate),
    '',
    indent(puzzle.generate),
    '',
    indent(puzzle.solve),
    '',
    'function featureVector(x, out) {',
    '  const sx = JSON.stringify(x)',
    '  const so = JSON.stringify(out)',
    '  const nums = (s) => (s.match(/-?\\d+/g) ?? []).map(Number)',
    '  const nx = nums(sx)',
    '  const no = nums(so)',
    '  const sum = (xs) => xs.reduce((a, b) => a + b, 0)',
    '  return [sx.length, so.length, nx.length, no.length, sum(nx), sum(no)]',
    '}',
    '',
    'export default definePuzzle({',
    `  title: ${JSON.stringify(title)},`,
    `  tags: ${JSON.stringify(tags)},`,
    `  author: ${JSON.stringify(opts.author)},`,
    `  kind: ${JSON.stringify(puzzle.kind)},`,
    `  level: ${level},`,
    `  limit: ${limit},`,
    `  description: ${JSON.stringify(puzzle.description)},`,
    `  schema: editorInput(${JSON.stringify(puzzle.kind)}).refine((x) => Boolean(validate(x))),`,
    `  initial: ${JSON.stringify(puzzle.initial)},`,
    `  samples: ${JSON.stringify(puzzle.samples)},`,
    `  tests: ${JSON.stringify(puzzle.tests)},`,
    `  extra: ${JSON.stringify(puzzle.hidden.map((e) => e.input))},`,
    `  alternates: ${JSON.stringify(puzzle.reserve.map((e) => e.input))},`,
    `  checks: ${JSON.stringify(checks)},`,
    '  features: featureVector,',
    '  generate,',
    '  solve,',
    `  rule: ${JSON.stringify(rule)},`,
    '})',
    '',
  ].join('\n')
}

export function forgeExampleBatch(): ForgePuzzleInput[] {
  return [
    {
      slug: 'mirror-steps',
      title: '对称步数',
      kind: 'list',
      level: 3,
      limit: 12,
      tags: ['process'],
      description: '输入由 1～9 组成的正整数列表（长度 2～8），输出等长的非负整数列表。',
      rule: '从左到右扫描列表，输出第 i 位等于原列表前 i+1 个元素中，严格大于当前元素的个数与右侧严格小于当前元素的个数之和。',
      initial: [3, 1, 4, 2],
      samples: [
        [1, 2, 3],
        [3, 2, 1],
        [2, 2, 2],
        [3, 1, 4, 2],
      ],
      tests: [
        [4, 2, 5, 1],
        [1, 5, 2, 4, 3],
        [6, 3, 3, 1, 4],
        [2, 7, 1, 8, 2, 5],
      ],
      checks: [
        [
          [1, 2, 3],
          [0, 0, 0],
        ],
        [
          [3, 2, 1],
          [2, 2, 2],
        ],
        [
          [3, 1, 4, 2],
          [2, 1, 1, 2],
        ],
      ],
      validate: `function validate(x) {
  return Array.isArray(x) && x.length >= 2 && x.length <= 8 && x.every((v) => Number.isInteger(v) && v >= 1 && v <= 9)
}`,
      generate: `function generate(rand) {
  const n = rand(7) + 2
  const out = []
  for (let i = 0; i < n; i++) out.push(rand(9) + 1)
  return out
}`,
      solve: `function solve(x) {
  return x.map((v, i) => {
    let left = 0
    let right = 0
    for (let j = 0; j < i; j++) if (x[j] > v) left++
    for (let j = i + 1; j < x.length; j++) if (x[j] < v) right++
    return left + right
  })
}`,
    },
  ]
}

export function forgeAuthorGuide() {
  const tagList = Object.entries(puzzleTagLabels)
    .filter(([k]) => k !== 'public')
    .map(([k, v]) => `- \`${k}\`：${v}`)
    .join('\n')
  return `# BlackBox 工坊出题规范

请设计一批原创、规则简洁且无歧义的黑盒规律发现题，以 JSON 数组提交（通常 10 题，允许 1～12 题）。

## 核心原则

1. **自然语言必须极简清晰（硬性要求）**：\`rule\` 必须在 1～3 句话（≤ 400 字）内讲清全部规则和边界条件。后续会经过**人工初审文字描述**，然后**遮住源码仅凭你的 \`rule\` 盲写复现并与原代码做 100+ 用例对拍**。任何隐藏边界、未说明的优先级或歧义都会导致复现失败。
2. **反经典原题、反数列插值**：避免常见算法原题（如奇怪打印机、常规斐波那契/多项式数列、简单模加减）。推荐方向：小型指令状态机、局部字符重写、2D 格子轨迹、有限域代数折叠、或带反向微调的过程模拟。
3. **标题与题面不剧透**：\`title\` 与 \`description\` 只说明输入输出格式，不暗示规律。
4. **纯 JS 确定性实现**：
   - \`validate(x)\`：返回布尔值，校验输入合法性，不可修改 \`x\`。
   - \`generate(rand)\`：只使用传入的 \`rand(max)\`（返回 \`0..max-1\` 整数），能够稳定生成至少 128 个互异合法输入。
   - \`solve(x)\`：纯函数、确定性、不可修改 \`x\`，无 \`Math.random\` / \`Date\` / 外部依赖。

## 可用编辑器类型（\`kind\`）

- \`json\`：任意 JSON 值输入输出（单次序列化 ≤ 2048 字节），适合字符串、数组、棋盘等通用题目。
- \`number\`：非负整数输入 → 非负整数输出。
- \`digits\`：1～9 数字串输入 → 1～9 数字串输出。
- \`list\`：非负整数列表输入 → 非负整数列表输出。
- \`grid\`：5×5 的 \`.\` / \`#\` 字符画输入 → 非负整数输出。
- \`tiles\`：\`{ a: 2×2, b: 2×2 }\` 输入 → 4×4 输出。

## 可用标签（\`tags\`，收录时自动附带 \`auto-generate\`）

${tagList}
`
}
