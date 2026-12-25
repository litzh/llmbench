import { z } from 'zod'
import { canonical, ensure } from '@llmbench/common'
import type { Bank } from '../types.ts'

export { z }
export type Tiles = { a: string[]; b: string[] }
export type Value = z.infer<typeof jsonValue>
export type Example = { input: Value; output: Value }
const poolSize = 128
const hiddenSize = 64
export const hint =
  '这个黑盒遵循一个非常简洁、统一的规律。如果你不确定自己发现的规律是否正确，那么它大概率是错误的。'
type Random = (max: number) => number
export interface PuzzleAuthor {
  model: string
  date?: string
  tool?: string
  effort?: string
  selfTest?: {
    solved: boolean
    queries: number
    passed?: number
  }
}

function normalizeModel(name: string) {
  const s = name.trim().toLowerCase()
  const slash = s.lastIndexOf('/')
  return (slash >= 0 ? s.slice(slash + 1) : s).replace(/[\s_]+/g, '-')
}

export function isSameAuthor(authorModel: string | undefined, targetModel: string | undefined) {
  if (!authorModel?.trim() || !targetModel?.trim()) return false
  return normalizeModel(authorModel) === normalizeModel(targetModel)
}

interface Definition<T extends Value> {
  title: string
  group?: 'tool' | 'featured'
  tags?: string[]
  author?: PuzzleAuthor
  kind: keyof typeof editors
  level: number
  limit: number
  description: string
  schema: z.ZodType<T>
  initial: T
  samples: T[]
  tests: T[]
  extra?: T[]
  alternates?: T[]
  checks?: [T, Value][]
  features: (x: T, output: Value) => number[]
  generate: (rand: Random) => T
  solve: (x: T) => Value
  rule: string
}
export function definePuzzle<T extends Value>(def: Definition<T>) {
  return (id: string) => define(id, def)
}

const tagPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
export const puzzleTagLabels: Record<string, string> = {
  public: '公开',
  'auto-generate': '自动生成',
  variant: '规则变体',
  process: '过程模拟',
  structure: '结构规律',
  optimization: '极值策略',
  algebra: '代数运算',
}
export function tagLabel(tag: string) {
  return puzzleTagLabels[tag] ?? tag
}

function validateAuthor(author: PuzzleAuthor | undefined): PuzzleAuthor | undefined {
  if (!author) return undefined
  ensure(typeof author.model === 'string' && author.model.trim().length > 0 && author.model.trim().length <= 120, 'author.model 不能为空')
  if (author.date !== undefined)
    ensure(/^\d{4}-\d{2}-\d{2}$/.test(author.date), 'author.date 须为 YYYY-MM-DD')
  if (author.tool !== undefined)
    ensure(typeof author.tool === 'string' && author.tool.trim().length <= 80, 'author.tool 格式无效')
  if (author.effort !== undefined)
    ensure(typeof author.effort === 'string' && author.effort.trim().length <= 40, 'author.effort 格式无效')
  if (author.selfTest !== undefined) {
    const st = author.selfTest
    ensure(
      typeof st.solved === 'boolean' &&
        Number.isInteger(st.queries) &&
        st.queries >= 0 &&
        st.queries <= 200 &&
        (st.passed === undefined || (Number.isInteger(st.passed) && st.passed >= 0 && st.passed <= 64)),
      'author.selfTest 格式无效',
    )
  }
  return {
    model: author.model.trim(),
    ...(author.date ? { date: author.date } : {}),
    ...(author.tool?.trim() ? { tool: author.tool.trim() } : {}),
    ...(author.effort?.trim() ? { effort: author.effort.trim() } : {}),
    ...(author.selfTest
      ? {
          selfTest: {
            solved: author.selfTest.solved,
            queries: author.selfTest.queries,
            ...(author.selfTest.passed !== undefined ? { passed: author.selfTest.passed } : {}),
          },
        }
      : {}),
  }
}

