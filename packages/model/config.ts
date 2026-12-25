import { z } from 'zod'
import { canonical, ensure, sha } from '@llmbench/common'

export const apiProtocolSchema = z
  .enum(['openai-chat', 'openai-responses', 'gemini', 'anthropic'])
  .default('openai-chat')
export type ApiProtocol = z.infer<typeof apiProtocolSchema>

const generation = {
  model: z.string().trim().min(1).max(160),
  effort: z
    .string()
    .trim()
    .max(40)
    .regex(/^[a-zA-Z0-9_-]*$/)
    .default(''),
  thinking: z.enum(['default', 'enabled', 'disabled']).default('default'),
  maxTokens: z.number().int().min(0).max(1000000).default(0),
  tokenField: z.enum(['max_tokens', 'max_completion_tokens']).default('max_completion_tokens'),
  temperature: z.number().min(0).max(2).optional(),
}
const transport = {
  api: apiProtocolSchema,
  timeout: z.number().int().min(1).max(3600).default(600),
  stream: z.boolean().default(true),
  streamUsage: z.boolean().default(true),
}
const validThinking = (o: { thinking: string; effort: string }) =>
  !(o.thinking === 'disabled' && o.effort)
const thinkingError = '关闭思考时请使用默认档位'

export const modelConfigSchema = z
  .strictObject({ ...generation, ...transport })
  .refine(validThinking, thinkingError)
export type ModelConfig = z.infer<typeof modelConfigSchema>

// Preserve the v0.5 field order and defaults when reading and writing existing
// profiles. Scheduling, pricing and checkpoint policy are outside ModelConfig.
export const optionsSchema = z
  .strictObject({
    api: transport.api,
    model: generation.model,
    protocol: z.enum(['strict', 'checkpoint']).default('strict'),
    timeout: transport.timeout,
    concurrency: z.number().int().min(1).max(16).default(1),
    retries: z.number().int().min(0).max(5).default(0),
    rpm: z.number().int().min(0).max(6000).default(0),
    effort: generation.effort,
    thinking: generation.thinking,
    stream: transport.stream,
    streamUsage: transport.streamUsage,
    maxTokens: generation.maxTokens,
    tokenField: generation.tokenField,
    temperature: generation.temperature,
    inputPrice: z.number().nonnegative().optional(),
    outputPrice: z.number().nonnegative().optional(),
  })
  .refine(validThinking, thinkingError)
export type Options = z.infer<typeof optionsSchema>

export const usageSchema = z.strictObject({
  input: z.number().int().nonnegative().nullable(),
  output: z.number().int().nonnegative().nullable(),
})
export type Usage = z.infer<typeof usageSchema>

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

export async function modelFingerprint(endpointHash: string, o: ModelConfig) {
  const {
    api,
    model,
    effort,
    thinking,
    stream,
    streamUsage,
    maxTokens,
    tokenField,
    temperature,
    timeout,
  } = o
  return (
    await sha(
      canonical({
        endpointHash,
        api,
        model,
        effort,
        thinking,
        stream,
        streamUsage,
        maxTokens,
        tokenField,
        temperature,
        timeout,
      }),
    )
  ).slice(0, 16)
}
