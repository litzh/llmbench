import { ensure } from '@llmbench/common'
import type { ModelConfig, Usage } from '../config.ts'
import type {
  FinalReply,
  ModelReply,
  ModelTurn,
  ToolDefinition,
  ToolProtocol,
  ToolReply,
  RawToolCall,
} from '../types.ts'
import { sse } from '../transport.ts'
import {
  setUsage,
  rejected,
  maxArgumentLength,
  textReply,
  invalidReply,
  validateCalls,
} from '../replies.ts'

export function messagesFor(content: unknown, turns: ModelTurn[]): unknown[] {
  const messages: unknown[] = [{ role: 'user', content }]
  for (const t of turns) {
    messages.push({
      role: 'assistant',
      content: t.content || null,
      ...(t.reasoning ? { reasoning_content: t.reasoning } : {}),
      tool_calls: t.calls.map(({ call }) => ({
        type: 'function',
        id: call.wireId ?? call.id,
        function: {
          name: call.name,
          arguments: call.arguments,
        },
      })),
    })
    for (const { call, result } of t.calls) {
      messages.push({
        role: 'tool',
        tool_call_id: call.wireId ?? call.id,
        content: JSON.stringify(result),
      })
    }
  }
  return messages
}

export function buildBody(
  o: ModelConfig,
  messages: unknown[],
  sys: string | undefined,
  tools: ToolDefinition[],
  allowTools: boolean,
) {
  if (sys) messages.unshift({ role: 'system', content: sys })
  return {
    model: o.model,
    messages,
    stream: o.stream,
    ...(o.stream && o.streamUsage ? { stream_options: { include_usage: true } } : {}),
    ...(o.effort ? { reasoning_effort: o.effort } : {}),
    ...(o.thinking !== 'default' ? { thinking: { type: o.thinking } } : {}),
    ...(o.temperature != null ? { temperature: o.temperature } : {}),
    ...(o.maxTokens ? { [o.tokenField]: o.maxTokens } : {}),
    ...(tools.length
      ? {
          tools: tools.map((d) => ({
            type: 'function',
            function: { name: d.name, description: d.description, parameters: d.parameters },
          })),
          tool_choice: allowTools ? 'auto' : 'none',
        }
      : {}),
  }
}

const textOf = (content: unknown) =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content
          .filter((p) => p?.type === 'text' && typeof p.text === 'string')
          .map((p) => p.text)
          .join('')
      : ''
