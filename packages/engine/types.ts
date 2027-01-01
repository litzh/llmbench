import { z } from 'zod'
import type { Maze } from './switchmaze/game.ts'
import type { MazeResult, MazeSummary } from './switchmaze/score.ts'

export const ENGINE = 'llmbench-ts/1'
export const slug = z
  .string()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  .max(100)
  .refine((s) => !Object.hasOwn(Object.prototype, s))
export const digest = z.string().regex(/^[0-9a-f]{64}$/)
export const apiProtocolSchema = z
  .enum(['openai-chat', 'openai-responses', 'gemini', 'anthropic'])
  .default('openai-chat')
export type ApiProtocol = z.infer<typeof apiProtocolSchema>
export const optionsSchema = z
  .strictObject({
    api: apiProtocolSchema,
    model: z.string().trim().min(1).max(160),
    protocol: z.enum(['strict', 'checkpoint']).default('strict'),
    timeout: z.number().int().min(1).max(3600).default(600),
    concurrency: z.number().int().min(1).max(16).default(1),
    retries: z.number().int().min(0).max(5).default(0),
    rpm: z.number().int().min(0).max(6000).default(0),
    effort: z
      .string()
      .trim()
      .max(40)
      .regex(/^[a-zA-Z0-9_-]*$/)
      .default(''),
    thinking: z.enum(['default', 'enabled', 'disabled']).default('default'),
    stream: z.boolean().default(true),
    streamUsage: z.boolean().default(true),
    maxTokens: z.number().int().min(0).max(1000000).default(0),
    tokenField: z.enum(['max_tokens', 'max_completion_tokens']).default('max_completion_tokens'),
    temperature: z.number().min(0).max(2).optional(),
    inputPrice: z.number().nonnegative().optional(),
    outputPrice: z.number().nonnegative().optional(),
  })
  .refine((o) => !(o.thinking === 'disabled' && o.effort), '关闭思考时请使用默认档位')
