import { taskConfigErrors, type HarnessConfig } from '@llmbench/harness'
import type { QuestionSummary } from './types.ts'

export function questionConfigErrors(q: QuestionSummary, config: HarnessConfig): string[] {
  const errors = taskConfigErrors(config, q)
  for (const key of q.restrictions?.capabilities ?? []) {
    if (config.capabilities[key]) errors.push(q.title + ' 禁止开启 ' + key)
  }
  const max = q.restrictions?.maxSeconds
  if (max && config.limits.timeoutSeconds > max)
    errors.push(q.title + ' 单题时限不能超过 ' + max + ' 秒')
  if (
    config.limits.maxToolCalls === 0 &&
    q.requirements?.capabilities?.some((c) => c === 'workspace' || c === 'javascript')
  )
    errors.push(q.title + ' 需要保留工具调用额度才能使用脚本或文件')
  if (q.minQueries) {
    const { maxTurns, maxToolCalls, maxToolCallsPerTurn, toolLimits } = config.limits
    const available = Math.min(
      maxToolCalls,
      (maxTurns - 1) * maxToolCallsPerTurn,
      toolLimits?.query ?? Infinity,
    )
    if (available < q.minQueries)
      errors.push(q.title + ' 至少需要 ' + q.minQueries + ' 次查询，请增加工具或轮次额度')
  }
  return errors
}
