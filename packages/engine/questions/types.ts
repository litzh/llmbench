import { z } from 'zod'
import { digest, slug } from '@llmbench/common'
import { harnessTiers, type HarnessGrade } from '@llmbench/harness'
import { blackboxFields } from './blackbox.ts'

export const questionId = z
  .string()
  .regex(/^Q(?:\d{4}|[1-9]\d{4,})$/)
  .refine(
    (id) => id !== 'Q0000' && Number.isSafeInteger(Number(id.slice(1))),
    '需要 Q0001 或更高的题号',
  )
const text = z.string().trim().min(1)
const capability = z.enum([
  'contextControl',
  'status',
  'checkpoint',
  'memory',
  'facts',
  'javascript',
  'workspace',
])
const unique = <T>(a: T[]) => a.length === new Set(a).size

const common = {
  id: questionId,
  version: z.int().positive(),
  title: text,
  tags: z.array(text).refine(unique, '标签重复').default([]),
  difficulty: z.int().min(1).max(5).optional(),
  recommended: z.enum(harnessTiers).optional(),
  requirements: z
    .strictObject({
      tools: z.array(text).optional(),
      capabilities: z.array(capability).optional(),
      description: text.optional(),
      minTurns: z.int().positive().max(120).optional(),
      submission: z.enum(['text', 'tool']).optional(),
    })
    .optional(),
  restrictions: z
    .strictObject({
      capabilities: z.array(capability).optional(),
      maxSeconds: z.int().min(10).max(3600).optional(),
    })
    .optional(),
  source: text.optional(),
  status: z.enum(['draft', 'active', 'retired']).default('active'),
}

export const questionSummarySchema = z.strictObject({
  ...common,
  recommended: z.enum(harnessTiers),
  type: z.enum(['static', 'blackbox']),
  contentHash: digest,
  gradingHash: digest,
  hasImages: z.boolean(),
  minQueries: z.int().nonnegative().optional(),
})
export type QuestionSummary = z.infer<typeof questionSummarySchema>
export const questionSetSchema = z.strictObject({
  id: slug,
  title: text,
  questions: z.array(questionId).min(1).refine(unique, '题组题号重复'),
})
export type QuestionSet = z.infer<typeof questionSetSchema>
export interface QuestionCatalog {
  questions: QuestionSummary[]
  sets: QuestionSet[]
}

export type AnswerSpec =
  | { type: 'integer' | 'bigint' | 'number' | 'boolean' | 'string' }
  | { type: 'choice'; options: string[] }
  | { type: 'array'; items: AnswerSpec; length?: number }
  | { type: 'object'; properties: Record<string, AnswerSpec> }

const answerSpec: z.ZodType<AnswerSpec> = z.lazy(() =>
  z.discriminatedUnion('type', [
    z.strictObject({ type: z.enum(['integer', 'bigint', 'number', 'boolean', 'string']) }),
    z.strictObject({
      type: z.literal('choice'),
      options: z.array(text).min(2).refine(unique, '选项重复'),
    }),
    z.strictObject({
      type: z.literal('array'),
      items: answerSpec,
      length: z.int().positive().optional(),
    }),
    z.strictObject({
      type: z.literal('object'),
      properties: z
        .record(
          text.refine((k) => !Object.hasOwn(Object.prototype, k)),
          answerSpec,
        )
        .refine((o) => Object.keys(o).length > 0),
    }),
  ]),
)

const grader = z.enum(['exact', 'numeric', 'sequence', 'set', 'structured', 'composite'])
const file = z
  .string()
  .max(160)
  .regex(
    /^(?:[\p{L}\p{N}_-]+\/)*[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)*$/u,
    '需要题目目录内的相对文件路径',
  )
const asset = z.strictObject({
  path: file.refine((s) => s.startsWith('assets/'), '附件须放在 assets/ 下'),
  type: z.enum(['image', 'text']),
  delivery: z.enum(['model', 'javascript', 'both', 'workspace']).default('model'),
})
export type Asset = z.infer<typeof asset>
export interface LoadedAsset extends Asset {
  hash: string
  data: string // UTF-8 text or Base64-encoded image
  mimeType?: string
}

export const questionSourceSchema = z.discriminatedUnion('type', [
  z.strictObject({
    ...common,
    type: z.literal('static'),
    prompt: file,
    assets: z
      .array(asset)
      .refine((a) => unique(a.map((f) => f.path)), '附件路径重复')
      .default([]),
    answer: answerSpec,
    grading: z.strictObject({ type: grader, source: file.default('grading.yaml') }),
  }),
  z.strictObject({ ...common, type: z.literal('blackbox'), prompt: file, ...blackboxFields }),
])
export type QuestionSource = z.infer<typeof questionSourceSchema>
export const gradingSchema = z.strictObject({
  expected: z.json(),
  absolute: z.number().nonnegative().optional(),
  relative: z.number().nonnegative().optional(),
  weights: z.record(text, z.number().positive()).optional(),
})
export type StaticQuestion = QuestionSummary & {
  type: 'static'
  prompt: string
  answer: AnswerSpec
  assets: LoadedAsset[]
  grading: z.infer<typeof gradingSchema> & { type: z.infer<typeof grader> }
}
export type BlackboxQuestion = QuestionSummary & Extract<QuestionSource, { type: 'blackbox' }>
export type Question = StaticQuestion | BlackboxQuestion
export interface FrozenSubmission {
  answer?: unknown
  evidence?: unknown
}
export interface QuestionGrade extends HarnessGrade {
  metrics?: Record<string, number>
}
