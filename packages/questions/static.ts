import { z } from 'zod'
import { parseVox, reconstruct } from 'rotation/geometry'
import { canonical, ensure, sha } from '@llmbench/common'
import type { HarnessTask, TaskInput, VfsFile } from 'web-harness'
import type { QuestionContext, QuestionType } from './catalog.ts'
import {
  gradingSchema,
  staticSourceSchema,
  type Asset,
  type LoadedAsset,
  type StaticSource,
  type AnswerSpec,
  type FrozenSubmission,
  type QuestionGrade,
  type StaticQuestion,
} from './types.ts'

export function answerSchema(spec: AnswerSpec): z.ZodType {
  switch (spec.type) {
    case 'integer':
      return z.int()
    case 'bigint':
      return z.string().regex(/^(?:0|-?[1-9]\d*)$/, '请用十进制字符串表示大整数')
    case 'number':
      return z.number()
    case 'string':
      return z.string().min(1)
    case 'boolean':
      return z.boolean()
    case 'choice':
      return z.enum(spec.options)
    case 'array': {
      const items = z.array(answerSchema(spec.items))
      return spec.length ? items.length(spec.length) : items
    }
    case 'object':
      return z.strictObject(
        Object.fromEntries(
          Object.entries(spec.properties).map(([key, value]) => [key, answerSchema(value)]),
        ),
      )
  }
}

function fields(value: unknown) {
  return Object.entries(value as Record<string, unknown>)
}

function targetShape(expected: unknown) {
  ensure(typeof expected === 'string', 'VoxLang 需要文本答案')
  const points = parseVox(expected)
  ensure(Array.isArray(points), 'VoxLang 参考答案不是有效结构')
  return points
}

export function validateStatic(q: StaticQuestion) {
  const { type, expected, absolute, relative, weights } = q.grading
  const answer = q.answer.type
  ensure(answerSchema(q.answer).safeParse(expected).success, '标准答案与交卷格式不符')
  if (type === 'voxlang') {
    ensure(answer === 'string', 'VoxLang 需要文本交卷')
    targetShape(expected)
  }
  if (type === 'numeric')
    ensure(answer === 'number' || answer === 'integer', '数值评分需要 number 或 integer')
  else ensure(absolute === undefined && relative === undefined, '只有 numeric 可设置绝对和相对误差')
  if (type === 'sequence' || type === 'set') ensure(answer === 'array', '序列与集合评分需要 array')
  if (type === 'structured') ensure(answer === 'object', '结构化评分需要 object')
  if (type === 'set' && Array.isArray(expected)) {
    ensure(new Set(expected.map(canonical)).size === expected.length, '标准集合包含重复元素')
  }
  if (type === 'composite') {
    ensure(answer === 'object' || answer === 'array', '分项计分需要 object 或 array')
    const items = fields(expected)
    ensure(items.length, '至少需要一个计分项')
    if (weights)
      ensure(
        Object.keys(weights).length === items.length &&
          items.every(([k]) => Object.hasOwn(weights, k)) &&
          Number.isFinite(Object.values(weights).reduce((a, b) => a + b, 0)),
        '权重必须与各计分项一一对应且总和有限',
      )
  } else ensure(!weights, '只有 composite 可设置 weights')
}

