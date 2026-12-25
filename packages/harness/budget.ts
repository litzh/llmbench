import type { HarnessBudgets, HarnessUsageTotals, Termination } from './types.ts'

export class Stop extends Error {
  readonly reason: Termination
  constructor(reason: Termination, message: string) {
    super(message)
    this.reason = reason
  }
}

export class Budget {
  readonly signal: AbortSignal
  readonly limits: HarnessBudgets
  readonly usage: Required<HarnessUsageTotals> = {
    input: null,
    output: null,
    turns: 0,
    toolCalls: 0,
    jsCalls: 0,
    memoryOps: 0,
    vfsOps: 0,
    chargedToolCalls: 0,
    proposedCalls: 0,
    rejectedCalls: 0,
    skippedCalls: 0,
    meteredTurns: 0,
  }
  private readonly clock: { now(): number }
  private started = 0
  private pausedAt?: number
  private readonly controller = new AbortController()
  private readonly parent: AbortSignal
  private readonly scope: 'task' | 'chat'
  private timer?: ReturnType<typeof setTimeout>
  private readonly used = new Map<string, number>()
  private readonly caps = new Map<string, number>()

  constructor(
    limits: HarnessBudgets,
    parent: AbortSignal,
    clock: { now(): number } = performance,
    scope: 'task' | 'chat' = 'task',
  ) {
    this.clock = clock
    this.limits = limits
    this.parent = parent
    this.scope = scope
    this.signal = AbortSignal.any([parent, this.controller.signal])
    for (const [name, n] of Object.entries(limits.toolLimits ?? {})) this.caps.set(name, n)
  }

  start() {
    this.started = this.clock.now()
    this.timer = setTimeout(() => this.controller.abort(), this.limits.timeoutSeconds * 1000)
  }
  close() {
    clearTimeout(this.timer)
  }
  get elapsedMs() {
    return Math.floor((this.pausedAt ?? this.clock.now()) - this.started)
  }
  get remainingMs() {
    return Math.max(0, this.limits.timeoutSeconds * 1000 - this.elapsedMs)
  }
  get toolsLeft() {
    return this.limits.maxToolCalls - this.usage.chargedToolCalls
  }
  get jsLeft() {
    return this.limits.sandboxMaxCalls - this.usage.jsCalls
  }
  get finalTurn() {
    return this.usage.turns >= this.limits.maxTurns || !this.toolsLeft
  }

  guard() {
    if (this.parent.aborted) throw new Stop('aborted', '用户已中止')
    if (this.signal.aborted || !this.remainingMs)
      throw new Stop('timeout', this.scope === 'chat' ? '本条消息处理超时' : '单题时限已到')
  }

  // Stop waiting even when an injected transport or task ignores cancellation.
  async wait<T>(promise: Promise<T>, signal = this.signal): Promise<T> {
    let rejectAbort!: () => void
    const stopped = new Promise<never>((_, reject) => {
      rejectAbort = () => reject(signal.reason)
      if (signal.aborted) rejectAbort()
      else signal.addEventListener('abort', rejectAbort, { once: true })
    })
    try {
      return await Promise.race([promise, stopped])
    } finally {
      signal.removeEventListener('abort', rejectAbort)
      this.guard()
    }
  }

  // The manual driver pauses only while waiting for user input. The parent
  // abort signal stays active and cancels a pending decision immediately.
  async waitForInput<T>(prompt: () => Promise<T>, recordWait: (ms: number) => void) {
    this.guard()
    clearTimeout(this.timer)
    this.pausedAt = this.clock.now()
    try {
      return await this.wait(prompt())
    } finally {
      const waited = this.clock.now() - this.pausedAt
      this.started += waited
      this.pausedAt = undefined
      recordWait(Math.floor(waited))
      this.timer = setTimeout(() => this.controller.abort(), this.remainingMs)
    }
  }

  snapshot() {
    return { ...this.feedback(), remainingJsCalls: this.jsLeft }
  }

  restrict(name: string, limit: number) {
    this.caps.set(name, Math.min(this.caps.get(name) ?? Infinity, limit))
  }
  remaining = (name: string) =>
    Math.max(
      0,
      Math.min(this.toolsLeft, (this.caps.get(name) ?? Infinity) - (this.used.get(name) ?? 0)),
    )

  // All processed non-submit actions consume the common budget, including invalid arguments.
  charge(name: string) {
    if (name !== 'submit' && this.toolsLeft > 0) this.usage.chargedToolCalls++
  }
  execute(name: string) {
    this.usage.toolCalls++
    this.used.set(name, (this.used.get(name) ?? 0) + 1)
  }
  startJs() {
    this.guard()
    if (!this.jsLeft) throw new Error('JavaScript 次数已用尽')
    this.usage.jsCalls++
  }
  feedback() {
    return {
      remainingMs: this.remainingMs,
      remainingTurns: Math.max(0, this.limits.maxTurns - this.usage.turns),
      remainingCalls: this.toolsLeft,
      toolLimits: Object.fromEntries([...this.caps.keys()].map((k) => [k, this.remaining(k)])),
    }
  }
}
