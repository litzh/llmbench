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
  textReply,
  invalidReply,
  validateCalls,
} from '../replies.ts'

export function messagesFor(content: unknown, turns: ModelTurn[]): unknown[] {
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

export function buildBody(
  o: ModelConfig,
  messages: unknown[],
  sys: string | undefined,
  tools: ToolDefinition[],
  allowTools: boolean,
) {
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
  return {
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
}

function measureGemini(record: Usage, meta?: Record<string, unknown>) {
  if (!meta) return
  const cand = meta.candidatesTokenCount
  const thought = meta.thoughtsTokenCount
  const hasCand = typeof cand === 'number' && Number.isSafeInteger(cand) && cand >= 0
  const hasThought = typeof thought === 'number' && Number.isSafeInteger(thought) && thought >= 0
  const output =
    hasCand || hasThought ? (hasCand ? cand : 0) + (hasThought ? thought : 0) : undefined
  setUsage(record, meta.promptTokenCount, output)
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
export async function readSingle<T>(
  res: Response,
  tools: ToolProtocol<T>,
  attempt: Usage,
  received: () => void,
): Promise<FinalReply | ToolReply<T>> {
  const allowed = tools.names.length > 0
  function complete(
    parts: Record<string, any>[],
    finishReason: string | null,
  ): FinalReply | ToolReply<T> {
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
    ensure(
      !data.error && Array.isArray(data.candidates) && data.candidates.length === 1,
      '无有效回答',
    )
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
export async function readMultiple(
  res: Response,
  allowedNames: string[],
  maxCalls: number,
  attempt: Usage,
  received: () => void,
  deltaText: (text: string) => void,
): Promise<ModelReply> {
  const allowed = allowedNames.length > 0 && maxCalls > 0
  function complete(parts: Record<string, any>[], finishReason: string | null): ModelReply {
    const calls = parts.filter((p) => p?.functionCall)
    const text = parts
      .filter((p) => typeof p?.text === 'string' && !p.thought)
      .map((p) => p.text)
      .join('')
    const reasoning = parts
      .filter((p) => typeof p?.text === 'string' && p.thought)
      .map((p) => p.text)
      .join('')
    if (finishReason === 'MAX_TOKENS') return textReply(text, reasoning, true)
    if (finishReason !== 'STOP') return invalidReply
    if (
      parts.some(
        (p) => !p || (!p.functionCall && typeof p.text !== 'string' && !p.thoughtSignature),
      )
    )
      return invalidReply
    if (calls.length > 0) {
      if (!allowed || calls.length > maxCalls) return rejected
      const rawCalls: RawToolCall[] = []
      for (const item of calls) {
        const fc = item.functionCall
        if (
          typeof fc.name !== 'string' ||
          (fc.id !== undefined && typeof fc.id !== 'string') ||
          fc.partialArgs != null ||
          fc.willContinue
        )
          return rejected
        const argsObj = fc.args === undefined ? {} : fc.args
        if (!argsObj || typeof argsObj !== 'object' || Array.isArray(argsObj)) return rejected
        const wireId = fc.id
        const id = wireId ?? 'gemini_' + crypto.randomUUID()
        rawCalls.push({ id, wireId, name: fc.name, arguments: JSON.stringify(argsObj) })
      }
      return validateCalls(rawCalls, allowedNames, maxCalls, text, reasoning, parts)
    }
    return textReply(text, reasoning)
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
      return invalidReply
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
      return invalidReply
    const c = data.candidates[0]
    const chunkParts = c?.content?.parts ?? []
    if (
      (c.index ?? 0) !== 0 ||
      !Array.isArray(chunkParts) ||
      chunkParts.some((p) => !p || typeof p !== 'object')
    )
      return invalidReply
    if (chunkParts.some((p: any) => p?.text || p?.functionCall)) received()
    for (const part of chunkParts)
      if (!part.thought && typeof part.text === 'string' && part.text) deltaText(part.text)
    appendGeminiParts(parts, chunkParts)
    fnCount += chunkParts.filter((p) => p.functionCall).length
    if (fnCount > 0 && (!allowed || fnCount > maxCalls)) return rejected
    if (c?.finishReason) finish = c.finishReason
  }
  return complete(parts, finish)
}