export function evaluateStatic(q: StaticQuestion, frozen: FrozenSubmission): QuestionGrade {
  const { type, expected, weights, absolute = 0, relative = 0 } = q.grading
  if (frozen.answer === undefined)
    return {
      passed: false,
      score: 0,
      summary: '未有效交卷',
      checks: [],
      maxScore:
        type === 'composite'
          ? fields(expected).reduce((sum, [key]) => sum + (weights?.[key] ?? 1), 0)
          : 1,
    }
  const answer = answerSchema(q.answer).parse(frozen.answer)
  const checks: QuestionGrade['checks'] = []
  let score = 0,
    maxScore = 0
  function check(name: string, ok: boolean, actual: unknown, correct: unknown, weight = 1) {
    maxScore += weight
    if (ok) score += weight
    checks.push({
      name,
      passed: ok,
      detail: '提交 ' + canonical(actual) + '，标准答案 ' + canonical(correct),
    })
  }
  if (type === 'composite' || type === 'structured' || type === 'sequence') {
    const submitted = answer as Record<string, unknown>
    for (const [key, value] of fields(expected)) {
      check(
        Array.isArray(expected) ? '第 ' + (Number(key) + 1) + ' 项' : key,
        Object.hasOwn(submitted, key) && canonical(value) === canonical(submitted[key]),
        submitted[key],
        value,
        weights?.[key],
      )
    }
    if (Array.isArray(expected) && Array.isArray(answer) && expected.length !== answer.length) {
      checks.push({ name: '数组长度', passed: false, detail: '需要 ' + expected.length + ' 项' })
      score = 0
    }
    if (type !== 'composite') {
      score = Number(checks.every((c) => c.passed))
      maxScore = 1
    }
  } else if (type === 'voxlang') {
    const result = reconstruct(targetShape(expected), String(answer))
    check('三维结构重合', result.correct, answer, expected)
  } else if (type === 'numeric') {
    const distance = Math.abs(Number(answer) - Number(expected))
    check(
      '数值误差',
      distance <= Math.max(absolute, relative * Math.abs(Number(expected))),
      answer,
      expected,
    )
  } else if (type === 'set') {
    const sorted = (v: unknown) => (v as unknown[]).map(canonical).sort()
    check('集合比较', canonical(sorted(answer)) === canonical(sorted(expected)), answer, expected)
  } else {
    check('答案比较', canonical(answer) === canonical(expected), answer, expected)
  }
  const passed = checks.every((c) => c.passed)
  return {
    score,
    maxScore,
    passed,
    checks,
    summary: passed ? '回答正确' : score ? '部分正确' : '回答错误',
  }
}

function format(spec: AnswerSpec): string {
  switch (spec.type) {
    case 'integer':
      return '整数'
    case 'bigint':
      return '十进制大整数字符串'
    case 'number':
      return '数值'
    case 'boolean':
      return 'true 或 false'
    case 'string':
      return '文本'
    case 'choice':
      return spec.options.join(' / ') + ' 中的一项'
    case 'array':
      return (
        (spec.length ? '长度为 ' + spec.length + ' 的' : '') + '数组，元素为 ' + format(spec.items)
      )
    case 'object':
      return (
        '对象 ' +
        JSON.stringify(
          Object.fromEntries(Object.entries(spec.properties).map(([k, v]) => [k, format(v)])),
        )
      )
  }
}

export function createStaticTask(q: StaticQuestion): HarnessTask {
  return {
    id: q.id,
    title: q.title,
    version: String(q.version),
    requirements: q.requirements,
    createSession() {
      const string = ['bigint', 'choice', 'string'].includes(q.answer.type)
      const instructions =
        '提交' +
        format(q.answer) +
        '。以文本交卷时，仅输出' +
        (string ? '答案原文' : '一个符合该格式的 JSON 值') +
        '。'
      const input: TaskInput = {
        content: [{ type: 'text', text: q.prompt + '\n\n' + instructions }],
        assets: [],
      }
      const initialFiles: Record<string, VfsFile> = {}
      for (const { path, type, delivery, data, mimeType } of q.assets) {
        if (delivery === 'workspace') {
          initialFiles[path] = { content: data, readonly: true }
          input.content.push({
            type: 'text',
            text: '工作区只读文件 ' + path + (type === 'image' ? '（Base64）' : ''),
          })
          continue
        }
        const model = delivery !== 'javascript'
        const javascript = delivery !== 'model'
        if (model && type === 'image')
          input.content.push({ type: 'image', data, mimeType: mimeType! })
        if (type === 'text' || javascript)
          input.assets!.push({
            name: path,
            content: data,
            model: model && type === 'text',
            javascript,
          })
      }
      return {
        input,
        initialFiles,
        phase: { id: 'answer' },
        answerSchema: answerSchema(q.answer),
        ...(string ? { parseText: (s: string) => s.trim() } : {}),
        grade: ({ submission }) => evaluateStatic(q, { answer: submission }),
      }
    },
    demoScript: () => [
      { reasoning: '用标准答案验证交卷及评分流程。', answer: structuredClone(q.grading.expected) },
    ],
  }
}

