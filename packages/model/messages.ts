import { ensure } from '@llmbench/common'
import type { ApiProtocol, ModelConfig } from './config.ts'
import type {
  ChatExchange,
  ModelContent,
  ModelTurn,
  PreparedRequest,
  ToolDefinition,
  Turn,
} from './types.ts'
import { protocols } from './protocols/index.ts'
function parseDataUrl(image: string) {
  const m = image.match(/^data:([^;]+);base64,(.+)$/)
  ensure(m, '无效的图片数据')
  return { mediaType: m[1], data: m[2] }
}
export function modelInput(api: ApiProtocol, prompt: string | ModelContent[], image?: string) {
  // Older text-only requests use a string on all protocols except Gemini.
  if (typeof prompt === 'string' && !image && api !== 'gemini') return prompt
  const parts: unknown[] = []
  function addText(text: string) {
    ensure(typeof text === 'string', '题面文本无效')
    if (api === 'gemini') parts.push({ text })
    else parts.push({ type: api === 'openai-responses' ? 'input_text' : 'text', text })
  }
  function addImage(url: string) {
    if (api === 'openai-chat') parts.push({ type: 'image_url', image_url: { url } })
    else if (api === 'openai-responses') parts.push({ type: 'input_image', image_url: url })
    else {
      const { mediaType, data } = parseDataUrl(url)
      if (api === 'gemini') parts.push({ inlineData: { mimeType: mediaType, data } })
      else parts.push({ type: 'image', source: { type: 'base64', media_type: mediaType, data } })
    }
  }
  if (typeof prompt === 'string') addText(prompt)
  else {
    ensure(Array.isArray(prompt) && prompt.length, '题面内容为空')
    for (const part of prompt) {
      if (part.type === 'text') addText(part.text)
      else if (part.type === 'json') addText(JSON.stringify(part.value))
      else if (part.type === 'image') {
        ensure(
          typeof part.mimeType === 'string' &&
            /^image\/(png|jpeg|gif|webp)$/.test(part.mimeType) &&
            typeof part.data === 'string' &&
            /^[A-Za-z0-9+/]+={0,2}$/.test(part.data) &&
            part.data.length % 4 === 0,
          '无效的图片数据',
        )
        addImage(`data:${part.mimeType};base64,${part.data}`)
      } else throw new Error('不支持的题面输入类型')
    }
  }
  if (image) addImage(image)
  return parts
}

/** Completed exchanges have no provider-private assistant blocks or reasoning. */
export function chatRows(api: ApiProtocol, history: ChatExchange[]) {
  const rows: unknown[] = []
  for (const { content, turns, response } of history) {
    rows.push(...protocols[api].messagesFor(modelInput(api, content), turns))
    if (api === 'gemini') rows.push({ role: 'model', parts: [{ text: response }] })
    else if (api === 'openai-responses')
      rows.push({
        type: 'message',
        role: 'assistant',
        content: [{ type: 'output_text', text: response }],
      })
    else rows.push({ role: 'assistant', content: response })
  }
  return rows
}

export function buildModelRequest(
  o: ModelConfig,
  systemPrompt: string | undefined,
  userPrompt: string | ModelContent[],
  image: string | undefined,
  turns: ModelTurn[],
  tools: ToolDefinition[],
  allowTools: boolean,
  history: ChatExchange[] = [],
): PreparedRequest {
  const api = o.api
  const sys = systemPrompt?.trim() || undefined
  const content = modelInput(api, userPrompt, image)
  const messages = chatRows(api, history)
  const prefix = messages.length ? { chatRows: messages.length } : {}
  messages.push(...protocols[api].messagesFor(content, turns))
  const body = protocols[api].buildBody(o, messages, sys, tools, allowTools)
  return { api, model: o.model, stream: o.stream, body, allow: allowTools, ...prefix }
}

// Legacy one-call histories use the local ID in Chat and Anthropic messages.
export function buildTurnRequest(
  o: ModelConfig,
  prompt: string,
  image: string | undefined,
  turns: Turn[],
  tools: ToolDefinition[],
  allowTools: boolean,
): PreparedRequest {
  const exchanges = turns.map(({ call, result, ...turn }) => ({
    ...turn,
    calls: [
      {
        call:
          o.api === 'openai-chat' || o.api === 'anthropic' ? { ...call, wireId: call.id } : call,
        result,
      },
    ],
  }))
  return buildModelRequest(o, undefined, prompt, image, exchanges, tools, allowTools)
}
