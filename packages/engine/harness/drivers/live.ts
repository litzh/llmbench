import { requestHarnessTurn, RequestError, type PreparedRequest } from '../../chat.ts'
import { endpoint } from '../../types.ts'
import type { TurnTrace } from '../types.ts'
import { Stop, type Budget } from '../budget.ts'
import type { HarnessRunHost } from '../context.ts'

export async function liveReply(
  budget: Budget,
  host: HarnessRunHost,
  request: PreparedRequest,
  names: string[],
  turn: TurnTrace,
) {
  const url = endpoint(host.baseUrl ?? '', host.options.api, host.options.model)
  budget.guard()
  const acquire = host.acquireRequest
  let release: (() => void) | undefined
  try {
    if (acquire) {
      const queued = performance.now()
      const reserve = async () => {
        const done = await acquire(budget.signal)
        // A cancelled wait can finish before an injected gate resolves its lease.
        if (budget.signal.aborted) done()
        else release = done
      }
      try {
        if (turn.index === 1) await budget.waitForInput(reserve, () => {})
        else await budget.wait(reserve())
      } finally {
        turn.requestWaitMs = Math.round(performance.now() - queued)
      }
      budget.guard()
    }
    return await sendReply(url, budget, host, request, names, turn)
  } finally {
    release?.()
  }
}

async function sendReply(
  url: string,
  budget: Budget,
  host: HarnessRunHost,
  request: PreparedRequest,
  names: string[],
  turn: TurnTrace,
) {
  const start = budget.elapsedMs
  const timeout = Math.min(budget.remainingMs, host.options.timeout * 1000)
  const signal = AbortSignal.any([budget.signal, AbortSignal.timeout(timeout)])
  let active = true
  const onText = host.onTextDelta ?? host.onDelta
  try {
    const reply = await budget.wait(
      requestHarnessTurn(
        url,
        host.apiKey ?? '',
        request,
        names,
        budget.limits.maxToolCallsPerTurn,
        signal,
        turn.attempt,
        () => {},
        host.send ?? fetch,
        (delta: string) => {
          if (!active || signal.aborted || budget.elapsedMs - start >= timeout) return
          turn.content += delta
          onText?.(delta)
        },
      ),
      signal,
    )
    if (budget.elapsedMs - start >= timeout) throw new Stop('request_timeout', '模型请求超时')
    return reply
  } catch (e) {
    budget.guard()
    if (e instanceof Stop) throw e
    if (signal.aborted) throw new Stop('request_timeout', '模型请求超时')
    throw new Stop(
      'request_error',
      e instanceof RequestError ? e.message : '模型请求失败，请检查网络和服务配置',
    )
  } finally {
    active = false
  }
}
