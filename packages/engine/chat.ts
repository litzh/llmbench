// Compatibility adapter for the timed, single-checkpoint evaluation protocol.
import {
  buildTurnRequest,
  readCompletion,
  requestTurn,
  type FinalReply,
  type Options,
  type ToolDefinition,
  type Turn,
  type Usage,
} from '@llmbench/model'
import type { Event } from './types.ts'

export interface ToolCall {
  id: string
  answer: string | null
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
    if (
      answer !== null &&
      (!answer.trim() || answer.length > 32768 || /[\uD800-\uDFFF]/u.test(answer))
    )
      return null
    return { id: c.id, answer }
  } catch {
    return null
  }
}
export async function readChat(
  res: Response,
  allowed: boolean,
  attempt: Usage,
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
export async function request(
  url: string,
  key: string,
  prepared: ReturnType<typeof payload>,
  signal: AbortSignal,
  attempt: Usage,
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