function define<T extends Value>(id: string, def: Definition<T>) {
  const {
    schema,
    solve,
    samples,
    tests,
    extra = [],
    alternates = [],
    checks = [],
    features,
    generate,
    tags = [],
    author: rawAuthor,
    ...meta
  } = def
  const author = validateAuthor(rawAuthor)
  const { title, kind, level, limit, description, rule } = meta
  ensure(
    [title, description, rule].every((s) => typeof s === 'string' && s.trim()),
    '请填写标题、题面和规律',
  )
  ensure(
    Array.isArray(tags) &&
      tags.every((t) => typeof t === 'string' && t.length <= 40 && tagPattern.test(t)) &&
      new Set(tags).size === tags.length,
    'tags 须为不重复的小写短横线标识',
  )
  ensure(Object.hasOwn(editors, kind), '未知的编辑器类型')
  ensure(Number.isInteger(level) && level >= 1 && level <= 5, '难度必须是 1～5 的整数')
  ensure(
    Number.isInteger(limit) && limit >= 1 && limit <= poolSize - 4 - hiddenSize,
    '查询额度必须是 1～60 的整数',
  )
  ensure(samples.length > 0 && tests.length === 4, '至少需要 1 个样例和恰好 4 个试题')
  ensure(
    extra.length <= hiddenSize && alternates.length <= poolSize - tests.length - hiddenSize,
    '最多可指定 64 个复测输入和 60 个备用输入',
  )
  const [inputFormat, outputFormat] = editors[kind]
  const validate = (value: unknown) => {
    const parsed = schema.safeParse(value)
    ensure(parsed.success && inputFormat.safeParse(parsed.data).success, description)
    ensure(canonical(parsed.data) === canonical(value), description)
    return parsed.data
  }
  const evaluate = (input: unknown): Example => {
    const x = validate(input)
    const original = canonical(x)
    const output = solve(x)
    ensure(canonical(x) === original, 'solve 不可改变输入')
    ensure(outputFormat.safeParse(output).success, 'solve 输出不符合 ' + kind + ' 的作答格式')
    return { input: x, output }
  }
  evaluate(meta.initial)
  for (const [x, expected] of checks)
    ensure(
      canonical(evaluate(x).output) === canonical(expected),
      '自测未通过，输入为 ' + canonical(x),
    )
  // Keep the original sequence intact. Generate reserves only after the original 64 cases.
  let seed = Number(id) + 12345
  const rand: Random = (max) => {
    ensure(Number.isSafeInteger(max) && max > 0, '随机数上界必须是正整数')
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return Math.floor((seed * max) / 2 ** 32)
  }
  const seen = new Set<string>()
  function add(input: T) {
    const key = canonical(input)
    ensure(!seen.has(key), '样例或候选输入重复 ' + key)
    seen.add(key)
    return evaluate(input)
  }
  // Reserve every hand-picked input up front, including alternates in small domains.
  const examples = samples.map(add)
  const paper = tests.map(add)
  const hidden = extra.map(add)
  const reserve = alternates.map(add)
  function fill(rows: Example[], size: number) {
    for (let i = rows.length; rows.length < size; i++) {
      ensure(i < 4096, '候选用例不足')
      const input = generate(rand)
      if (!seen.has(canonical(input))) rows.push(add(input))
    }
  }
  fill(hidden, hiddenSize)
  fill(reserve, poolSize - tests.length - hiddenSize)
  const vector = (item: Example) => features(item.input as T, item.output)
  const dimensions = vector(paper[0]).length
  for (const row of [...paper, ...hidden, ...reserve]) {
    const v = vector(row)
    ensure(
      dimensions > 0 && v.length === dimensions && v.every(Number.isFinite),
      'features 必须返回等长的非空有限数值数组',
    )
  }
  const parameters = z.toJSONSchema(schema, { target: 'draft-7' })
  delete parameters.$schema
  // Generate the whole tool schema so recursive JSON references resolve from its root.
  const queryParameters = z.toJSONSchema(z.strictObject({ input: schema }), { target: 'draft-7' })
  delete queryParameters.$schema
  return {
    id,
    ...meta,
    tags: [...tags],
    ...(author ? { author } : {}),
    parameters,
    queryParameters,
    evaluate,
    randomInput: (): Value => validate(generate((max) => Math.floor(Math.random() * max))),
    examples,
    tests: paper,
    hidden,
    reserve,
    features: vector,
  }
}
export const list = (n: number) => z.array(z.int().min(1).max(9)).min(1).max(n)
export const numbers = (n: number, rand: Random) =>
  Array.from({ length: rand(n) + 1 }, () => rand(9) + 1)
export const board = (n: number) =>
  z.array(z.string().regex(new RegExp('^[.#]{' + n + '}$'))).length(n)
export const draw = (n: number, rand: Random) =>
  Array.from({ length: n }, () => Array.from({ length: n }, () => (rand(2) ? '#' : '.')).join(''))
export const tiles = (a: string[], b: string[]) => ({ a, b })
export const ink = (rows: string[]) => rows.join('').split('#').length - 1

const integer = z.int().nonnegative()
const digitString = z
  .string()
  .regex(/^[1-9]+$/)
  .max(150)
const sequence = z
  .array(integer)
  .min(1)
  .refine((xs) => xs.join(',').length <= 150)
