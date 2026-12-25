import type { ApiProtocol } from './config.ts'
import type { ModelTurn, RawToolCall } from './types.ts'

// Chat and Responses can represent malformed arguments followed by a tool error.
// Protocols that send a structured object cannot replay such a batch faithfully.
export function supportsToolArguments(api: ApiProtocol, args: string) {
  if (api === 'openai-chat' || api === 'openai-responses') return true
  try {
    const value = JSON.parse(args)
    return value !== null && typeof value === 'object' && !Array.isArray(value)
  } catch {
    return false
  }
}

// Reserve the current exchange's IDs. Rename only conflicting historical pairs,
// in prompt order, without mutating the original provider call or saved trace.
export function createHistoryCallMapper(current: ModelTurn[]) {
  const seen = new Set(current.flatMap((t) => t.calls.map(({ call }) => call.wireId ?? call.id)))
  let serial = 0
  return (call: RawToolCall): RawToolCall => {
    let id = call.wireId ?? call.id
    if (!seen.has(id)) {
      seen.add(id)
      return call
    }
    do {
      id = 'history_' + ++serial
    } while (seen.has(id))
    seen.add(id)
    return { ...call, id, ...(call.wireId ? { wireId: id } : {}) }
  }
}
