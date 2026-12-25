import type { Usage } from './config.ts'
import type { FinalReply, ModelReply, RawToolCall, ToolProtocol, ToolReply } from './types.ts'
export function validateToolCall<T>(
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
export function setUsage(record: Usage, input?: unknown, output?: unknown) {
  if (typeof input === 'number' && Number.isSafeInteger(input) && input >= 0) record.input = input
  if (typeof output === 'number' && Number.isSafeInteger(output) && output >= 0)
    record.output = output
}
export const rejected: FinalReply = { status: 'tool_call', response: '' }
export const invalidReply: ModelReply = { status: 'invalid_response', response: '' }
export const maxArgumentLength = 196736

export function textReply(text: string, reasoning: string, truncated = false): ModelReply {
  if (text.length > 1000000) return invalidReply
  return {
    status: truncated ? 'truncated' : text.trim() ? 'ok' : 'empty_response',
    response: text,
    ...(reasoning ? { reasoning } : {}),
  }
}

export function validateCalls(
  rawCalls: RawToolCall[],
  allowedNames: string[],
  maxCalls: number,
  content: string,
  reasoning = '',
  raw?: unknown,
): ModelReply {
  if (!allowedNames.length || !rawCalls.length || rawCalls.length > maxCalls) return rejected
  if (content.length > 1000000) return invalidReply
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
      return rejected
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
