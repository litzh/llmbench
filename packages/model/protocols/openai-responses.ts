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
  const input: unknown[] = [{ type: 'message', role: 'user', content }]
  for (const t of turns) {
    if (Array.isArray(t.raw) && t.raw.length > 0) {
      input.push(...t.raw)
    } else {
      if (t.content)
        input.push({
          type: 'message',
          role: 'assistant',
          content: [{ type: 'output_text', text: t.content }],
        })
      for (const { call } of t.calls) {
        input.push({
          type: 'function_call',
          call_id: call.wireId ?? call.id,
          name: call.name,
          arguments: call.arguments,
        })
      }
    }
    for (const { call, result } of t.calls) {
      input.push({
        type: 'function_call_output',
        call_id: call.wireId ?? call.id,
        output: JSON.stringify(result),
      })
    }
  }
  return input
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
    ...(sys ? { instructions: sys } : {}),
    input: messages,
    stream: o.stream,
    ...(o.effort ? { reasoning: { effort: o.effort } } : {}),
    ...(o.temperature != null ? { temperature: o.temperature } : {}),
    ...(o.maxTokens ? { max_output_tokens: o.maxTokens } : {}),
    ...(tools.length
      ? {
          tools: tools.map((d) => ({
            type: 'function',
            name: d.name,
            description: d.description,
            parameters: d.parameters,
          })),
          tool_choice: allowTools ? 'auto' : 'none',
        }
      : {}),
  }
}

