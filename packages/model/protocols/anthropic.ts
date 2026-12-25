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
  validateToolCall,
  rejected,
  maxArgumentLength,
  textReply,
  invalidReply,
  validateCalls,
} from '../replies.ts'

export function messagesFor(content: unknown, turns: ModelTurn[]): unknown[] {
  const messages: unknown[] = [{ role: 'user', content }]
  for (const t of turns) {
    if (Array.isArray(t.raw) && t.raw.length > 0) {
      messages.push({ role: 'assistant', content: t.raw })
    } else {
      const blocks: unknown[] = []
      if (t.content) blocks.push({ type: 'text', text: t.content })
      for (const { call } of t.calls) {
        blocks.push({
          type: 'tool_use',
          id: call.wireId ?? call.id,
          name: call.name,
          input: JSON.parse(call.arguments),
        })
      }
      messages.push({ role: 'assistant', content: blocks })
    }
    messages.push({
      role: 'user',
      content: t.calls.map(({ call, result }) => ({
        type: 'tool_result',
        tool_use_id: call.wireId ?? call.id,
        content: JSON.stringify(result),
      })),
    })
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
  return {
    model: o.model,
    max_tokens: o.maxTokens || 16384,
    ...(sys ? { system: sys } : {}),
    messages,
    stream: o.stream,
    ...(o.temperature != null ? { temperature: o.temperature } : {}),
    ...(o.thinking === 'enabled'
      ? { thinking: { type: 'adaptive' } }
      : o.thinking === 'disabled'
        ? { thinking: { type: 'disabled' } }
        : {}),
    ...(o.effort ? { output_config: { effort: o.effort } } : {}),
    ...(tools.length
      ? {
          tools: tools.map((d) => ({
            name: d.name,
            description: d.description,
            input_schema: d.parameters,
          })),
          tool_choice: allowTools ? { type: 'auto' } : { type: 'none' },
        }
      : {}),
  }
}

function measureAnthropic(record: Usage, u?: Record<string, unknown>) {
  if (!u) return
  if (
    typeof u.input_tokens === 'number' &&
    Number.isSafeInteger(u.input_tokens) &&
    u.input_tokens >= 0
  ) {
    const cacheCreate =
      typeof u.cache_creation_input_tokens === 'number' &&
      Number.isSafeInteger(u.cache_creation_input_tokens) &&
      u.cache_creation_input_tokens >= 0
        ? u.cache_creation_input_tokens
        : 0
    const cacheRead =
      typeof u.cache_read_input_tokens === 'number' &&
      Number.isSafeInteger(u.cache_read_input_tokens) &&
      u.cache_read_input_tokens >= 0
        ? u.cache_read_input_tokens
        : 0
    setUsage(record, u.input_tokens + cacheCreate + cacheRead, undefined)
  }
  setUsage(record, undefined, u.output_tokens)
}
export async function readSingle<T>(
  res: Response,
  tools: ToolProtocol<T>,
  attempt: Usage,
  received: () => void,
): Promise<FinalReply | ToolReply<T>> {
  const allowed = tools.names.length > 0
  function complete(
    blocks: Record<string, any>[],
    stopReason: string | null,
  ): FinalReply | ToolReply<T> {
    if (blocks.some((b) => b?.type === 'server_tool_use' || b?.type === 'mcp_tool_use'))
      return rejected
    const toolUses = blocks.filter((b) => b?.type === 'tool_use')
    const text = blocks
      .filter((b) => b?.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text)
      .join('')
    const reasoning = blocks
      .filter((b) => b?.type === 'thinking' && typeof b.thinking === 'string')
      .map((b) => b.thinking)
      .join('')
    if (stopReason === 'tool_use' || toolUses.length > 0) {
      if (!allowed || stopReason !== 'tool_use' || toolUses.length !== 1) return rejected
      const tu = toolUses[0]
      if (typeof tu.id !== 'string' || typeof tu.name !== 'string') return rejected
      let rawArgs: string
      let parsedInput: unknown
      if (typeof tu._rawJson === 'string' && tu._rawJson.length > 0) {
        rawArgs = tu._rawJson
        try {
          parsedInput = JSON.parse(rawArgs)
        } catch {
          return rejected
        }
      } else {
        parsedInput = tu.input ?? {}
        if (!parsedInput || typeof parsedInput !== 'object' || Array.isArray(parsedInput))
          return rejected
        rawArgs = JSON.stringify(parsedInput)
      }
      const cleanBlocks = blocks.map((b) => {
        if (b?.type !== 'tool_use') return b
        const copy: Record<string, any> = { ...b, input: parsedInput }
        delete copy._rawJson
        return copy
      })
      return validateToolCall(
        { id: tu.id, wireId: tu.id, name: tu.name, arguments: rawArgs },
        tools,
        text,
        reasoning,
        cleanBlocks,
      )
    }
    if (text.length > 1000000) return { status: 'invalid_response', response: '' }
    if (stopReason === 'max_tokens' || stopReason === 'model_context_window_exceeded')
      return { status: !text.trim() ? 'empty_response' : 'truncated', response: text }
    if (stopReason != null && stopReason !== 'end_turn' && stopReason !== 'stop_sequence')
      return { status: 'invalid_response', response: '' }
    return { status: !text.trim() ? 'empty_response' : 'ok', response: text }
  }
  if (!res.headers.get('content-type')?.includes('text/event-stream')) {
    received()
    const data = await res.json()
    ensure(!data.error && data.type !== 'error' && Array.isArray(data.content), '无有效回答')
    measureAnthropic(attempt, data.usage)
    return complete(data.content, data.stop_reason ?? null)
  }
  const blocks = new Map<number, Record<string, any>>()
  let stopReason: string | null = null
  let seen = false
  let done = false
  let toolCount = 0
  for await (const line of sse(res)) {
    const ev = JSON.parse(line)
    ensure(ev.type !== 'error' && !ev.error, '流错误')
    if (ev.type === 'ping') continue
    seen = true
    if (ev.type === 'message_start') {
      measureAnthropic(attempt, ev.message?.usage)
    } else if (ev.type === 'content_block_start') {
      const idx = typeof ev.index === 'number' ? ev.index : blocks.size
      const b = structuredClone(ev.content_block ?? {})
      if (b.type === 'server_tool_use' || b.type === 'mcp_tool_use') return rejected
      if (b.type === 'tool_use') {
        received()
        toolCount++
        if (!allowed || toolCount > 1) return rejected
        if (typeof b.name === 'string' && !tools.names.includes(b.name)) return rejected
        b._rawJson = ''
      } else if (b.text || b.thinking || b.data) {
        received()
      }
      blocks.set(idx, b)
    } else if (ev.type === 'content_block_delta') {
      const b = blocks.get(typeof ev.index === 'number' ? ev.index : 0)
      const d = ev.delta ?? {}
      if (!b) continue
      if (d.type === 'text_delta' && typeof d.text === 'string') {
        if (d.text) received()
        b.text = (b.text ?? '') + d.text
      } else if (d.type === 'thinking_delta' && typeof d.thinking === 'string') {
        if (d.thinking) received()
        b.thinking = (b.thinking ?? '') + d.thinking
      } else if (d.type === 'signature_delta' && typeof d.signature === 'string') {
        b.signature = (b.signature ?? '') + d.signature
      } else if (d.type === 'input_json_delta' && typeof d.partial_json === 'string') {
        if (!allowed || b.type !== 'tool_use') return rejected
        if (d.partial_json) received()
        b._rawJson = (b._rawJson ?? '') + d.partial_json
        if (b._rawJson.length > 196736) return rejected
      }
    } else if (ev.type === 'message_delta') {
      measureAnthropic(attempt, ev.usage)
      if (ev.delta?.stop_reason) stopReason = ev.delta.stop_reason
    } else if (ev.type === 'message_stop') {
      done = true
      break
    }
  }
  ensure(seen && (done || stopReason), '流提前断开')
  const ordered = [...blocks.entries()].sort((a, b) => a[0] - b[0]).map(([, b]) => b)
  return complete(ordered, stopReason)
}
export async function readMultiple(
  res: Response,
  allowedNames: string[],
  maxCalls: number,
  attempt: Usage,
  received: () => void,
  deltaText: (text: string) => void,
): Promise<ModelReply> {
  function complete(blocks: Record<string, any>[], stopReason: string | null): ModelReply {
    const text = blocks
      .filter((b) => b?.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text)
      .join('')
    const reasoning = blocks
      .filter((b) => b?.type === 'thinking' && typeof b.thinking === 'string')
      .map((b) => b.thinking)
      .join('')
    if (stopReason === 'max_tokens' || stopReason === 'model_context_window_exceeded')
      return textReply(text, reasoning, true)
    if (!stopReason) return invalidReply
    const calls: RawToolCall[] = []
    for (const b of blocks) {
      if (b?.type === 'tool_use') {
        if (!b.input || typeof b.input !== 'object' || Array.isArray(b.input)) return rejected
        calls.push({ id: b.id, wireId: b.id, name: b.name, arguments: JSON.stringify(b.input) })
      } else if (!['text', 'thinking', 'redacted_thinking'].includes(b?.type)) {
        return rejected
      }
    }
    if (stopReason === 'tool_use')
      return validateCalls(calls, allowedNames, maxCalls, text, reasoning, blocks)
    if (calls.length) return rejected
    if (stopReason !== 'end_turn' && stopReason !== 'stop_sequence') return invalidReply
    return textReply(text, reasoning)
  }
  if (!res.headers.get('content-type')?.includes('text/event-stream')) {
    received()
    const data = await res.json()
    ensure(!data.error && data.type !== 'error' && Array.isArray(data.content), '无有效回答')
    measureAnthropic(attempt, data.usage)
    return complete(data.content, data.stop_reason ?? null)
  }
  const blocks: Record<string, any>[] = []
  let active: Record<string, any> | null = null
  const inputs = new Map<number, string>()
  let stopReason: string | null = null
  let started = false
  let toolCount = 0
  for await (const line of sse(res)) {
    const ev = JSON.parse(line)
    if (ev.type === 'error' || ev.error) return invalidReply
    if (ev.type === 'ping') continue
    if (ev.type === 'message_stop') {
      if (!stopReason || active) return invalidReply
      return complete(blocks, stopReason)
    }
    if (stopReason) return invalidReply
    if (ev.type === 'message_start') {
      if (started || blocks.length || active) return invalidReply
      started = true
      measureAnthropic(attempt, ev.message?.usage)
    } else if (ev.type === 'content_block_start') {
      if (active || ev.index !== blocks.length || !ev.content_block?.type) return invalidReply
      const b = ev.content_block
      if (b.type === 'tool_use') {
        received()
        toolCount++
        if (!allowedNames.includes(b.name) || toolCount > maxCalls) return rejected
      } else if (b.text || b.thinking || b.data) {
        received()
        if (b.type === 'text' && typeof b.text === 'string') deltaText(b.text)
      }
      active = b
    } else if (ev.type === 'content_block_delta') {
      if (!active || ev.index !== blocks.length) return invalidReply
      const d = ev.delta ?? {}
      if (d.type === 'text_delta' && active.type === 'text' && typeof d.text === 'string') {
        if (d.text) {
          received()
          deltaText(d.text)
        }
        active.text = (active.text ?? '') + d.text
      } else if (
        d.type === 'thinking_delta' &&
        active.type === 'thinking' &&
        typeof d.thinking === 'string'
      ) {
        if (d.thinking) received()
        active.thinking = (active.thinking ?? '') + d.thinking
      } else if (
        d.type === 'signature_delta' &&
        active.type === 'thinking' &&
        typeof d.signature === 'string'
      ) {
        active.signature = (active.signature ?? '') + d.signature
      } else if (
        d.type === 'input_json_delta' &&
        active.type === 'tool_use' &&
        typeof d.partial_json === 'string'
      ) {
        if (d.partial_json) received()
        const inputJson = (inputs.get(ev.index) ?? '') + d.partial_json
        if (inputJson.length > maxArgumentLength) return rejected
        inputs.set(ev.index, inputJson)
      } else return invalidReply
    } else if (ev.type === 'content_block_stop') {
      if (!active || ev.index !== blocks.length) return invalidReply
      blocks.push(active)
      active = null
    } else if (ev.type === 'message_delta') {
      if (active) return invalidReply
      measureAnthropic(attempt, ev.usage)
      stopReason = ev.delta?.stop_reason ?? null
      // A truncated tool can end in the middle of a JSON value. Check the stop reason first.
      if (stopReason === 'tool_use') {
        for (const [i, json] of inputs) if (json) blocks[i].input = JSON.parse(json)
      }
    }
  }
  return invalidReply
}
