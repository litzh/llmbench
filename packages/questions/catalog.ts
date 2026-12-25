import { z } from 'zod'
import { canonical, ensure, sha, slug } from '@llmbench/common'
import type { HarnessTask, JsSandboxExecutor } from '@llmbench/harness'
import {
  questionId,
  questionSummarySchema,
  type FrozenSubmission,
  type Question,
  type QuestionGrade,
  type QuestionSummary,
  type Source,
} from './types.ts'

type Read = (path: string) => Promise<Uint8Array>
type GradingOptions = { verifyProgram?: boolean }

export interface QuestionContext {
  base: Pick<Question, 'prompt' | 'contentHash' | 'gradingHash' | 'hasImages'>
  grading: unknown
  read: Read
  sandbox?: JsSandboxExecutor
  published: boolean
}

export interface QuestionType<S extends Source = Source, Q extends Question = Question> {
  id: S['type'] & Q['type']
  version: number | string
  source: z.ZodType<S>
  loadGrading?: boolean
  supportsProgram?: boolean
  materialize(
    spec: S,
    context: QuestionContext,
  ): Promise<{
    question: Q
    content: unknown
    grading: Record<string, unknown>
  }>
  createTask(question: Q): HarnessTask
  grader?(question: Q): string
  grade(
    question: Q,
    frozen: FrozenSubmission,
    sandbox: JsSandboxExecutor,
    options?: GradingOptions,
  ): QuestionGrade | Promise<QuestionGrade>
}

// Experiments operate on trusted questions, without depending on a host registry.
export interface QuestionRuntime {
  createQuestionTask(question: Question): HarnessTask
  supportsProgram(question: Question): boolean
  graderVersion(question: Question): string
  evaluateQuestion(
    question: Question,
    frozen: FrozenSubmission,
    sandbox: JsSandboxExecutor,
    options?: GradingOptions,
  ): Promise<QuestionGrade>
}

const decoder = new TextDecoder('utf-8', { fatal: true })
const summaryFields = questionSummarySchema.strip()
export function questionSummary(q: Question): QuestionSummary {
  return summaryFields.parse(q)
}

export function createQuestionRegistry<const T extends readonly QuestionType[]>(types: T) {
  type Spec = z.infer<T[number]['source']>
  type Resolved = Awaited<ReturnType<T[number]['materialize']>>['question']

  const registered = new Map<string, QuestionType>()
  const sources = types.map((type) => {
    const id = slug.parse(type.id)
    ensure(!registered.has(id), '题型重复 ' + id)
    const schema = type.source
    ensure(
      schema instanceof z.ZodObject &&
        schema.shape.type instanceof z.ZodLiteral &&
        schema.shape.type.value === id,
      '题型与源文件校验规则不匹配 ' + id,
    )
    registered.set(id, type)
    return schema as z.ZodObject & T[number]['source']
  })
  ensure(sources.length, '请至少注册一种题型')
  const questionSourceSchema: z.ZodType<Spec> = z.discriminatedUnion('type', [
    sources[0],
    ...sources.slice(1),
  ])

  function resolve(id: string) {
    const type = registered.get(id)
    ensure(type, '未注册题型 ' + id)
    return type
  }

  async function build(
    spec: Spec,
    text: string,
    grading: unknown,
    read: Read,
    published: boolean,
    sandbox?: JsSandboxExecutor,
  ): Promise<Resolved> {
    const prompt = text.replaceAll('\r\n', '\n').trim()
    ensure(prompt, '题面为空')
    const type = resolve(spec.type)
    const {
      question: q,
      content,
      grading: rules,
    } = await type.materialize(spec, {
      base: { prompt, contentHash: '', gradingHash: '', hasImages: false },
      grading,
      read,
      published,
      sandbox,
    })
    ensure(
      q.type === type.id && q.id === spec.id && q.version === spec.version,
      '题型生成的题目标识不匹配',
    )
    const { description: _, ...requirements } = q.requirements ?? {}
    ensure(
      !requirements.capabilities?.some((c) => q.restrictions?.capabilities?.includes(c)),
      '必需能力与禁止能力冲突',
    )
    q.gradingHash = await sha({ ...rules, version: type.version })
    q.contentHash = await sha({
      type: q.type,
      prompt,
      requirements,
      restrictions: q.restrictions,
      content,
    })
    return q as Resolved
  }

  async function materializeQuestion(
    spec: Spec,
    text: string,
    grading: unknown,
    read: Read,
    sandbox?: JsSandboxExecutor,
  ) {
    return build(questionSourceSchema.parse(spec), text, grading, read, false, sandbox)
  }

  // Only the host's catalog may supply the expected identity and compiled rules.
  async function loadQuestion(summary: QuestionSummary, read: Read) {
    const root = questionId.parse(summary.id) + '/'
    const json = async (path: string) => JSON.parse(decoder.decode(await read(root + path)))
    const { definition, prompt } = await json('question.json')
    const spec = questionSourceSchema.parse(definition)
    const grading = resolve(spec.type).loadGrading ? await json('grading.json') : undefined
    const q = await build(spec, prompt, grading, (path) => read(root + path), true)
    ensure(
      canonical(summary) === canonical(questionSummary(q)),
      summary.id + ' 题目版本、附件或评分配置摘要不一致，请刷新题库',
    )
    return q
  }

  const runtime: QuestionRuntime = {
    createQuestionTask: (q) => resolve(q.type).createTask(q),
    supportsProgram: (q) => !!resolve(q.type).supportsProgram,
    graderVersion(q) {
      const type = resolve(q.type)
      return (type.grader?.(q) ?? q.type) + '-' + q.gradingHash
    },
    async evaluateQuestion(q, frozen, sandbox, options) {
      return resolve(q.type).grade(q, frozen, sandbox, options)
    },
  }
  return { questionSourceSchema, materializeQuestion, loadQuestion, ...runtime }
}
