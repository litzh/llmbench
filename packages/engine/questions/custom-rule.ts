import { z } from 'zod'
import { canonical, ensure } from '@llmbench/common'
import type { JsSandboxExecutor } from '@llmbench/harness'
import type { Example } from '../blackbox/puzzles.ts'

// Enumerate the finite domain once at build time. Only the table, never author
// code or VM state, travels to the static site and to the runtime grader.
const limit = 8192
const bounds = { min: z.int(), max: z.int() }
const domainSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('integer'), ...bounds }),
  z.strictObject({
    type: z.literal('list'),
    ...bounds,
    minLength: z.int().min(1).max(16),
    maxLength: z.int().min(1).max(16),
  }),
])
const input = z.union([z.int(), z.array(z.int()).min(1).max(16)])
const outputs = {
  integer: z.int(),
  list: z.array(z.int()).min(1).max(24),
  boolean: z.boolean(),
  string: z.string().min(1).max(128),
}
const output = z.union([outputs.integer, outputs.list, outputs.boolean, outputs.string])
const common = {
  description: z.string().trim().min(1).max(2048),
  input: domainSchema,
  output: z.enum(['integer', 'list', 'boolean', 'string']),
  examples: z.array(z.strictObject({ input, output })).min(1).max(32),
  seed: z.int().min(0).max(0xffffffff),
}
export const customRuleSchema = z.discriminatedUnion('type', [
  z.strictObject({
    ...common,
    type: z.literal('custom'),
    solve: z.string().trim().min(1).max(32768),
  }),
  z.strictObject({
    ...common,
    type: z.literal('compiled'),
    table: z.array(output).min(1).max(limit),
  }),
])
type Rule = z.infer<typeof customRuleSchema>
type Compiled = Extract<Rule, { type: 'compiled' }>

function domain(spec: Rule['input']) {
  const count = spec.max - spec.min + 1
  ensure(count > 0 && count <= limit, '请输入有效的整数上下界，输入域最多 8192 项')
  const scalar = z.int().min(spec.min).max(spec.max)
  const values = Array.from({ length: count }, (_, i) => spec.min + i)
  if (spec.type === 'integer') return { schema: scalar, values }
  ensure(spec.minLength <= spec.maxLength, '序列长度上下界无效')
  const { minLength, maxLength } = spec,
    rows: number[][] = []
  function enumerate(prefix: number[]) {
    ensure(rows.length < limit, '输入域最多 8192 项，请缩小取值范围或长度')
    if (prefix.length >= minLength) rows.push(prefix)
    if (prefix.length < maxLength) for (const v of values) enumerate([...prefix, v])
  }
  enumerate([])
  return { schema: z.array(scalar).min(spec.minLength).max(spec.maxLength), values: rows }
}

export async function compileRule(
  rule: Extract<Rule, { type: 'custom' }>,
  sandbox: JsSandboxExecutor,
) {
  const { values } = domain(rule.input)
  const { solve, type: _, ...base } = rule
  async function evaluate(items: typeof values) {
    const result = await sandbox(
      {
        code: `
        Object.defineProperty(globalThis, "Date", { value: undefined });
        Object.defineProperty(Math, "random", { value: undefined });
        const factory = new Function(${JSON.stringify('"use strict";\n' + solve + '\nreturn solve;')});
        return ${JSON.stringify(items)}.map(x => factory()(x));
      `,
        facts: [],
        memory: {},
        allowMemory: false,
        allowMemoryWrite: false,
        allowFacts: false,
        memoryLimits: { maxKeys: 0, maxBytes: 0 },
        timeoutMs: 3000,
        memoryBytes: 32 * 1024 * 1024,
        maxOutputBytes: 512 * 1024,
      },
      new AbortController().signal,
    )
    ensure(result.ok, '黑盒规则执行失败 · ' + (result.error ?? '请检查 solve(input)'))
    ensure(
      Array.isArray(result.value) && result.value.length === values.length,
      '黑盒规则输出超出上限或格式错误',
    )
    return result.value.map((y, i) => {
      const parsed = outputs[rule.output].safeParse(y)
      ensure(parsed.success, '黑盒输出类型不符，输入 ' + canonical(items[i]))
      return parsed.data
    })
  }
  const table = await evaluate(values)
  const repeated = await evaluate(values.toReversed())
  ensure(
    canonical(table) === canonical(repeated.reverse()),
    '黑盒必须是确定性函数，正序与倒序独立运行结果不符',
  )
  return { ...base, type: 'compiled', table } satisfies Compiled
}

function prepare(rule: Compiled) {
  const { schema, values } = domain(rule.input)
  ensure(values.length === rule.table.length, '黑盒映射表长度不符')
  const outputSchema = outputs[rule.output]
  const table = new Map(values.map((x, i) => [canonical(x), outputSchema.parse(rule.table[i])]))
  function evaluate(x: unknown): Example {
    const input = schema.parse(x)
    const output = table.get(canonical(input))
    ensure(output !== undefined, '找不到该输入的输出')
    return { input, output: structuredClone(output) }
  }
  const seen = new Set<string>()
  for (const sample of rule.examples) {
    ensure(
      canonical(evaluate(sample.input)) === canonical(sample),
      '公开样例与规则结果不符 ' + canonical(sample.input),
    )
    const key = canonical(sample.input)
    ensure(!seen.has(key), '公开样例重复 ' + key)
    seen.add(key)
  }
  const pool = values.filter((x) => !seen.has(canonical(x)))
  // Fisher–Yates with a fixed PRNG. The reserve order resolves ties.
  let seed = rule.seed
  for (let i = pool.length - 1; i > 0; i--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    const j = Math.floor((seed / 2 ** 32) * (i + 1))
    ;[pool[i], pool[j]] = [pool[j], pool[i]]
  }
  const parameters = z.toJSONSchema(schema, { target: 'draft-7' })
  delete parameters.$schema
  return { parameters, outputSchema, pool, evaluate }
}
const cache = new WeakMap<Compiled, ReturnType<typeof prepare>>()

export function customPuzzle(
  rule: Rule,
  predictions: number,
  verification: number,
  maxQueries: number,
) {
  ensure(rule.type === 'compiled', '自定义规则必须先经过 QuickJS 校验')
  const runtime = cache.get(rule) ?? prepare(rule)
  cache.set(rule, runtime)
  const { parameters, outputSchema, pool, evaluate } = runtime
  const count = predictions + verification + maxQueries
  ensure(
    pool.length >= count,
    '排除公开样例后需要至少 ' + count + ' 个候选输入，当前只有 ' + pool.length + ' 个',
  )
  const candidates = pool.slice(0, count).map(evaluate)
  return {
    description: rule.description,
    parameters,
    outputSchema,
    evaluate,
    examples: rule.examples,
    initial: rule.examples[0].input,
    kind: rule.output,
    outputLabel: {
      integer: '整数',
      list: '整数数组（1 至 24 项）',
      boolean: '布尔值',
      string: '非空字符串（至多 128 字符）',
    }[rule.output],
    tests: candidates.slice(0, predictions),
    hidden: candidates.slice(predictions, predictions + verification),
    reserve: candidates.slice(predictions + verification),
    features: ({ input }: Example) => [
      Array.isArray(input) ? input.length : 1,
      canonical(input).length,
    ],
  }
}
