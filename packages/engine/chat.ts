import { ensure, type Options, type Attempt, type Event } from './types.ts'

export interface ToolCall {
  id: string
  answer: string | null
}
type FinalReply = {
  status: 'ok' | 'empty_response' | 'truncated' | 'tool_call' | 'invalid_response'
  response: string
}
export type Reply =
  FinalReply | { status: 'checkpoint'; call: ToolCall; reasoning: string; content: string }
export class RequestError extends Error {
  code: number
  delay: number
  constructor(code: number, delay = 0) {
    super('HTTP ' + code)
    this.code = code
    this.delay = delay
  }
}
const tool = {
  type: 'function',
  function: {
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
type ToolReply<T> = { status: 'function'; call: T; reasoning: string; content: string }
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
    return { status: 'function', call, reasoning: textOf(message.reasoning_content), content: text }
  }
  if (text.length > 1000000 || (finish != null && finish !== 'stop' && finish !== 'length'))
    return { status: 'invalid_response', response: '' }
  return {
    status: !text.trim() ? 'empty_response' : finish === 'length' ? 'truncated' : 'ok',
    response: text,
  }
}
function measure(record: Attempt, usage?: Record<string, unknown>) {
  if (!usage) return
  for (const [k, field] of [
    ['input', 'prompt_tokens'],
    ['output', 'completion_tokens'],
  ] as const) {
    const n = usage[field]
    if (typeof n === 'number' && Number.isSafeInteger(n) && n >= 0) record[k] = n
  }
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
  return reply.status === 'function' ? { ...reply, status: 'checkpoint' } : reply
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
      if (typeof (f.name ?? '') !== 'string' || typeof (f.arguments ?? '') !== 'string') return rejected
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
export type History = { id: string; event: Event; reasoning?: string; content?: string }
export function payload(o: Options, prompt: string, image: string | undefined, history: History[]) {
  const cp = o.protocol === 'checkpoint',
    text = cp ? checkpointPrompt(prompt, o.timeout) : prompt
  const content = image
    ? [
        { type: 'text', text },
        { type: 'image_url', image_url: { url: image } },
      ]
    : text
  const messages: unknown[] = [{ role: 'user', content }]
  let saved: string | null = null,
    allow = cp
  for (const [i, h] of history.entries()) {
    const { answer, elapsed_seconds } = h.event
    saved = answer ?? saved
    const result = feedback(elapsed_seconds, o.timeout, saved, i + 1)
    allow = result.status !== 'urgent'
    messages.push(
      {
        role: 'assistant',
        content: h.content || null,
        ...(h.reasoning ? { reasoning_content: h.reasoning } : {}),
        tool_calls: [
          {
            type: 'function',
            id: h.id,
            function: {
              name: 'checkpoint',
              arguments: JSON.stringify(answer == null ? {} : { answer }),
            },
          },
        ],
      },
      { role: 'tool', tool_call_id: h.id, content: JSON.stringify(result) },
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
    ...(cp ? { tools: [tool], tool_choice: allow ? 'auto' : 'none' } : {}),
  }
  return { body, allow }
}
export async function request(
  url: string,
  key: string,
  prepared: ReturnType<typeof payload>,
  signal: AbortSignal,
  attempt: Attempt,
  received: () => void,
  send: typeof fetch,
) {
  const res = await postChat(url, key, prepared.body, signal, send)
  const result = await readChat(res, prepared.allow, attempt, received)
  const clean = (s: string) => (key ? s.replaceAll(key, '[REDACTED]') : s)
  if (result.status === 'checkpoint') {
    if (result.call.answer != null) result.call.answer = clean(result.call.answer)
  } else result.response = clean(result.response)
  return result
}
export async function postChat(
  url: string,
  key: string,
  body: unknown,
  signal: AbortSignal,
  send: typeof fetch,
) {
  const res = await send(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: 'Bearer ' + key } : {}) },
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