function unexpected(msg: Record<string, unknown>) {
  return (
    !!msg.function_call ||
    !!(
      Array.isArray(msg.content) &&
      msg.content.some((c) =>
        ['tool_use', 'tool_call', 'function_call', 'server_tool_use'].includes(c?.type),
      )
    )
  )
}
function reply<T>(
  message: Record<string, unknown>,
  finish: unknown,
  tools: ToolProtocol<T>,
): FinalReply | ToolReply<T> {
  const text = textOf(message.content)
  if (unexpected(message) || finish === 'function_call') return rejected
  const calls = message.tool_calls
  if (finish === 'tool_calls' || (calls != null && (!Array.isArray(calls) || calls.length > 0))) {
    const call = tools.names.length && finish === 'tool_calls' && tools.parse(message.tool_calls)
    if (!call) return rejected
    const first = (message.tool_calls as any[])[0]
    return {
      status: 'function',
      call,
      rawCall: {
        id: first.id,
        wireId: first.id,
        name: first.function.name,
        arguments: first.function.arguments,
      },
      reasoning: textOf(message.reasoning_content),
      content: text,
    }
  }
  if (text.length > 1000000 || (finish != null && finish !== 'stop' && finish !== 'length'))
    return { status: 'invalid_response', response: '' }
  return {
    status: !text.trim() ? 'empty_response' : finish === 'length' ? 'truncated' : 'ok',
    response: text,
  }
}
function measure(record: Usage, usage?: Record<string, unknown>) {
  if (!usage) return
  setUsage(record, usage.prompt_tokens, usage.completion_tokens)
}
export async function readSingle<T>(
  res: Response,
  tools: ToolProtocol<T>,
  attempt: Usage,
  received: () => void,
): Promise<FinalReply | ToolReply<T>> {
  const allowed = tools.names.length > 0
  function complete(data: Record<string, any>) {
    ensure(!data.error && data.choices?.length === 1 && data.choices[0]?.message, '无有效回答')
    measure(attempt, data.usage)
    return reply(data.choices[0].message, data.choices[0].finish_reason, tools)
  }
  if (!res.headers.get('content-type')?.includes('text/event-stream')) {
    received()
    return complete(await res.json())
  }
  let finish: string | null = null,
    content = '',
    reasoning = '',
    name = '',
    args = '',
    id = '',
    type = '',
    sawTool = false,
    done = false,
    seen = false
  for await (const line of sse(res)) {
    if (line === '[DONE]') {
      done = true
      break
    }
    const data = JSON.parse(line)
    ensure(!data.error, '流错误')
    measure(attempt, data.usage)
    if (!data.choices?.length) continue
    const c = data.choices[0]
    ensure(data.choices.length === 1 && (c.index ?? 0) === 0, '响应必须只有一项')
    if (c.message && !seen) return complete(data)
    seen = true
    const delta = c.delta ?? {}
    if (delta.tool_calls != null && !Array.isArray(delta.tool_calls)) return rejected
    if (delta.content || delta.reasoning_content || delta.reasoning || delta.tool_calls?.length)
      received()
    if (unexpected(delta) || c.finish_reason === 'function_call') return rejected
    content += textOf(delta.content)
    if (allowed) reasoning += textOf(delta.reasoning_content)
    if (delta.tool_calls?.length) {
      const call = delta.tool_calls[0]
      if (
        !allowed ||
        !Array.isArray(delta.tool_calls) ||
        delta.tool_calls.length !== 1 ||
        (call.index ?? 0) !== 0 ||
        (call.id && id && id !== call.id) ||
        (call.type && call.type !== 'function')
      )
        return rejected
      sawTool = true
      id = call.id || id
      type = call.type || type
      const f = call.function ?? {}
      if (typeof (f.name ?? '') !== 'string' || typeof (f.arguments ?? '') !== 'string')
        return rejected
      name += f.name ?? ''
      args += f.arguments ?? ''
      if (!tools.names.some((tool) => tool.startsWith(name)) || args.length > 196736)
        return rejected
    }
    finish = c.finish_reason ?? finish
  }
  ensure(seen && (done || finish), '流提前断开')
  return reply(
    {
      content,
      reasoning_content: reasoning,
      tool_calls: sawTool ? [{ type, id, function: { name, arguments: args } }] : null,
    },
    finish,
    tools,
  )
}
export async function readMultiple(
  res: Response,
  allowedNames: string[],
  maxCalls: number,
  attempt: Usage,
  received: () => void,
  deltaText: (text: string) => void,
): Promise<ModelReply> {
  const allowed = allowedNames.length > 0 && maxCalls > 0
  function finalize(message: Record<string, any>, finish: unknown): ModelReply {
    const text = textOf(message.content)
    const reasoning = textOf(message.reasoning_content) || textOf(message.reasoning)
    if (finish === 'length') return textReply(text, reasoning, true)
    if (finish == null) return invalidReply
    if (unexpected(message) || finish === 'function_call') return rejected
    const calls = message.tool_calls
    if (finish === 'tool_calls' || (calls != null && (!Array.isArray(calls) || calls.length > 0))) {
      if (
        !allowed ||
        finish !== 'tool_calls' ||
        !Array.isArray(calls) ||
        !calls.length ||
        calls.length > maxCalls
      )
        return rejected
      const rawCalls: RawToolCall[] = []
      for (const item of calls) {
        if (
          !item ||
          item.type !== 'function' ||
          typeof item.id !== 'string' ||
          typeof item.function?.name !== 'string' ||
          typeof item.function?.arguments !== 'string'
        )
          return rejected
        rawCalls.push({
          id: item.id,
          wireId: item.id,
          name: item.function.name,
          arguments: item.function.arguments,
        })
      }
      return validateCalls(rawCalls, allowedNames, maxCalls, text, reasoning)
    }
    return finish === 'stop' ? textReply(text, reasoning) : invalidReply
  }
  function complete(data: Record<string, any>) {
    if (
      data.error ||
      !Array.isArray(data.choices) ||
      data.choices.length !== 1 ||
      !data.choices[0]?.message
    )
      return invalidReply
    measure(attempt, data.usage)
    return finalize(data.choices[0].message, data.choices[0].finish_reason)
  }
  if (!res.headers.get('content-type')?.includes('text/event-stream')) {
    received()
    return complete(await res.json())
  }
  let finish: string | null = null
  let content = ''
  let reasoning = ''
  let done = false
  let seen = false
  let fullMessage: Record<string, any> | undefined
  const acc = new Map<number, { type: string; id: string; name: string; arguments: string }>()
  for await (const line of sse(res)) {
    if (line === '[DONE]') {
      done = true
      break
    }
    const data = JSON.parse(line)
    ensure(!data.error, '流错误')
    measure(attempt, data.usage)
    if (data.choices == null || data.choices.length === 0) continue
    if (finish != null || fullMessage) return invalidReply
    const c = data.choices[0]
    ensure(
      Array.isArray(data.choices) && data.choices.length === 1 && (c.index ?? 0) === 0,
      '响应必须只有一项',
    )
    if (c.message) {
      if (seen || c.delta) return invalidReply
      received()
      fullMessage = c.message
      finish = c.finish_reason
      continue
    }
    seen = true
    const delta = c.delta ?? {}
    if (delta.tool_calls != null && !Array.isArray(delta.tool_calls)) return rejected
    if (delta.content || delta.reasoning_content || delta.reasoning || delta.tool_calls?.length)
      received()
    if (unexpected(delta) || c.finish_reason === 'function_call') return rejected
    const fragment = textOf(delta.content)
    if (fragment) deltaText(fragment)
    content += fragment
    reasoning += textOf(delta.reasoning_content) || textOf(delta.reasoning)
    if (delta.tool_calls?.length) {
      if (!allowed) return rejected
      const indices = new Set<number>()
      for (const call of delta.tool_calls) {
        const idx = call.index
        if (!Number.isInteger(idx) || idx < 0 || idx >= maxCalls || indices.has(idx))
          return rejected
        indices.add(idx)
        const cur = acc.get(idx) ?? { type: '', id: '', name: '', arguments: '' }
        if (call.id != null && (typeof call.id !== 'string' || (cur.id && cur.id !== call.id)))
          return rejected
        if (call.type != null && call.type !== 'function') return rejected
        cur.id = call.id ?? cur.id
        cur.type = call.type ?? cur.type
        const f = call.function ?? {}
        if (typeof (f.name ?? '') !== 'string' || typeof (f.arguments ?? '') !== 'string')
          return rejected
        cur.name += f.name ?? ''
        cur.arguments += f.arguments ?? ''
        if (
          (cur.name && !allowedNames.some((tool) => tool.startsWith(cur.name))) ||
          cur.arguments.length > maxArgumentLength
        )
          return rejected
        acc.set(idx, cur)
      }
      if (acc.size > maxCalls) return rejected
    }
    finish = c.finish_reason ?? finish
  }
  if (!done || !finish) return invalidReply
  if (fullMessage) return finalize(fullMessage, finish)
  if ([...acc.keys()].some((idx) => idx >= acc.size)) return rejected
  const toolCalls =
    acc.size > 0
      ? [...acc.entries()]
          .sort((a, b) => a[0] - b[0])
          .map(([, v]) => ({
            type: v.type,
            id: v.id,
            function: { name: v.name, arguments: v.arguments },
          }))
      : null
  return finalize({ content, reasoning_content: reasoning, tool_calls: toolCalls }, finish)
}