export async function readSingle<T>(
  res: Response,
  tools: ToolProtocol<T>,
  attempt: Usage,
  received: () => void,
): Promise<FinalReply | ToolReply<T>> {
  const allowed = tools.names.length > 0
  function complete(resp: Record<string, any>): FinalReply | ToolReply<T> {
    ensure(!resp.error && Array.isArray(resp.output), '无有效回答')
    setUsage(attempt, resp.usage?.input_tokens, resp.usage?.output_tokens)
    const calls: Record<string, any>[] = []
    let text = ''
    for (const item of resp.output) {
      if (!item || typeof item !== 'object') continue
      if (
        typeof item.type === 'string' &&
        item.type.endsWith('_call') &&
        item.type !== 'function_call'
      )
        return rejected
      if (item.type === 'function_call') calls.push(item)
      else if (item.type === 'message' && Array.isArray(item.content)) {
        for (const part of item.content) {
          if (
            (part?.type === 'output_text' || part?.type === 'text') &&
            typeof part.text === 'string'
          )
            text += part.text
        }
      }
    }
    if (calls.length > 0) {
      if (!allowed || calls.length !== 1 || (resp.status != null && resp.status !== 'completed'))
        return rejected
      const c = calls[0]
      const callId = typeof c.call_id === 'string' && c.call_id ? c.call_id : c.id
      if (
        typeof callId !== 'string' ||
        typeof c.name !== 'string' ||
        typeof c.arguments !== 'string'
      )
        return rejected
      const raw = resp.output.filter((it: any) =>
        ['reasoning', 'message', 'function_call'].includes(it?.type),
      )
      return validateToolCall(
        { id: callId, wireId: callId, name: c.name, arguments: c.arguments },
        tools,
        text,
        '',
        raw,
      )
    }
    if (text.length > 1000000) return { status: 'invalid_response', response: '' }
    if (resp.status === 'incomplete') {
      if (resp.incomplete_details?.reason === 'max_output_tokens')
        return { status: !text.trim() ? 'empty_response' : 'truncated', response: text }
      return { status: 'invalid_response', response: '' }
    }
    if (resp.status != null && resp.status !== 'completed')
      return { status: 'invalid_response', response: '' }
    return { status: !text.trim() ? 'empty_response' : 'ok', response: text }
  }
  if (!res.headers.get('content-type')?.includes('text/event-stream')) {
    received()
    return complete(await res.json())
  }
  let seen = false
  let finalResp: Record<string, any> | null = null
  let text = ''
  let fnCount = 0
  const items = new Map<number, Record<string, any>>()
  for await (const line of sse(res)) {
    if (line === '[DONE]') break
    const ev = JSON.parse(line)
    ensure(ev.type !== 'error' && ev.type !== 'response.failed' && !ev.error, '流错误')
    seen = true
    if (ev.type === 'response.output_text.delta') {
      if (typeof ev.delta === 'string') {
        if (ev.delta) received()
        text += ev.delta
      }
    } else if (
      ev.type === 'response.reasoning_summary_text.delta' ||
      ev.type === 'response.reasoning_text.delta'
    ) {
      received()
    } else if (ev.type === 'response.output_item.added') {
      const item = ev.item
      const idx = typeof ev.output_index === 'number' ? ev.output_index : items.size
      if (
        typeof item?.type === 'string' &&
        item.type.endsWith('_call') &&
        item.type !== 'function_call'
      )
        return rejected
      if (item?.type === 'function_call') {
        received()
        fnCount++
        if (!allowed || fnCount > 1) return rejected
        items.set(idx, {
          ...item,
          arguments: typeof item.arguments === 'string' ? item.arguments : '',
        })
      } else if (item && typeof item === 'object') {
        items.set(idx, structuredClone(item))
      }
    } else if (ev.type === 'response.function_call_arguments.delta') {
      received()
      const idx = typeof ev.output_index === 'number' ? ev.output_index : 0
      const cur = items.get(idx)
      if (!allowed || !cur || cur.type !== 'function_call' || typeof ev.delta !== 'string')
        return rejected
      cur.arguments += ev.delta
      if (cur.arguments.length > 196736) return rejected
    } else if (ev.type === 'response.function_call_arguments.done') {
      const idx = typeof ev.output_index === 'number' ? ev.output_index : 0
      const cur = items.get(idx)
      if (cur?.type === 'function_call' && typeof ev.arguments === 'string')
        cur.arguments = ev.arguments
    } else if (ev.type === 'response.output_item.done') {
      const idx = typeof ev.output_index === 'number' ? ev.output_index : items.size
      if (ev.item && typeof ev.item === 'object') items.set(idx, structuredClone(ev.item))
    } else if (ev.type === 'response.completed' || ev.type === 'response.incomplete') {
      finalResp = ev.response ?? ev
    }
  }
  ensure(seen && finalResp, '流提前断开')
  if (!Array.isArray(finalResp.output)) {
    const reconstructed = [...items.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v)
    finalResp = {
      ...finalResp,
      output:
        reconstructed.length > 0
          ? reconstructed
          : text
            ? [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }]
            : [],
    }
  }
  return complete(finalResp)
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
  function complete(resp: Record<string, any>): ModelReply {
    setUsage(attempt, resp.usage?.input_tokens, resp.usage?.output_tokens)
    const truncated =
      resp.status === 'incomplete' && resp.incomplete_details?.reason === 'max_output_tokens'
    if (resp.error || (!truncated && resp.status !== 'completed')) return invalidReply
    if (!Array.isArray(resp.output)) return truncated ? textReply('', '', true) : invalidReply
    const calls: RawToolCall[] = []
    const itemIds = new Set<string>()
    let text = ''
    let reasoning = ''
    for (const item of resp.output) {
      if (!item || typeof item !== 'object') return invalidReply
      if (!truncated && item.status != null && item.status !== 'completed') return invalidReply
      if (item.id != null) {
        if (typeof item.id !== 'string' || !item.id.trim() || itemIds.has(item.id)) return rejected
        itemIds.add(item.id)
      }
      if (item.type === 'function_call') {
        // The output item id ("fc_…") is not the tool's call_id ("call_…").
        calls.push({
          id: item.call_id,
          wireId: item.call_id,
          name: item.name,
          arguments: item.arguments,
        })
      } else if (item.type === 'reasoning') {
        if (Array.isArray(item.summary)) {
          for (const s of item.summary) if (typeof s?.text === 'string') reasoning += s.text
        } else if (typeof item.text === 'string') {
          reasoning += item.text
        }
      } else if (item.type === 'message' && Array.isArray(item.content)) {
        for (const part of item.content) {
          if (
            (part?.type === 'output_text' || part?.type === 'text') &&
            typeof part.text === 'string'
          )
            text += part.text
          else return invalidReply
        }
      } else return rejected
    }
    if (truncated || !calls.length) return textReply(text, reasoning, truncated)
    return validateCalls(calls, allowedNames, maxCalls, text, reasoning, resp.output)
  }
  if (!res.headers.get('content-type')?.includes('text/event-stream')) {
    received()
    return complete(await res.json())
  }
  let finalResp: Record<string, any> | null = null
  let text = ''
  let fnCount = 0
  const items = new Map<number, Record<string, any>>()
  const finished = new Set<number>()
  function matches(item: Record<string, any>, next: Record<string, any>) {
    return (
      item.type === next?.type &&
      (item.id == null || item.id === next.id) &&
      (item.type !== 'function_call' ||
        (item.call_id === next.call_id &&
          item.name === next.name &&
          (!item.arguments || item.arguments === next.arguments)))
    )
  }
  for await (const line of sse(res)) {
    if (line === '[DONE]') break
    const ev = JSON.parse(line)
    if (finalResp || ev.type === 'error' || ev.type === 'response.failed' || ev.error)
      return invalidReply
    const idx = ev.output_index
    if (idx != null && (!Number.isInteger(idx) || idx < 0)) return invalidReply
    if (ev.type === 'response.output_text.delta') {
      if (typeof ev.delta === 'string') {
        if (ev.delta) {
          received()
          deltaText(ev.delta)
        }
        text += ev.delta
      }
    } else if (
      ev.type === 'response.reasoning_summary_text.delta' ||
      ev.type === 'response.reasoning_text.delta'
    ) {
      received()
    } else if (ev.type === 'response.output_item.added') {
      const item = ev.item
      if (idx == null || items.has(idx) || !item?.type) return invalidReply
      if (item?.type === 'function_call') {
        received()
        fnCount++
        if (!allowed || fnCount > maxCalls) return rejected
        if (item.arguments != null && typeof item.arguments !== 'string') return rejected
        item.arguments ??= ''
      }
      items.set(idx, item)
    } else if (
      ev.type === 'response.function_call_arguments.delta' ||
      ev.type === 'response.function_call_arguments.done'
    ) {
      received()
      const cur = items.get(idx)
      if (
        !allowed ||
        cur?.type !== 'function_call' ||
        finished.has(idx) ||
        (ev.item_id != null && cur.id !== ev.item_id)
      )
        return rejected
      if (ev.type === 'response.function_call_arguments.delta') {
        if (typeof ev.delta !== 'string') return rejected
        cur.arguments += ev.delta
      } else {
        if (typeof ev.arguments !== 'string' || (cur.arguments && cur.arguments !== ev.arguments))
          return rejected
        cur.arguments = ev.arguments
      }
      if (cur.arguments.length > maxArgumentLength) return rejected
    } else if (ev.type === 'response.output_item.done') {
      const cur = items.get(idx)
      if (idx == null || finished.has(idx) || !ev.item?.type || (cur && !matches(cur, ev.item)))
        return invalidReply
      items.set(idx, ev.item)
      finished.add(idx)
    } else if (ev.type === 'response.completed' || ev.type === 'response.incomplete') {
      const status = ev.type === 'response.completed' ? 'completed' : 'incomplete'
      const response = ev.response ?? ev
      if (response.status && response.status !== status) return invalidReply
      finalResp = { ...response, status }
    }
  }
  if (!finalResp) return invalidReply
  if (finalResp.status === 'incomplete') return complete(finalResp)
  if (Array.isArray(finalResp.output)) {
    for (const [idx, item] of items) {
      if (!matches(item, finalResp.output[idx])) return invalidReply
    }
  } else {
    if (
      finalResp.output != null ||
      finished.size !== items.size ||
      [...items.keys()].some((i) => i >= items.size)
    )
      return invalidReply
    const reconstructed = [...items.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v)
    finalResp = {
      ...finalResp,
      output:
        reconstructed.length > 0
          ? reconstructed
          : text
            ? [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }]
            : [],
    }
  }
  return complete(finalResp)
}