export type Options = z.infer<typeof optionsSchema>
export interface Question {
  maze?: Maze
  id: string
  type: string
  prompt: string
  image?: string
  imageHash?: string
  images?: { file: string; title: string; hash: string }[]
  title?: string
  difficulty?: string
  ability?: string
  variant?: string
  modality?: string
  tags?: string[]
  author?: {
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
}
export interface Key {
  maze?: Maze
  answer: string
  labels?: string[]
  points?: [number, number, number][]
}
export interface Bank {
  questions: Question[]
  keys: Record<string, Key>
}
export interface Suite {
  id: string
  title: string
  ids: string[]
  hash: string
}
export interface Dataset {
  id: string
  hash: string
  suites: Suite[]
}
export const eventSchema = z.strictObject({
  elapsed_seconds: z.number().nonnegative(),
  answer: z
    .string()
    .max(32768)
    .refine((v) => !!v.trim())
    .nullable(),
})
export type Event = z.infer<typeof eventSchema>
const attempt = z.strictObject({
  input: z.number().int().nonnegative().nullable(),
  output: z.number().int().nonnegative().nullable(),
})
export type Attempt = z.infer<typeof attempt>
const progress = z.strictObject({
  id: slug,
  started: z.number().nonnegative(),
  checkpoints: z.array(eventSchema).max(8),
  // Resuming an interrupted request adds an attempt without consuming a checkpoint.
  attempts: z.array(attempt),
  requiresContext: z.boolean(),
})
export type Progress = z.infer<typeof progress>
export const predictionSchema = progress.extend({
  status: z.enum([
    'ok',
    'api_error',
    'timeout',
    'tool_call',
    'empty_response',
    'truncated',
    'invalid_response',
  ]),
  response: z.string().max(1000000),
  latency_seconds: z.number().nonnegative(),
  error: z.string().max(200).optional(),
})
export type Prediction = z.infer<typeof predictionSchema>
export const experimentSchema = z.strictObject({
  version: z.literal(ENGINE),
  id: z.string().uuid(),
  created: z.number().nonnegative(),
  benchmark: slug,
  hash: digest,
  suite: slug,
  suiteHash: digest,
  ids: z.array(slug).min(1),
  config: optionsSchema,
  endpointHash: digest,
  state: z.enum(['paused', 'running', 'stopped', 'completed']),
  predictions: z.array(predictionSchema),
  active: z.array(progress),
  elapsed: z.number().nonnegative(),
})
export type Experiment = z.infer<typeof experimentSchema>
export interface Grade {
  maze?: MazeResult
  correct: boolean
  valid: boolean
  status: string
  predicted?: string[]
  iou?: number
  mirror_iou?: number
}
export interface Answer extends Grade {
  seconds: number
  response: string
  recovered?: boolean
  timed_out?: boolean
  checkpoints?: (Event & Partial<Grade>)[]
}
export interface ScoredRun {
  maze?: MazeSummary
  results: Record<string, Answer>
  checkpoint?: {
    budget_curve: { seconds: number; correct: number; accuracy: number }[]
    checkpoint_coverage: number
    first_answer_seconds: number | null
    timeouts: number
    recovered: number
    revision_count: number
    revision_gain: number | null
    final_accuracy: number
    budget_accuracy: number
  }
}
export function ensure(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message)
}
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>
    return (
      '{' +
      Object.keys(obj)
        .sort()
        .filter((k) => obj[k] !== undefined)
        .map((k) => JSON.stringify(k) + ':' + canonical(obj[k]))
        .join(',') +
      '}'
    )
  }
  return JSON.stringify(value)
}
export async function sha(value: unknown) {
  const bytes =
    value instanceof Uint8Array ? new Uint8Array(value) : new TextEncoder().encode(canonical(value))
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')
}
export async function bankHash(benchmark: string, dataset: string, bank: Bank) {
  return sha({ benchmark, dataset, bank })
}
export function endpoint(raw: string, api: ApiProtocol = 'openai-chat', model?: string) {
  const url = new URL(raw.trim())
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  ensure(
    (url.protocol === 'https:' || (local && url.protocol === 'http:')) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash,
    '请输入不含凭据、查询参数或片段的 HTTPS 地址，本机可用 HTTP',
  )
  url.pathname = url.pathname.replace(/\/+$/, '')
  const root = !url.pathname || url.pathname === '/'
  if (api === 'openai-chat') {
    if (!url.pathname.endsWith('/chat/completions')) {
      if (url.hostname === 'api.openai.com' && root) url.pathname = '/v1/chat/completions'
      else url.pathname = url.pathname.replace(/\/$/, '') + '/chat/completions'
    }
  } else if (api === 'openai-responses') {
    if (!url.pathname.endsWith('/responses')) {
      if (url.hostname === 'api.openai.com' && root) url.pathname = '/v1/responses'
      else url.pathname = url.pathname.replace(/\/$/, '') + '/responses'
    }
  } else if (api === 'anthropic') {
    if (!url.pathname.endsWith('/messages')) {
      if (url.hostname === 'api.anthropic.com' && root) url.pathname = '/v1/messages'
      else url.pathname = url.pathname.replace(/\/$/, '') + '/messages'
    }
  } else if (api === 'gemini') {
    if (url.hostname === 'generativelanguage.googleapis.com' && root) url.pathname = '/v1beta'
    url.pathname = url.pathname.replace(/:(?:stream)?generateContent$/i, '')
    if (model !== undefined) validateGeminiModel(url.pathname, model)
  }
  return url.href
}
export function validateGeminiModel(path: string, model: string) {
  const id = model.trim().replace(/^models\//, '')
  ensure(id && !id.includes('/') && !['.', '..'].includes(id), '请填写有效的 Gemini 模型 ID')
  const fixed = path.match(/\/models\/([^/]+)$/i)
  ensure(
    !fixed || decodeURIComponent(fixed[1]) === id,
    'Gemini 服务地址中的模型与模型 ID 不一致，请修改模型或使用基础地址',
  )
  return id
}
export function requestUrl(normalized: string, api: ApiProtocol, model: string, stream: boolean) {
  if (api !== 'gemini') return normalized
  const url = new URL(normalized)
  const path = url.pathname.replace(/\/+$/, '')
  const cleanModel = validateGeminiModel(path, model)
  const action = stream ? ':streamGenerateContent' : ':generateContent'
  if (/\/models\/[^/]+$/i.test(path)) {
    url.pathname = path + action
  } else if (path.endsWith('/models')) {
    url.pathname = path + '/' + encodeURIComponent(cleanModel) + action
  } else {
    url.pathname = path + '/models/' + encodeURIComponent(cleanModel) + action
  }
  if (stream) url.search = '?alt=sse'
  return url.href
}
