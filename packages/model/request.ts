import type { Usage } from './config.ts'
import type { PreparedRequest, FinalReply, ToolProtocol, ToolReply, ModelReply } from './types.ts'
import { protocols } from './protocols/index.ts'
import { invalidReply, rejected } from './replies.ts'
import { NetworkError, postProvider, RequestError } from './transport.ts'
export async function requestTurn<T>(
  url: string,
  key: string,
  prepared: PreparedRequest,
  tools: ToolProtocol<T>,
  signal: AbortSignal,
  attempt: Usage,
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
  return protocols[prepared.api].readSingle(res, tools, attempt, received)
}
function redactModelReply(out: ModelReply, key: string): ModelReply {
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
    return rejected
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
  function finish(result: ModelReply) {
    if (!onTextDelta || signal.aborted) return
    const text = result.status === 'tool_calls' ? result.content : result.response
    // Some compatible providers only supply text in the terminal event.
    if (text.startsWith(emitted) && text.length > emitted.length)
      onTextDelta(text.slice(emitted.length))
  }
  return { push, finish }
}

export async function requestModelTurn(
  url: string,
  key: string,
  prepared: PreparedRequest,
  allowedNames: string[],
  maxCalls: number,
  signal: AbortSignal,
  attempt: Usage,
  received: () => void,
  send: typeof fetch = fetch,
  onTextDelta?: (text: string) => void,
): Promise<ModelReply> {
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
    throw new NetworkError()
  }
  const read = protocols[prepared.api].readMultiple
  const names = prepared.allow && Number.isSafeInteger(maxCalls) && maxCalls > 0 ? allowedNames : []
  const stream = visibleStream(
    key,
    signal,
    res.headers.get('content-type')?.includes('text/event-stream') ? onTextDelta : undefined,
  )
  try {
    const result = await read(res, names, maxCalls, attempt, received, stream.push)
    signal.throwIfAborted()
    const clean = redactModelReply(result, key)
    stream.finish(clean)
    signal.throwIfAborted()
    return clean
  } catch {
    // JSON errors may quote untrusted response fragments, including echoed credentials.
    signal.throwIfAborted()
    return invalidReply
  }
}
