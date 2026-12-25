import type { ApiProtocol } from './config.ts'
export type ModelContent =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string }
  | { type: 'json'; value: unknown }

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
export type FinalReply = {
  status: 'ok' | 'empty_response' | 'truncated' | 'tool_call' | 'invalid_response'
  response: string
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
export interface ModelTurnCall {
  call: RawToolCall
  result: unknown
}
export interface ModelTurn {
  calls: ModelTurnCall[]
  reasoning?: string
  content?: string
  raw?: unknown
}
/** A completed public user/assistant exchange, portable between providers. */
export interface ChatExchange {
  content: ModelContent[]
  turns: Pick<ModelTurn, 'content' | 'calls'>[]
  response: string
}

export type ModelReply =
  | (FinalReply & { reasoning?: string })
  | {
      status: 'tool_calls'
      calls: RawToolCall[]
      reasoning: string
      content: string
      raw?: unknown
    }
