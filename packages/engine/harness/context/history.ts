import type { HarnessTurn } from '../../chat.ts'
import { byteLength } from '../memory.ts'
import type { ContextSnapshot, HarnessConfig } from '../types.ts'

interface Entry {
  index: number
  turn: HarnessTurn
  bytes: number
}

type Change = { kind: 'reset' } | { kind: 'compact'; summary: string; keepLastTurns: number }
type Removed = ContextSnapshot['exclusions'][number]

// Keep protocol pairs indivisible. Removing entries affects subsequent prompts only,
// and never deletes a TurnTrace or makes previously removed history reappear.
export class Conversation {
  private kept: Entry[] = []
  private removed: Removed[] = []
  private pending?: Change
  private total = 0
  summary?: string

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
    while (this.kept.length > keep) {
      const oldest = this.kept.shift()!
      this.total -= oldest.bytes
      this.removed.push({ turn: oldest.index, reason })
    }
  }

  select({ strategy, keepLastTurns, maxInputBytes }: HarnessConfig['context'], fixedBytes: number) {
    if (strategy === 'window') this.trim(keepLastTurns, 'window')
    if (strategy === 'stateless') this.trim(1, 'stateless')
    if (strategy === 'budget') {
      while (this.kept.length > 1 && fixedBytes + this.total > maxInputBytes)
        this.trim(this.kept.length - 1, 'budget')
    }
    return {
      history: this.kept.map((entry) => entry.turn),
      includedTurns: this.kept.map((entry) => entry.index),
      excludedTurns: this.removed.map((entry) => entry.turn),
      exclusions: [...this.removed],
      bytes: this.total,
    }
  }
}
