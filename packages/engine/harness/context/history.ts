import type { ChatExchange, HarnessTurn } from '../../chat.ts'
import type { ApiProtocol } from '../../types.ts'
import { byteLength } from '../memory.ts'
import type { AgentHistory, ContextSnapshot, HarnessConfig } from '../types.ts'
import { measureContent, textBytes } from './measure.ts'

interface Entry {
  index: number
  turn: HarnessTurn
  bytes: number
}

interface ChatEntry {
  caseId: string
  exchange: ChatExchange
  bytes: number
  imageCount: number
  imageBytes: number
}

// Only rehydrate complete interactions present in the final model view. Replaying
// every trace here would resurrect history explicitly cleared earlier in that message.
function publicExchange(
  { content, caseRun }: AgentHistory,
  api: ApiProtocol,
): ChatEntry | undefined {
  const final = caseRun.turns.at(-1)
  if (caseRun.state !== 'completed' || final?.status !== 'final') return
  const response = caseRun.finalText ?? final.content
  if (!response || !content.length) return
  const selected = final.context && new Set(final.context.includedTurns)
  const turns = caseRun.turns.flatMap((t) => {
    if (
      t.status !== 'tool_calls' ||
      (selected && !selected.has(t.index)) ||
      !t.toolCalls.length ||
      t.toolCalls.some((c) => c.skipped || c.output == null)
    )
      return []
    // Chat/Responses may return malformed JSON followed by an error result.
    // Structured-input protocols cannot represent that batch faithfully.
    if (
      (api === 'gemini' || api === 'anthropic') &&
      t.toolCalls.some((c) => {
        try {
          const args = JSON.parse(c.arguments)
          return !args || typeof args !== 'object' || Array.isArray(args)
        } catch {
          return true
        }
      })
    )
      return []
    const calls = t.toolCalls.map((c) => {
      const wireId = 'wireId' in c && typeof c.wireId === 'string' ? c.wireId : undefined
      return {
        call: { id: c.id, name: c.name, arguments: c.arguments, ...(wireId ? { wireId } : {}) },
        result: c.output,
      }
    })
    return [{ content: t.content, calls }]
  })
  const material = measureContent(content)
  return {
    caseId: caseRun.caseId,
    exchange: { content, turns, response },
    ...material,
    bytes: material.bytes + textBytes(response) + (turns.length ? byteLength(turns) : 0),
  }
}

type Change = { kind: 'reset' } | { kind: 'compact'; summary: string; keepLastTurns: number }
type Removed = ContextSnapshot['exclusions'][number]

// Keep protocol pairs indivisible. Removing entries affects subsequent prompts only,
// and never deletes a TurnTrace or makes previously removed history reappear.
export class Conversation {
  private previous?: ChatEntry[]
  private excludedChat: string[] = []
  private kept: Entry[] = []
  private removed: Removed[] = []
  private pending?: Change
  private total = 0
  summary?: string

  get retainedChatIds(): string[] | undefined {
    return this.previous?.map((entry) => entry.caseId)
  }

  restore(history: AgentHistory[], api: ApiProtocol, summary?: string) {
    if (this.previous) return
    this.previous = []
    this.summary = summary
    for (const message of history) {
      const entry = publicExchange(message, api)
      if (entry) {
        this.previous.push(entry)
        this.total += entry.bytes
      } else this.excludedChat.push(message.caseRun.caseId)
    }
  }

  // A provider may reuse call IDs on the next user message. Current wire IDs take
  // precedence. Work on publicExchange's independent copies, never the stored trace.
  private alignChatIds() {
    if (!this.previous?.length) return
    const seen = new Set(
      this.kept.flatMap((t) => t.turn.calls.map(({ call }) => call.wireId ?? call.id)),
    )
    let serial = 0
    for (const entry of this.previous) {
      for (const turn of entry.exchange.turns) {
        for (const { call } of turn.calls) {
          let id = call.wireId ?? call.id
          if (seen.has(id)) {
            do {
              id = 'history_' + ++serial
            } while (seen.has(id))
            const before = byteLength(call)
            call.id = id
            if (call.wireId) call.wireId = id
            const diff = byteLength(call) - before
            entry.bytes += diff
            this.total += diff
          }
          seen.add(id)
        }
      }
    }
  }

  schedule(change: Change) {
    if (this.pending) throw new Error('每批最多执行一次上下文管理操作')
    this.pending = change
  }

  complete(index: number, turn: HarnessTurn) {
    // Providers returning a replay block already include the assistant text and calls in it.
    const bytes = byteLength(
      turn.raw
        ? [turn.raw, turn.calls.map(({ call, result }) => [call.wireId ?? call.id, result])]
        : turn,
    )
    this.kept.push({ index, turn, bytes })
    this.total += bytes
    const change = this.pending
    if (change) {
      this.summary = change.kind === 'compact' ? change.summary : undefined
      this.trim(change.kind === 'compact' ? change.keepLastTurns : 1, change.kind)
      this.pending = undefined
    }
  }

  private trim(keep: number, reason: Removed['reason']) {
    while (this.previous?.length && this.kept.length + this.previous.length > keep) {
      const oldest = this.previous.shift()!
      this.total -= oldest.bytes
      this.excludedChat.push(oldest.caseId)
    }
    while (this.kept.length > keep) {
      const oldest = this.kept.shift()!
      this.total -= oldest.bytes
      this.removed.push({ turn: oldest.index, reason })
    }
  }

  select({ strategy, keepLastTurns, maxInputBytes }: HarnessConfig['context'], fixedBytes: number) {
    this.alignChatIds()
    if (strategy === 'window') this.trim(keepLastTurns, 'window')
    if (strategy === 'stateless') this.trim(Math.min(this.kept.length, 1), 'stateless')
    if (strategy === 'budget') {
      while (
        (this.previous?.length || this.kept.length > 1) &&
        fixedBytes + this.total > maxInputBytes
      )
        this.trim((this.previous?.length ?? 0) + this.kept.length - 1, 'budget')
    }
    const previous = this.previous ?? []
    const chatBytes = previous.reduce((n, c) => n + c.bytes, 0)
    return {
      previous,
      excludedChat: [...this.excludedChat],
      chatBytes,
      history: this.kept.map((entry) => entry.turn),
      includedTurns: this.kept.map((entry) => entry.index),
      excludedTurns: this.removed.map((entry) => entry.turn),
      exclusions: [...this.removed],
      bytes: this.total - chatBytes,
    }
  }
}
