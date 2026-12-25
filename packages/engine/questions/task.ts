import { taskConfigErrors } from '../harness/config.ts'
import type { HarnessConfig, HarnessTask, JsSandboxExecutor } from '../harness/types.ts'
import { ensure } from '../types.ts'
import { createBlackboxTask, evaluateBlackbox } from './blackbox.ts'
import { createStaticTask, evaluateStatic } from './static.ts'
import type { FrozenSubmission, Question, QuestionGrade, QuestionSummary } from './types.ts'

export function createQuestionTask(q: Question): HarnessTask {
  return q.type === 'static' ? createStaticTask(q) : createBlackboxTask(q)
}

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

export function graderVersion(q: Question): string {
  return (q.type === 'static' ? q.grading.type : q.type) + '-' + q.gradingHash
}

export async function evaluateQuestion(
  q: Question,
  frozen: FrozenSubmission,
  sandbox: JsSandboxExecutor,
  options?: { verifyProgram?: boolean },
): Promise<QuestionGrade> {
  if (q.type === 'blackbox') return evaluateBlackbox(q, frozen, sandbox, options)
  ensure(frozen.evidence === undefined, '静态题不接受交互证据')
  return evaluateStatic(q, frozen)
}
