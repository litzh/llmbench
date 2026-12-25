import {
  ensure,
  requestUrl,
  type ApiProtocol,
  type Options,
  type Attempt,
  type Event,
} from './types.ts'
import type { TaskContent } from './harness/types.ts'

export interface ToolCall {
  id: string
  answer: string | null
}
export interface ToolDefinition {
  name: string
  description: string
  parameters: Record<string, unknown>
}
export interface RawToolCall {
  id: string
  wireId?: string
  name: string
  arguments: string
}
export interface Turn {
  call: RawToolCall
  result: unknown
  reasoning?: string
  content?: string
  raw?: unknown
}
export interface PreparedRequest {
  /** Previous chat rows, excluding any system message. Never sent to the provider. */
  chatRows?: number
  api: ApiProtocol
  model: string
  stream: boolean
  body: Record<string, any>
  allow: boolean
}
type FinalReply = {
  status: 'ok' | 'empty_response' | 'truncated' | 'tool_call' | 'invalid_response'
  response: string
}
export type Reply =
  | FinalReply
  | {
      status: 'checkpoint'
      call: ToolCall
      reasoning: string
      content: string
      raw?: unknown
      wireId?: string
    }
export class RequestError extends Error {
  code: number
  delay: number
  constructor(code: number, delay = 0) {
    super('HTTP ' + code)
    this.code = code
    this.delay = delay
  }
}
const checkpointTool: ToolDefinition = {
  name: 'checkpoint',
  description: '查询本题剩余秒数，也可暂存一个完整候选答案。不判断对错。',
  parameters: {
    type: 'object',
    properties: {
      answer: {
        type: ['string', 'null'],
        maxLength: 32768,
        description: '省略或 null 时保留原候选。',
      },
    },
    additionalProperties: false,
  },
}
export function feedback(t: number, timeout: number, saved: string | null, count: number) {
  const f = t / timeout
  const status =
    f >= 0.95 || count >= 8 ? 'urgent' : f >= 0.8 ? 'warning' : f >= 0.5 ? 'reminder' : 'normal'
  return {
    elapsed_seconds: t,
    remaining_seconds: Math.max(0, timeout - t),
    saved_answer: saved,
    status,
    message:
      status === 'urgent'
        ? '立即交卷，不能再调用工具。'
        : status === 'warning'
          ? '请尽快提交最终答案。'
          : status === 'reminder'
            ? '时间已过半，请尽快验证并交卷。'
            : saved
              ? '已暂存，请继续验证。'
              : '请尽早暂存初步判断。',
  }
}
export function checkpointPrompt(prompt: string, timeout: number) {
  return `本题总限时 ${timeout} 秒，所有轮次共用，不重置。仅允许调用 checkpoint，每轮最多一次，合计最多 8 次。禁止使用其他工具。
请尽早用 checkpoint(answer=当前完整候选答案) 暂存初步判断，再验证。长时间推理时请主动检查时间，改答案时再次暂存。checkpoint() 只查时间。工具不判断对错。紧急时立即按题目原格式提交最终答案，正常提交始终优先。超时仅使用最后一个格式有效的候选答案。

${prompt}`
}
export function parseTool(calls: unknown): ToolCall | null {
  if (!Array.isArray(calls) || calls.length !== 1) return null
  const c = calls[0],
    raw = c?.function?.arguments
  if (
    c?.type !== 'function' ||
    c.function?.name !== 'checkpoint' ||
    typeof c.id !== 'string' ||
    !c.id.trim() ||
    c.id.length > 256 ||
    typeof raw !== 'string' ||
    raw.length > 196736
  )
    return null
  // Deliberately admit just one property, including before JSON.parse can discard duplicate keys.
  if (!/^\s*\{\s*(?:"answer"\s*:\s*(?:null|"(?:[^"\\]|\\.)*")\s*)?\}\s*$/u.test(raw)) return null
  try {
    const answer = JSON.parse(raw).answer ?? null
    if (answer !== null && (!answer.trim() || answer.length > 32768 || /[\uD800-\uDFFF]/u.test(answer)))
      return null
    return { id: c.id, answer }
  } catch {
    return null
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
const rejected: FinalReply = { status: 'tool_call', response: '' }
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
export interface ToolProtocol<T> {
  names: string[]
  parse: (calls: unknown) => T | null
}
export type ToolReply<T> = {
  status: 'function'
  call: T
  rawCall: RawToolCall
  reasoning: string
  content: string
  raw?: unknown
}
function validateToolCall<T>(
  rawCall: RawToolCall,
  tools: ToolProtocol<T>,
  content: string,
  reasoning = '',
  raw?: unknown,
): FinalReply | ToolReply<T> {
  if (!tools.names.length) return rejected
  const parsed = tools.parse([
    {
      type: 'function',
      id: rawCall.id,
      function: { name: rawCall.name, arguments: rawCall.arguments },
    },
  ])
  if (!parsed) return rejected
  return { status: 'function', call: parsed, rawCall, reasoning, content, ...(raw ? { raw } : {}) }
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
function setUsage(record: Attempt, input?: unknown, output?: unknown) {
  if (typeof input === 'number' && Number.isSafeInteger(input) && input >= 0) record.input = input
  if (typeof output === 'number' && Number.isSafeInteger(output) && output >= 0)
    record.output = output
}
function measure(record: Attempt, usage?: Record<string, unknown>) {
  if (!usage) return
  setUsage(record, usage.prompt_tokens, usage.completion_tokens)
}
function measureGemini(record: Attempt, meta?: Record<string, unknown>) {
  if (!meta) return
  const cand = meta.candidatesTokenCount
  const thought = meta.thoughtsTokenCount
  const hasCand = typeof cand === 'number' && Number.isSafeInteger(cand) && cand >= 0
  const hasThought = typeof thought === 'number' && Number.isSafeInteger(thought) && thought >= 0
  const output =
    hasCand || hasThought ? (hasCand ? cand : 0) + (hasThought ? thought : 0) : undefined
  setUsage(record, meta.promptTokenCount, output)
}
function measureAnthropic(record: Attempt, u?: Record<string, unknown>) {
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
function parseDataUrl(image: string) {
  const m = image.match(/^data:([^;]+);base64,(.+)$/)
  ensure(m, '无效的图片数据')
  return { mediaType: m[1], data: m[2] }
}
async function* sse(response: Response) {
  const reader = response.body!.getReader(),
    decode = new TextDecoder()
  let pending = '',
    n = 0
  try {
    while (true) {
      const next = await reader.read()
      n += next.value?.length ?? 0
      ensure(n < 32 * 1024 * 1024, '流过长')
      pending += decode.decode(next.value, { stream: !next.done })
      const lines = pending.split(/\r?\n/)
      pending = next.done ? '' : lines.pop()!
      for (const line of lines)
        if (line.startsWith('data:') && line.slice(5).trim()) yield line.slice(5).trim()
      if (next.done) return
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}
export async function readChat(
  res: Response,
  allowed: boolean,
  attempt: Attempt,
  received: () => void,
): Promise<Reply> {
  const reply = await readCompletion(
    res,
    { names: allowed ? ['checkpoint'] : [], parse: parseTool },
    attempt,
    received,
  )
  return reply.status === 'function'
    ? {
        status: 'checkpoint',
        call: reply.call,
        reasoning: reply.reasoning,
        content: reply.content,
        ...(reply.raw ? { raw: reply.raw } : {}),
        ...(reply.rawCall.wireId ? { wireId: reply.rawCall.wireId } : {}),
      }
    : reply
}
export async function readCompletion<T>(
  res: Response,
  tools: ToolProtocol<T>,
  attempt: Attempt,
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
      if (!tools.names.some((tool) => tool.startsWith(name)) || args.length > 196736) return rejected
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
async function readResponses<T>(
  res: Response,
  tools: ToolProtocol<T>,
  attempt: Attempt,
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
      if (typeof item.type === 'string' && item.type.endsWith('_call') && item.type !== 'function_call')
        return rejected
      if (item.type === 'function_call') calls.push(item)
      else if (item.type === 'message' && Array.isArray(item.content)) {
        for (const part of item.content) {
          if ((part?.type === 'output_text' || part?.type === 'text') && typeof part.text === 'string')
            text += part.text
        }
      }
    }
    if (calls.length > 0) {
      if (!allowed || calls.length !== 1 || (resp.status != null && resp.status !== 'completed'))
        return rejected
      const c = calls[0]
      const callId = typeof c.call_id === 'string' && c.call_id ? c.call_id : c.id
      if (typeof callId !== 'string' || typeof c.name !== 'string' || typeof c.arguments !== 'string')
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
      if (typeof item?.type === 'string' && item.type.endsWith('_call') && item.type !== 'function_call')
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
function appendGeminiParts(acc: Record<string, any>[], incoming: Record<string, any>[]) {
  const plain = (p: Record<string, any>) =>
    typeof p.text === 'string' &&
    !p.functionCall &&
    !p.thoughtSignature &&
    Object.keys(p).every((k) => k === 'text' || k === 'thought')
  for (const part of incoming) {
    if (!part || typeof part !== 'object') continue
    const prev = acc.at(-1)
    if (prev && plain(prev) && plain(part) && Boolean(prev.thought) === Boolean(part.thought)) {
      prev.text += part.text
    } else {
      acc.push(structuredClone(part))
    }
  }
}
async function readGemini<T>(
  res: Response,
  tools: ToolProtocol<T>,
  attempt: Attempt,
  received: () => void,
): Promise<FinalReply | ToolReply<T>> {
  const allowed = tools.names.length > 0
  function complete(parts: Record<string, any>[], finishReason: string | null): FinalReply | ToolReply<T> {
    const calls = parts.filter((p) => p?.functionCall)
    const text = parts
      .filter((p) => typeof p?.text === 'string' && !p.thought)
      .map((p) => p.text)
      .join('')
    const reasoning = parts
      .filter((p) => typeof p?.text === 'string' && p.thought)
      .map((p) => p.text)
      .join('')
    if (calls.length > 0) {
      if (!allowed || calls.length !== 1) return rejected
      const fc = calls[0].functionCall
      if (typeof fc?.name !== 'string') return rejected
      const argsObj = fc.args ?? {}
      if (!argsObj || typeof argsObj !== 'object' || Array.isArray(argsObj)) return rejected
      const wireId = typeof fc.id === 'string' && fc.id.trim() ? fc.id : undefined
      const id = wireId ?? 'gemini_' + crypto.randomUUID()
      return validateToolCall(
        { id, wireId, name: fc.name, arguments: JSON.stringify(argsObj) },
        tools,
        text,
        reasoning,
        parts,
      )
    }
    if (text.length > 1000000) return { status: 'invalid_response', response: '' }
    if (finishReason != null && finishReason !== 'STOP' && finishReason !== 'MAX_TOKENS')
      return { status: 'invalid_response', response: '' }
    return {
      status: !text.trim() ? 'empty_response' : finishReason === 'MAX_TOKENS' ? 'truncated' : 'ok',
      response: text,
    }
  }
  if (!res.headers.get('content-type')?.includes('text/event-stream')) {
    received()
    const data = await res.json()
    ensure(!data.error && Array.isArray(data.candidates) && data.candidates.length === 1, '无有效回答')
    measureGemini(attempt, data.usageMetadata)
    const c = data.candidates[0]
    const parts = Array.isArray(c?.content?.parts) ? c.content.parts : []
    return complete(parts, c?.finishReason ?? null)
  }
  const parts: Record<string, any>[] = []
  let finish: string | null = null
  let seen = false
  for await (const line of sse(res)) {
    if (line === '[DONE]') break
    const data = JSON.parse(line)
    ensure(!data.error, '流错误')
    measureGemini(attempt, data.usageMetadata)
    if (!data.candidates?.length) continue
    ensure(data.candidates.length === 1, '响应必须只有一项')
    seen = true
    const c = data.candidates[0]
    const chunkParts = Array.isArray(c?.content?.parts) ? c.content.parts : []
    if (chunkParts.some((p: any) => p?.text || p?.functionCall)) received()
    appendGeminiParts(parts, chunkParts)
    const fnCount = parts.filter((p) => p?.functionCall).length
    if (fnCount > 0 && (!allowed || fnCount > 1)) return rejected
    if (c?.finishReason) finish = c.finishReason
  }
  ensure(seen && finish, '流提前断开')
  return complete(parts, finish)
}
async function readAnthropic<T>(
  res: Response,
  tools: ToolProtocol<T>,
  attempt: Attempt,
  received: () => void,
): Promise<FinalReply | ToolReply<T>> {
  const allowed = tools.names.length > 0
  function complete(blocks: Record<string, any>[], stopReason: string | null): FinalReply | ToolReply<T> {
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
export function buildTurnRequest(
  o: Options,
  prompt: string,
  image: string | undefined,
  turns: Turn[],
  tools: ToolDefinition[],
  allowTools: boolean,
): PreparedRequest {
  const api = o.api
  if (api === 'openai-responses') {
    const input: unknown[] = [
      {
        type: 'message',
        role: 'user',
        content: image
          ? [
              { type: 'input_text', text: prompt },
              { type: 'input_image', image_url: image },
            ]
          : prompt,
      },
    ]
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
        input.push({
          type: 'function_call',
          call_id: t.call.wireId ?? t.call.id,
          name: t.call.name,
          arguments: t.call.arguments,
        })
      }
      input.push({
        type: 'function_call_output',
        call_id: t.call.wireId ?? t.call.id,
        output: JSON.stringify(t.result),
      })
    }
    const body = {
      model: o.model,
      input,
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
    return { api, model: o.model, stream: o.stream, body, allow: allowTools }
  }
  if (api === 'gemini') {
    const firstParts: unknown[] = [{ text: prompt }]
    if (image) {
      const { mediaType, data } = parseDataUrl(image)
      firstParts.push({ inlineData: { mimeType: mediaType, data } })
    }
    const contents: unknown[] = [{ role: 'user', parts: firstParts }]
    for (const t of turns) {
      if (Array.isArray(t.raw) && t.raw.length > 0) {
        contents.push({ role: 'model', parts: t.raw })
      } else {
        const parts: unknown[] = []
        if (t.content) parts.push({ text: t.content })
        parts.push({
          functionCall: {
            ...(t.call.wireId ? { id: t.call.wireId } : {}),
            name: t.call.name,
            args: JSON.parse(t.call.arguments),
          },
        })
        contents.push({ role: 'model', parts })
      }
      contents.push({
        role: 'user',
        parts: [
          {
            functionResponse: {
              ...(t.call.wireId ? { id: t.call.wireId } : {}),
              name: t.call.name,
              response: t.result,
            },
          },
        ],
      })
    }
    const thinkingConfig = o.effort
      ? { thinkingLevel: o.effort }
      : o.thinking === 'disabled'
        ? { thinkingBudget: 0 }
        : o.thinking === 'enabled'
          ? { thinkingBudget: -1 }
          : undefined
    const generationConfig: Record<string, unknown> = {
      ...(o.temperature != null ? { temperature: o.temperature } : {}),
      ...(o.maxTokens ? { maxOutputTokens: o.maxTokens } : {}),
      ...(thinkingConfig ? { thinkingConfig } : {}),
    }
    const body = {
      contents,
      ...(Object.keys(generationConfig).length ? { generationConfig } : {}),
      ...(tools.length
        ? {
            tools: [
              {
                functionDeclarations: tools.map((d) => ({
                  name: d.name,
                  description: d.description,
                  parametersJsonSchema: d.parameters,
                })),
              },
            ],
            toolConfig: {
              functionCallingConfig: {
                mode: allowTools ? 'AUTO' : 'NONE',
              },
            },
          }
        : {}),
    }
    return { api, model: o.model, stream: o.stream, body, allow: allowTools }
  }
  if (api === 'anthropic') {
    const content = image
      ? (() => {
          const { mediaType, data } = parseDataUrl(image)
          return [
            { type: 'text', text: prompt },
            { type: 'image', source: { type: 'base64', media_type: mediaType, data } },
          ]
        })()
      : prompt
    const messages: unknown[] = [{ role: 'user', content }]
    for (const t of turns) {
      if (Array.isArray(t.raw) && t.raw.length > 0) {
        messages.push({ role: 'assistant', content: t.raw })
      } else {
        const blocks: unknown[] = []
        if (t.content) blocks.push({ type: 'text', text: t.content })
        blocks.push({
          type: 'tool_use',
          id: t.call.id,
          name: t.call.name,
          input: JSON.parse(t.call.arguments),
        })
        messages.push({ role: 'assistant', content: blocks })
      }
      messages.push({
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: t.call.id,
            content: JSON.stringify(t.result),
          },
        ],
      })
    }
    const body = {
      model: o.model,
      max_tokens: o.maxTokens || 16384,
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
    return { api, model: o.model, stream: o.stream, body, allow: allowTools }
  }
  const content = image
    ? [
        { type: 'text', text: prompt },
        { type: 'image_url', image_url: { url: image } },
      ]
    : prompt
  const messages: unknown[] = [{ role: 'user', content }]
  for (const t of turns) {
    messages.push(
      {
        role: 'assistant',
        content: t.content || null,
        ...(t.reasoning ? { reasoning_content: t.reasoning } : {}),
        tool_calls: [
          {
            type: 'function',
            id: t.call.id,
            function: {
              name: t.call.name,
              arguments: t.call.arguments,
            },
          },
        ],
      },
      { role: 'tool', tool_call_id: t.call.id, content: JSON.stringify(t.result) },
    )
  }
  const body = {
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
  return { api, model: o.model, stream: o.stream, body, allow: allowTools }
}
export type History = {
  id: string
  wireId?: string
  event: Event
  reasoning?: string
  content?: string
  raw?: unknown
}
export function payload(o: Options, prompt: string, image: string | undefined, history: History[]) {
  const cp = o.protocol === 'checkpoint',
    text = cp ? checkpointPrompt(prompt, o.timeout) : prompt
  const turns: Turn[] = []
  let saved: string | null = null,
    allow = cp
  for (const [i, h] of history.entries()) {
    const { answer, elapsed_seconds } = h.event
    saved = answer ?? saved
    const result = feedback(elapsed_seconds, o.timeout, saved, i + 1)
    allow = result.status !== 'urgent'
    turns.push({
      call: {
        id: h.id,
        wireId: h.wireId,
        name: 'checkpoint',
        arguments: JSON.stringify(answer == null ? {} : { answer }),
      },
      result,
      reasoning: h.reasoning,
      content: h.content,
      raw: h.raw,
    })
  }
  return buildTurnRequest(o, text, image, turns, cp ? [checkpointTool] : [], allow)
}
export async function requestTurn<T>(
  url: string,
  key: string,
  prepared: PreparedRequest,
  tools: ToolProtocol<T>,
  signal: AbortSignal,
  attempt: Attempt,
  received: () => void,
  send: typeof fetch = fetch,
): Promise<FinalReply | ToolReply<T>> {
  const res = await postProvider(
    url,
    prepared.api,
    prepared.model,
    prepared.stream,
    key,
    prepared.body,
    signal,
    send,
  )
  if (prepared.api === 'openai-responses') return readResponses(res, tools, attempt, received)
  if (prepared.api === 'gemini') return readGemini(res, tools, attempt, received)
  if (prepared.api === 'anthropic') return readAnthropic(res, tools, attempt, received)
  return readCompletion(res, tools, attempt, received)
}
export async function request(
  url: string,
  key: string,
  prepared: ReturnType<typeof payload>,
  signal: AbortSignal,
  attempt: Attempt,
  received: () => void,
  send: typeof fetch,
): Promise<Reply> {
  const result = await requestTurn(
    url,
    key,
    prepared,
    { names: prepared.allow ? ['checkpoint'] : [], parse: parseTool },
    signal,
    attempt,
    received,
    send,
  )
  const clean = (s: string) => (key ? s.replaceAll(key, '[REDACTED]') : s)
  if (result.status === 'function') {
    if (result.call.answer != null) result.call.answer = clean(result.call.answer)
    return {
      status: 'checkpoint',
      call: result.call,
      reasoning: result.reasoning,
      content: result.content,
      ...(result.raw ? { raw: result.raw } : {}),
      ...(result.rawCall.wireId ? { wireId: result.rawCall.wireId } : {}),
    }
  }
  result.response = clean(result.response)
  return result
}
export async function postProvider(
  url: string,
  api: ApiProtocol,
  model: string,
  stream: boolean,
  key: string,
  body: unknown,
  signal: AbortSignal,
  send: typeof fetch,
) {
  const target = requestUrl(url, api, model, stream)
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (api === 'anthropic') {
    headers['anthropic-version'] = '2023-06-01'
    headers['anthropic-dangerous-direct-browser-access'] = 'true'
    if (key) headers['x-api-key'] = key
  } else if (api === 'gemini') {
    if (key) headers['x-goog-api-key'] = key
  } else {
    if (key) headers['Authorization'] = 'Bearer ' + key
  }
  const res = await send(target, {
    method: 'POST',
    headers,
    referrerPolicy: 'no-referrer',
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    body: JSON.stringify(body),
    signal,
  })
  if (!res.ok) {
    await res.body?.cancel().catch(() => {})
    throw new RequestError(res.status, Math.min(60, Number(res.headers.get('Retry-After')) || 0))
  }
  return res
}
export async function postChat(
  url: string,
  key: string,
  body: unknown,
  signal: AbortSignal,
  send: typeof fetch,
) {
  return postProvider(url, 'openai-chat', '', false, key, body, signal, send)
}

export interface HarnessTurnCall {
  call: RawToolCall
  result: unknown
}
export interface HarnessTurn {
  calls: HarnessTurnCall[]
  reasoning?: string
  content?: string
  raw?: unknown
}
/** A completed public user/assistant exchange, portable between providers. */
export interface ChatExchange {
  content: TaskContent[]
  turns: Pick<HarnessTurn, 'content' | 'calls'>[]
  response: string
}

export type HarnessReply =
  | (FinalReply & { reasoning?: string })
  | {
      status: 'tool_calls'
      calls: RawToolCall[]
      reasoning: string
      content: string
      raw?: unknown
    }

const harnessRejected: HarnessReply = { status: 'tool_call', response: '' }
const invalidHarnessReply: HarnessReply = { status: 'invalid_response', response: '' }
const maxArgumentLength = 196736

function harnessText(text: string, reasoning: string, truncated = false): HarnessReply {
  if (text.length > 1000000) return invalidHarnessReply
  return {
    status: truncated ? 'truncated' : text.trim() ? 'ok' : 'empty_response',
    response: text,
    ...(reasoning ? { reasoning } : {}),
  }
}

function validateHarnessCalls(
  rawCalls: RawToolCall[],
  allowedNames: string[],
  maxCalls: number,
  content: string,
  reasoning = '',
  raw?: unknown,
): HarnessReply {
  if (!allowedNames.length || !rawCalls.length || rawCalls.length > maxCalls) return harnessRejected
  if (content.length > 1000000) return invalidHarnessReply
  const ids = new Set<string>()
  for (const c of rawCalls) {
    if (
      typeof c.id !== 'string' ||
      !c.id.trim() ||
      c.id.trim() !== c.id ||
      c.id.length > 256 ||
      ids.has(c.id) ||
      !allowedNames.includes(c.name) ||
      typeof c.arguments !== 'string' ||
      c.arguments.length > maxArgumentLength
    )
      return harnessRejected
    ids.add(c.id)
  }
  return {
    status: 'tool_calls',
    calls: rawCalls,
    reasoning,
    content,
    ...(raw ? { raw } : {}),
  }
}

export function harnessInput(api: ApiProtocol, prompt: string | TaskContent[], image?: string) {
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

function harnessMessages(api: ApiProtocol, content: unknown, turns: HarnessTurn[]): unknown[] {
  if (api === 'openai-responses') {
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
  if (api === 'gemini') {
    const contents: unknown[] = [{ role: 'user', parts: content }]
    for (const t of turns) {
      if (Array.isArray(t.raw) && t.raw.length > 0) {
        contents.push({ role: 'model', parts: t.raw })
      } else {
        const parts: unknown[] = []
        if (t.content) parts.push({ text: t.content })
        for (const { call } of t.calls) {
          parts.push({
            functionCall: {
              ...(call.wireId ? { id: call.wireId } : {}),
              name: call.name,
              args: JSON.parse(call.arguments),
            },
          })
        }
        contents.push({ role: 'model', parts })
      }
      contents.push({
        role: 'user',
        parts: t.calls.map(({ call, result }) => ({
          functionResponse: {
            ...(call.wireId ? { id: call.wireId } : {}),
            name: call.name,
            response: result,
          },
        })),
      })
    }
    return contents
  }
  if (api === 'anthropic') {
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

/** Completed exchanges have no provider-private assistant blocks or reasoning. */
export function chatRows(api: ApiProtocol, history: ChatExchange[]) {
  const rows: unknown[] = []
  for (const { content, turns, response } of history) {
    rows.push(...harnessMessages(api, harnessInput(api, content), turns))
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

export function buildHarnessRequest(
  o: Options,
  systemPrompt: string | undefined,
  userPrompt: string | TaskContent[],
  image: string | undefined,
  turns: HarnessTurn[],
  tools: ToolDefinition[],
  allowTools: boolean,
  history: ChatExchange[] = [],
): PreparedRequest {
  const api = o.api
  const sys = systemPrompt?.trim() || undefined
  const content = harnessInput(api, userPrompt, image)
  const messages = chatRows(api, history)
  const prefix = messages.length ? { chatRows: messages.length } : {}
  messages.push(...harnessMessages(api, content, turns))
  if (api === 'openai-responses') {
    const body = {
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
    return { api, model: o.model, stream: o.stream, body, allow: allowTools, ...prefix }
  }
  if (api === 'gemini') {
    const thinkingConfig = o.effort
      ? { thinkingLevel: o.effort }
      : o.thinking === 'disabled'
        ? { thinkingBudget: 0 }
        : o.thinking === 'enabled'
          ? { thinkingBudget: -1 }
          : undefined
    const generationConfig: Record<string, unknown> = {
      ...(o.temperature != null ? { temperature: o.temperature } : {}),
      ...(o.maxTokens ? { maxOutputTokens: o.maxTokens } : {}),
      ...(thinkingConfig ? { thinkingConfig } : {}),
    }
    const body = {
      ...(sys ? { systemInstruction: { parts: [{ text: sys }] } } : {}),
      contents: messages,
      ...(Object.keys(generationConfig).length ? { generationConfig } : {}),
      ...(tools.length
        ? {
            tools: [
              {
                functionDeclarations: tools.map((d) => ({
                  name: d.name,
                  description: d.description,
                  parametersJsonSchema: d.parameters,
                })),
              },
            ],
            toolConfig: {
              functionCallingConfig: {
                mode: allowTools ? 'AUTO' : 'NONE',
              },
            },
          }
        : {}),
    }
    return { api, model: o.model, stream: o.stream, body, allow: allowTools, ...prefix }
  }
  if (api === 'anthropic') {
    const body = {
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
    return { api, model: o.model, stream: o.stream, body, allow: allowTools, ...prefix }
  }
  if (sys) messages.unshift({ role: 'system', content: sys })
  const body = {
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
  return { api, model: o.model, stream: o.stream, body, allow: allowTools, ...prefix }
}

async function readCompletionMulti(
  res: Response,
  allowedNames: string[],
  maxCalls: number,
  attempt: Attempt,
  received: () => void,
  deltaText: (text: string) => void,
): Promise<HarnessReply> {
  const allowed = allowedNames.length > 0 && maxCalls > 0
  function finalize(message: Record<string, any>, finish: unknown): HarnessReply {
    const text = textOf(message.content)
    const reasoning = textOf(message.reasoning_content) || textOf(message.reasoning)
    if (finish === 'length') return harnessText(text, reasoning, true)
    if (finish == null) return invalidHarnessReply
    if (unexpected(message) || finish === 'function_call') return harnessRejected
    const calls = message.tool_calls
    if (finish === 'tool_calls' || (calls != null && (!Array.isArray(calls) || calls.length > 0))) {
      if (
        !allowed ||
        finish !== 'tool_calls' ||
        !Array.isArray(calls) ||
        !calls.length ||
        calls.length > maxCalls
      )
        return harnessRejected
      const rawCalls: RawToolCall[] = []
      for (const item of calls) {
        if (
          !item ||
          item.type !== 'function' ||
          typeof item.id !== 'string' ||
          typeof item.function?.name !== 'string' ||
          typeof item.function?.arguments !== 'string'
        )
          return harnessRejected
        rawCalls.push({
          id: item.id,
          wireId: item.id,
          name: item.function.name,
          arguments: item.function.arguments,
        })
      }
      return validateHarnessCalls(rawCalls, allowedNames, maxCalls, text, reasoning)
    }
    return finish === 'stop' ? harnessText(text, reasoning) : invalidHarnessReply
  }
  function complete(data: Record<string, any>) {
    if (
      data.error ||
      !Array.isArray(data.choices) ||
      data.choices.length !== 1 ||
      !data.choices[0]?.message
    )
      return invalidHarnessReply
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
    if (finish != null || fullMessage) return invalidHarnessReply
    const c = data.choices[0]
    ensure(
      Array.isArray(data.choices) && data.choices.length === 1 && (c.index ?? 0) === 0,
      '响应必须只有一项',
    )
    if (c.message) {
      if (seen || c.delta) return invalidHarnessReply
      received()
      fullMessage = c.message
      finish = c.finish_reason
      continue
    }
    seen = true
    const delta = c.delta ?? {}
    if (delta.tool_calls != null && !Array.isArray(delta.tool_calls)) return harnessRejected
    if (delta.content || delta.reasoning_content || delta.reasoning || delta.tool_calls?.length)
      received()
    if (unexpected(delta) || c.finish_reason === 'function_call') return harnessRejected
    const fragment = textOf(delta.content)
    if (fragment) deltaText(fragment)
    content += fragment
    reasoning += textOf(delta.reasoning_content) || textOf(delta.reasoning)
    if (delta.tool_calls?.length) {
      if (!allowed) return harnessRejected
      const indices = new Set<number>()
      for (const call of delta.tool_calls) {
        const idx = call.index
        if (!Number.isInteger(idx) || idx < 0 || idx >= maxCalls || indices.has(idx))
          return harnessRejected
        indices.add(idx)
        const cur = acc.get(idx) ?? { type: '', id: '', name: '', arguments: '' }
        if (call.id != null && (typeof call.id !== 'string' || (cur.id && cur.id !== call.id)))
          return harnessRejected
        if (call.type != null && call.type !== 'function') return harnessRejected
        cur.id = call.id ?? cur.id
        cur.type = call.type ?? cur.type
        const f = call.function ?? {}
        if (typeof (f.name ?? '') !== 'string' || typeof (f.arguments ?? '') !== 'string')
          return harnessRejected
        cur.name += f.name ?? ''
        cur.arguments += f.arguments ?? ''
        if (
          (cur.name && !allowedNames.some((tool) => tool.startsWith(cur.name))) ||
          cur.arguments.length > maxArgumentLength
        )
          return harnessRejected
        acc.set(idx, cur)
      }
      if (acc.size > maxCalls) return harnessRejected
    }
    finish = c.finish_reason ?? finish
  }
  if (!done || !finish) return invalidHarnessReply
  if (fullMessage) return finalize(fullMessage, finish)
  if ([...acc.keys()].some((idx) => idx >= acc.size)) return harnessRejected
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

async function readResponsesMulti(
  res: Response,
  allowedNames: string[],
  maxCalls: number,
  attempt: Attempt,
  received: () => void,
  deltaText: (text: string) => void,
): Promise<HarnessReply> {
  const allowed = allowedNames.length > 0 && maxCalls > 0
  function complete(resp: Record<string, any>): HarnessReply {
    setUsage(attempt, resp.usage?.input_tokens, resp.usage?.output_tokens)
    const truncated =
      resp.status === 'incomplete' && resp.incomplete_details?.reason === 'max_output_tokens'
    if (resp.error || (!truncated && resp.status !== 'completed')) return invalidHarnessReply
    if (!Array.isArray(resp.output))
      return truncated ? harnessText('', '', true) : invalidHarnessReply
    const calls: RawToolCall[] = []
    const itemIds = new Set<string>()
    let text = ''
    let reasoning = ''
    for (const item of resp.output) {
      if (!item || typeof item !== 'object') return invalidHarnessReply
      if (!truncated && item.status != null && item.status !== 'completed')
        return invalidHarnessReply
      if (item.id != null) {
        if (typeof item.id !== 'string' || !item.id.trim() || itemIds.has(item.id))
          return harnessRejected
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
          else return invalidHarnessReply
        }
      } else return harnessRejected
    }
    if (truncated || !calls.length) return harnessText(text, reasoning, truncated)
    return validateHarnessCalls(calls, allowedNames, maxCalls, text, reasoning, resp.output)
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
      return invalidHarnessReply
    const idx = ev.output_index
    if (idx != null && (!Number.isInteger(idx) || idx < 0)) return invalidHarnessReply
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
      if (idx == null || items.has(idx) || !item?.type) return invalidHarnessReply
      if (item?.type === 'function_call') {
        received()
        fnCount++
        if (!allowed || fnCount > maxCalls) return harnessRejected
        if (item.arguments != null && typeof item.arguments !== 'string') return harnessRejected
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
        return harnessRejected
      if (ev.type === 'response.function_call_arguments.delta') {
        if (typeof ev.delta !== 'string') return harnessRejected
        cur.arguments += ev.delta
      } else {
        if (typeof ev.arguments !== 'string' || (cur.arguments && cur.arguments !== ev.arguments))
          return harnessRejected
        cur.arguments = ev.arguments
      }
      if (cur.arguments.length > maxArgumentLength) return harnessRejected
    } else if (ev.type === 'response.output_item.done') {
      const cur = items.get(idx)
      if (idx == null || finished.has(idx) || !ev.item?.type || (cur && !matches(cur, ev.item)))
        return invalidHarnessReply
      items.set(idx, ev.item)
      finished.add(idx)
    } else if (ev.type === 'response.completed' || ev.type === 'response.incomplete') {
      const status = ev.type === 'response.completed' ? 'completed' : 'incomplete'
      const response = ev.response ?? ev
      if (response.status && response.status !== status) return invalidHarnessReply
      finalResp = { ...response, status }
    }
  }
  if (!finalResp) return invalidHarnessReply
  if (finalResp.status === 'incomplete') return complete(finalResp)
  if (Array.isArray(finalResp.output)) {
    for (const [idx, item] of items) {
      if (!matches(item, finalResp.output[idx])) return invalidHarnessReply
    }
  } else {
    if (
      finalResp.output != null ||
      finished.size !== items.size ||
      [...items.keys()].some((i) => i >= items.size)
    )
      return invalidHarnessReply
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

async function readGeminiMulti(
  res: Response,
  allowedNames: string[],
  maxCalls: number,
  attempt: Attempt,
  received: () => void,
  deltaText: (text: string) => void,
): Promise<HarnessReply> {
  const allowed = allowedNames.length > 0 && maxCalls > 0
  function complete(parts: Record<string, any>[], finishReason: string | null): HarnessReply {
    const calls = parts.filter((p) => p?.functionCall)
    const text = parts
      .filter((p) => typeof p?.text === 'string' && !p.thought)
      .map((p) => p.text)
      .join('')
    const reasoning = parts
      .filter((p) => typeof p?.text === 'string' && p.thought)
      .map((p) => p.text)
      .join('')
    if (finishReason === 'MAX_TOKENS') return harnessText(text, reasoning, true)
    if (finishReason !== 'STOP') return invalidHarnessReply
    if (
      parts.some(
        (p) => !p || (!p.functionCall && typeof p.text !== 'string' && !p.thoughtSignature),
      )
    )
      return invalidHarnessReply
    if (calls.length > 0) {
      if (!allowed || calls.length > maxCalls) return harnessRejected
      const rawCalls: RawToolCall[] = []
      for (const item of calls) {
        const fc = item.functionCall
        if (
          typeof fc.name !== 'string' ||
          (fc.id !== undefined && typeof fc.id !== 'string') ||
          fc.partialArgs != null ||
          fc.willContinue
        )
          return harnessRejected
        const argsObj = fc.args === undefined ? {} : fc.args
        if (!argsObj || typeof argsObj !== 'object' || Array.isArray(argsObj))
          return harnessRejected
        const wireId = fc.id
        const id = wireId ?? 'gemini_' + crypto.randomUUID()
        rawCalls.push({ id, wireId, name: fc.name, arguments: JSON.stringify(argsObj) })
      }
      return validateHarnessCalls(rawCalls, allowedNames, maxCalls, text, reasoning, parts)
    }
    return harnessText(text, reasoning)
  }
  if (!res.headers.get('content-type')?.includes('text/event-stream')) {
    received()
    const data = await res.json()
    ensure(
      !data.error && Array.isArray(data.candidates) && data.candidates.length === 1,
      '无有效回答',
    )
    measureGemini(attempt, data.usageMetadata)
    const c = data.candidates[0]
    if ((c?.index ?? 0) !== 0 || (c?.content?.parts != null && !Array.isArray(c.content.parts)))
      return invalidHarnessReply
    return complete(c?.content?.parts ?? [], c?.finishReason ?? null)
  }
  const parts: Record<string, any>[] = []
  let finish: string | null = null
  let fnCount = 0
  for await (const line of sse(res)) {
    if (line === '[DONE]') break
    const data = JSON.parse(line)
    ensure(!data.error, '流错误')
    measureGemini(attempt, data.usageMetadata)
    if (!data.candidates?.length) continue
    if (finish != null || !Array.isArray(data.candidates) || data.candidates.length !== 1)
      return invalidHarnessReply
    const c = data.candidates[0]
    const chunkParts = c?.content?.parts ?? []
    if (
      (c.index ?? 0) !== 0 ||
      !Array.isArray(chunkParts) ||
      chunkParts.some((p) => !p || typeof p !== 'object')
    )
      return invalidHarnessReply
    if (chunkParts.some((p: any) => p?.text || p?.functionCall)) received()
    for (const part of chunkParts)
      if (!part.thought && typeof part.text === 'string' && part.text) deltaText(part.text)
    appendGeminiParts(parts, chunkParts)
    fnCount += chunkParts.filter((p) => p.functionCall).length
    if (fnCount > 0 && (!allowed || fnCount > maxCalls)) return harnessRejected
    if (c?.finishReason) finish = c.finishReason
  }
  return complete(parts, finish)
}

async function readAnthropicMulti(
  res: Response,
  allowedNames: string[],
  maxCalls: number,
  attempt: Attempt,
  received: () => void,
  deltaText: (text: string) => void,
): Promise<HarnessReply> {
  function complete(blocks: Record<string, any>[], stopReason: string | null): HarnessReply {
    const text = blocks
      .filter((b) => b?.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text)
      .join('')
    const reasoning = blocks
      .filter((b) => b?.type === 'thinking' && typeof b.thinking === 'string')
      .map((b) => b.thinking)
      .join('')
    if (stopReason === 'max_tokens' || stopReason === 'model_context_window_exceeded')
      return harnessText(text, reasoning, true)
    if (!stopReason) return invalidHarnessReply
    const calls: RawToolCall[] = []
    for (const b of blocks) {
      if (b?.type === 'tool_use') {
        if (!b.input || typeof b.input !== 'object' || Array.isArray(b.input))
          return harnessRejected
        calls.push({ id: b.id, wireId: b.id, name: b.name, arguments: JSON.stringify(b.input) })
      } else if (!['text', 'thinking', 'redacted_thinking'].includes(b?.type)) {
        return harnessRejected
      }
    }
    if (stopReason === 'tool_use')
      return validateHarnessCalls(calls, allowedNames, maxCalls, text, reasoning, blocks)
    if (calls.length) return harnessRejected
    if (stopReason !== 'end_turn' && stopReason !== 'stop_sequence') return invalidHarnessReply
    return harnessText(text, reasoning)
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
    if (ev.type === 'error' || ev.error) return invalidHarnessReply
    if (ev.type === 'ping') continue
    if (ev.type === 'message_stop') {
      if (!stopReason || active) return invalidHarnessReply
      return complete(blocks, stopReason)
    }
    if (stopReason) return invalidHarnessReply
    if (ev.type === 'message_start') {
      if (started || blocks.length || active) return invalidHarnessReply
      started = true
      measureAnthropic(attempt, ev.message?.usage)
    } else if (ev.type === 'content_block_start') {
      if (active || ev.index !== blocks.length || !ev.content_block?.type)
        return invalidHarnessReply
      const b = ev.content_block
      if (b.type === 'tool_use') {
        received()
        toolCount++
        if (!allowedNames.includes(b.name) || toolCount > maxCalls) return harnessRejected
      } else if (b.text || b.thinking || b.data) {
        received()
        if (b.type === 'text' && typeof b.text === 'string') deltaText(b.text)
      }
      active = b
    } else if (ev.type === 'content_block_delta') {
      if (!active || ev.index !== blocks.length) return invalidHarnessReply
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
        if (inputJson.length > maxArgumentLength) return harnessRejected
        inputs.set(ev.index, inputJson)
      } else return invalidHarnessReply
    } else if (ev.type === 'content_block_stop') {
      if (!active || ev.index !== blocks.length) return invalidHarnessReply
      blocks.push(active)
      active = null
    } else if (ev.type === 'message_delta') {
      if (active) return invalidHarnessReply
      measureAnthropic(attempt, ev.usage)
      stopReason = ev.delta?.stop_reason ?? null
      // A truncated tool can end in the middle of a JSON value. Check the stop reason first.
      if (stopReason === 'tool_use') {
        for (const [i, json] of inputs) if (json) blocks[i].input = JSON.parse(json)
      }
    }
  }
  return invalidHarnessReply
}

function redactHarnessReply(out: HarnessReply, key: string): HarnessReply {
  if (!key) return out
  const clean = (s: string) => s.replaceAll(key, '[REDACTED]')
  // Protocol-specific history is also replayed, so sanitizing only the display text is insufficient.
  function cleanRaw(value: unknown): unknown {
    if (typeof value === 'string') return clean(value)
    if (Array.isArray(value)) return value.map(cleanRaw)
    if (value && typeof value === 'object')
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [clean(k), cleanRaw(v)]))
    return value
  }
  if (out.status !== 'tool_calls')
    return {
      ...out,
      response: clean(out.response),
      ...(out.reasoning ? { reasoning: clean(out.reasoning) } : {}),
    }
  // Replacing an identifier could break the wire pairing or merge two different calls.
  if (out.calls.some((c) => c.id.includes(key) || c.wireId?.includes(key) || c.name.includes(key)))
    return harnessRejected
  return {
    ...out,
    content: clean(out.content),
    reasoning: clean(out.reasoning),
    calls: out.calls.map((c) => ({ ...c, arguments: clean(c.arguments) })),
    ...(out.raw ? { raw: cleanRaw(out.raw) } : {}),
  }
}

// SSE events can split a reflected credential at any position. Hold only the suffix
// that could start it, so ordinary output can still reach the UI immediately.
function visibleStream(key: string, signal: AbortSignal, onTextDelta?: (text: string) => void) {
  let pending = '',
    emitted = ''
  function push(part: string) {
    if (!onTextDelta || signal.aborted) return
    const full = pending + part
    const clean = key ? full.replaceAll(key, '[REDACTED]') : full
    let keep = Math.min(clean.length, Math.max(0, key.length - 1))
    while (keep && !clean.endsWith(key.slice(0, keep))) keep--
    pending = keep ? clean.slice(-keep) : ''
    const ready = clean.slice(0, clean.length - keep)
    if (ready) {
      emitted += ready
      onTextDelta(ready)
    }
  }
  function finish(result: HarnessReply) {
    if (!onTextDelta || signal.aborted) return
    const text = result.status === 'tool_calls' ? result.content : result.response
    // Some compatible providers only supply text in the terminal event.
    if (text.startsWith(emitted) && text.length > emitted.length)
      onTextDelta(text.slice(emitted.length))
  }
  return { push, finish }
}

export async function requestHarnessTurn(
  url: string,
  key: string,
  prepared: PreparedRequest,
  allowedNames: string[],
  maxCalls: number,
  signal: AbortSignal,
  attempt: Attempt,
  received: () => void,
  send: typeof fetch = fetch,
  onTextDelta?: (text: string) => void,
): Promise<HarnessReply> {
  signal.throwIfAborted()
  let res: Response
  try {
    res = await postProvider(
      url,
      prepared.api,
      prepared.model,
      prepared.stream,
      key,
      prepared.body,
      signal,
      send,
    )
  } catch (e) {
    signal.throwIfAborted()
    if (e instanceof RequestError) throw e
    throw new Error('模型接口请求失败')
  }
  const read = {
    'openai-chat': readCompletionMulti,
    'openai-responses': readResponsesMulti,
    gemini: readGeminiMulti,
    anthropic: readAnthropicMulti,
  }[prepared.api]
  const names = prepared.allow && Number.isSafeInteger(maxCalls) && maxCalls > 0 ? allowedNames : []
  const stream = visibleStream(
    key,
    signal,
    res.headers.get('content-type')?.includes('text/event-stream') ? onTextDelta : undefined,
  )
  try {
    const result = await read(res, names, maxCalls, attempt, received, stream.push)
    signal.throwIfAborted()
    const clean = redactHarnessReply(result, key)
    stream.finish(clean)
    signal.throwIfAborted()
    return clean
  } catch {
    // JSON errors may quote untrusted response fragments, including echoed credentials.
    signal.throwIfAborted()
    return invalidHarnessReply
  }
}