const jsonValue = z.json().refine((v) => JSON.stringify(v).length <= 2048)
export const editors = {
  json: [jsonValue, jsonValue],
  number: [integer, integer],
  digits: [digitString, digitString],
  list: [sequence, sequence],
  grid: [board(5), integer],
  tiles: [z.strictObject({ a: board(2), b: board(2) }), board(4)],
} as const
export type EditorKind = keyof typeof editors
export const editorInput = <K extends EditorKind>(kind: K) => editors[kind][0]

// Forge uses the same replacement metric during calibration and after admission.
export function forgeFeatures(input: Value, output: Value) {
  const dimensions = (value: Value) => {
    const text = JSON.stringify(value)
    const numbers = (text.match(/-?\d+/g) ?? []).map(Number)
    return [text.length, numbers.length, numbers.reduce((sum, n) => sum + n, 0)]
  }
  return [...dimensions(input), ...dimensions(output)]
}

export type Puzzle = ReturnType<typeof define>

export function puzzleTags(puzzles: { tags?: readonly string[] }[]) {
  const counts = new Map<string, number>()
  for (const p of puzzles) {
    for (const tag of p.tags ?? []) counts.set(tag, (counts.get(tag) ?? 0) + 1)
  }
  const order = Object.keys(puzzleTagLabels)
  return [...counts.entries()]
    .sort(([a], [b]) => {
      const ia = order.indexOf(a),
        ib = order.indexOf(b)
      if (ia !== -1 || ib !== -1) return (ia === -1 ? order.length : ia) - (ib === -1 ? order.length : ib)
      return 0
    })
    .map(([id, count]) => ({ id, label: tagLabel(id), count }))
}

export function puzzleScopes(puzzles: Puzzle[]) {
  const featured = puzzles.filter((p) => p.group === 'featured')
  const tags = puzzleTags(puzzles).map(({ id, label }) => {
    const group = puzzles.filter((p) => p.tags.includes(id))
    return { id: 'tag:' + id, title: label + ' · ' + group.length + ' 题', puzzles: group }
  })
  return [
    { id: 'all', title: '全部例题 · ' + puzzles.length + ' 题', puzzles },
    ...(featured.length
      ? [{ id: 'featured', title: '精选题组 · ' + featured.length + ' 题', puzzles: featured }]
      : []),
    ...tags,
    ...puzzles.map((p) => ({
      id: p.id,
      title: p.id + ' · ' + p.title + (p.group === 'tool' ? '（工具测试）' : ''),
      puzzles: [p],
    })),
  ]
}

export function registerPuzzles(modules: Record<string, unknown>) {
  const byId = new Map<string, Puzzle & { file: string }>()
  for (const [path, factory] of Object.entries(modules)) {
    const name = path.split('/').at(-1)!
    try {
      const match = /^(\d{3,})-[a-z][a-z0-9]*(?:-[a-z0-9]+)*\.ts$/.exec(name)
      const number = Number(match?.[1])
      ensure(Number.isSafeInteger(number) && number > 0, '文件名应为 007-name.ts 格式')
      const id = String(number).padStart(2, '0')
      ensure(!byId.has(id), '题号重复 ' + id)
      ensure(typeof factory === 'function', '请使用 export default definePuzzle(...)')
      const puzzle: Puzzle = factory(id)
      ensure(puzzle.id === id && typeof puzzle.evaluate === 'function', '无效的题目定义')
      byId.set(id, { ...puzzle, file: name })
    } catch (e) {
      throw new Error(name + ' · ' + (e as Error).message, { cause: e })
    }
  }
  ensure(byId.size > 0, '黑盒题库为空')
  return [...byId.values()].sort((a, b) => Number(a.id) - Number(b.id))
}
export function question(p: Puzzle) {
  return [
    p.description,
    ...p.examples.map(
      ({ input, output }) => 'F(' + JSON.stringify(input) + ') = ' + JSON.stringify(output),
    ),
  ].join('\n')
}
export function blackboxBank(puzzles: Puzzle[]): Bank {
  return {
    questions: puzzles.map((p) => ({
      id: p.id,
      title: p.title,
      type: p.kind,
      prompt: question(p),
      difficulty: String(p.level),
      ...(p.tags.length ? { tags: [...p.tags] } : {}),
      ...(p.author ? { author: p.author } : {}),
    })),
    keys: Object.fromEntries(
      puzzles.map((p) => [
        p.id,
        { answer: p.rule, limit: p.limit, tests: p.tests, hidden: p.hidden, reserve: p.reserve },
      ]),
    ),
  }
}
