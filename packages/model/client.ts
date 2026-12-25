import { ensure } from '@llmbench/common'
import { endpoint, modelConfigSchema, type ModelConfig, type Usage } from './config.ts'
import { createHistoryCallMapper, supportsToolArguments } from './history.ts'
import { buildModelRequest } from './messages.ts'
import { requestModelTurn } from './request.ts'
import type { ChatExchange, ModelContent, ModelReply, ModelTurn, ToolDefinition } from './types.ts'

export type ModelMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string | ModelContent[] }
  | { role: 'tool'; turn: ModelTurn }
  | { role: 'assistant'; content: string }

export interface ModelRequest {
  messages: ModelMessage[]
  tools?: ToolDefinition[]
  config: ModelConfig
}

export interface RequestOptions {
  signal?: AbortSignal
  onTextDelta?: (text: string) => void
  maxCalls?: number
}

export interface ModelResponse {
  reply: ModelReply
  usage: Usage
}

export interface ModelClient {
  generate(request: ModelRequest, options?: RequestOptions): Promise<ModelResponse>
}

// Only the in-progress exchange may carry provider-specific blocks or private reasoning.
function conversation(messages: ModelMessage[], api: ModelConfig['api']) {
  const history: ChatExchange[] = []
  const supported = ({ calls }: ModelTurn) =>
    calls.every(({ call }) => supportsToolArguments(api, call.arguments))
  let system: string | undefined
  let prompt: string | ModelContent[] | undefined
  let turns: ModelTurn[] = []
  for (const [index, message] of messages.entries()) {
    if (message.role === 'system') {
      ensure(!index, '系统消息只能出现在开头')
      system = message.content
    } else if (message.role === 'user') {
      ensure(prompt === undefined, '上一轮缺少助手回复')
      prompt = message.content
    } else {
      ensure(prompt !== undefined, '工具和助手消息须跟在用户消息之后')
      if (message.role === 'tool') {
        ensure(message.turn.calls.length, '工具轮次缺少调用结果')
        turns.push(message.turn)
      } else {
        history.push({
          content: typeof prompt === 'string' ? [{ type: 'text', text: prompt }] : prompt,
          turns: turns.filter(supported).map(({ calls, content }) => ({ calls, content })),
          response: message.content,
        })
        prompt = undefined
        turns = []
      }
    }
  }
  ensure(prompt !== undefined, '缺少待回复的用户消息')
  ensure(turns.every(supported), '当前协议需要 JSON 对象形式的工具参数')
  const mapCall = createHistoryCallMapper(turns)
  for (const exchange of history) {
    for (const turn of exchange.turns) {
      turn.calls = turn.calls.map(({ call, result }) => ({ call: mapCall(call), result }))
    }
  }
  return { system, prompt, turns, history }
}

// A legacy Options object is also a valid source of the model fields.
const requestConfig = modelConfigSchema.strip()

export function createModelClient({
  baseUrl,
  apiKey = '',
  send = fetch,
}: {
  baseUrl: string
  apiKey?: string
  send?: typeof fetch
}): ModelClient {
  return {
    async generate({ messages, tools = [], config }, options = {}) {
      options.signal?.throwIfAborted()
      const model = requestConfig.parse(config)
      const url = endpoint(baseUrl, model.api, model.model)
      const { system, prompt, turns, history } = conversation(messages, model.api)
      const maxCalls = options.maxCalls ?? Number.MAX_SAFE_INTEGER
      ensure(Number.isSafeInteger(maxCalls) && maxCalls >= 0, '无效的工具调用上限')
      const request = buildModelRequest(
        model,
        system,
        prompt,
        undefined,
        turns,
        tools,
        maxCalls > 0 && tools.length > 0,
        history,
      )
      const usage: Usage = { input: null, output: null }
      const deadline = AbortSignal.timeout(model.timeout * 1000)
      const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline
      const reply = await requestModelTurn(
        url,
        apiKey,
        request,
        tools.map((t) => t.name),
        maxCalls,
        signal,
        usage,
        () => {},
        send,
        options.onTextDelta,
      )
      return { reply, usage }
    },
  }
}