const fixtures = z.strictObject({
  cases: z
    .array(
      z.strictObject({
        name: z.string().optional(),
        answer: z.json(),
        valid: z.boolean().optional(),
        score: z.number().nonnegative().optional(),
      }),
    )
    .min(2),
})

export function validateStaticFixtures(q: StaticQuestion, raw: unknown) {
  const schema = answerSchema(q.answer)
  let positive = false,
    negative = false
  for (const [i, c] of fixtures.parse(raw).cases.entries()) {
    const name = c.name ?? '用例 ' + (i + 1)
    const valid = schema.safeParse(c.answer).success
    ensure(valid === (c.valid !== false), name + ' 交卷合法性与预期不符')
    if (!valid) {
      ensure(c.score === undefined, name + ' 无效提交不能设置期望得分')
      continue
    }
    const first = evaluateStatic(q, { answer: c.answer })
    ensure(first.score === c.score, name + ' 预期得分 ' + c.score + '，实际 ' + first.score)
    ensure(
      canonical(first) === canonical(evaluateStatic(q, { answer: c.answer })),
      name + ' 两次评分结果不一致',
    )
    if (first.passed) positive = true
    else negative = true
  }
  ensure(positive && negative, '至少需要一道满分用例和一道格式有效的错误答案用例')
}

const decoder = new TextDecoder('utf-8', { fatal: true })
async function loadAsset(asset: Asset, read: QuestionContext['read']): Promise<LoadedAsset> {
  const bytes = await read(asset.path)
  ensure(
    bytes.length && bytes.length <= 8 * 1024 * 1024,
    '附件应为 1 字节到 8 MiB 之间 ' + asset.path,
  )
  const hash = await sha(bytes)
  if (asset.type === 'text') return { ...asset, hash, data: decoder.decode(bytes) }
  const starts = (...header: number[]) => header.every((byte, i) => bytes[i] === byte)
  const mimeType = starts(137, 80, 78, 71, 13, 10, 26, 10)
    ? 'image/png'
    : starts(255, 216, 255)
      ? 'image/jpeg'
      : starts(82, 73, 70, 70) && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP'
        ? 'image/webp'
        : undefined
  ensure(mimeType, '图片仅支持 PNG、JPEG 和 WebP，文件头不符 ' + asset.path)
  const chunks = []
  for (let i = 0; i < bytes.length; i += 8192)
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + 8192)))
  return { ...asset, hash, mimeType, data: btoa(chunks.join('')) }
}

export const staticQuestionType: QuestionType<StaticSource, StaticQuestion> = {
  id: 'static',
  version: 1,
  source: staticSourceSchema,
  loadGrading: true,
  async materialize(spec, { base, read, grading }) {
    const assets = await Promise.all(spec.assets.map((a) => loadAsset(a, read)))
    const capabilities = new Set(spec.requirements?.capabilities)
    const workspace = assets.some((a) => a.delivery === 'workspace')
    const javascript = assets.some((a) => a.delivery === 'javascript')
    if (workspace) capabilities.add('workspace')
    if (javascript) capabilities.add('javascript')
    const config = { type: spec.grading.type, ...gradingSchema.parse(grading) }
    const q = {
      ...spec,
      ...base,
      assets,
      grading: config,
      hasImages: assets.some(
        (a) => a.type === 'image' && (a.delivery === 'model' || a.delivery === 'both'),
      ),
      recommended:
        spec.recommended ??
        (capabilities.has('workspace') ? 'L4' : capabilities.has('javascript') ? 'L3' : 'L0'),
      requirements: capabilities.size
        ? {
            ...spec.requirements,
            ...(workspace || javascript
              ? { minTurns: Math.max(2, spec.requirements?.minTurns ?? 0) }
              : {}),
            capabilities: [...capabilities],
          }
        : spec.requirements,
    } satisfies StaticQuestion
    validateStatic(q)

    return {
      question: q,
      content: {
        template: 1,
        answer: q.answer,
        assets: assets.map(({ data: _, ...meta }) => meta),
      },
      grading: { config },
    }
  },
  grader: (q) => q.grading.type,
  createTask: createStaticTask,
  grade(q, frozen) {
    ensure(frozen.evidence === undefined, '静态题不接受交互证据')
    return evaluateStatic(q, frozen)
  },
}
