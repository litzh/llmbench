import { requestHarnessTurn, RequestError, type PreparedRequest } from '../../chat.ts'
import { endpoint, type Attempt } from '../../types.ts'
import { Stop, type Budget } from '../budget.ts'
import type { HarnessRunHost } from '../context.ts'

export async function liveReply(
  budget: Budget,
  host: HarnessRunHost,
  request: PreparedRequest,
  names: string[],
  attempt: Attempt,
) {
  const url = endpoint(host.baseUrl ?? '', host.options.api, host.options.model)
  budget.guard()
  const start = budget.elapsedMs
  const timeout = Math.min(budget.remainingMs, host.options.timeout * 1000)
  const signal = AbortSignal.any([budget.signal, AbortSignal.timeout(timeout)])
  try {
    const reply = await budget.wait(
      requestHarnessTurn(
        url,
        host.apiKey ?? '',
        request,
        names,
        budget.limits.maxToolCallsPerTurn,
        signal,
        attempt,
        () => {},
        host.send ?? fetch,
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
  }
}
