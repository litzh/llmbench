import type { Budget } from './budget.ts'
import type {
  HarnessCaseRun,
  HarnessConfig,
  HarnessTask,
  TaskEnvironment,
  TaskSession,
} from './types.ts'

export function submissionMode(
  task: HarnessTask,
  session: TaskSession,
  config: HarnessConfig,
): HarnessConfig['submission']['mode'] | 'none' {
  const phase = session.phase.submission
  if (phase === 'none') return 'none'
  const modes = [config.submission.mode, task.requirements?.submission, phase]
  if (modes.includes('text') && modes.includes('tool'))
    throw new Error('当前阶段与配置的交卷协议冲突')
  return modes.includes('text') ? 'text' : modes.includes('tool') ? 'tool' : 'auto'
}

function parseAnswer(session: TaskSession, text: string) {
  if (!text.trim()) throw new Error('答案不能为空')
  if (session.parseText) return session.parseText(text)
  if (session.answerSchema.type === 'string') return text.trim()
  const json = text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1')
  try {
    return JSON.parse(json)
  } catch {
    throw new Error('文本答案不是有效的 JSON')
  }
}

interface Answer {
  value: unknown
  environment: TaskEnvironment
  source: 'submit' | 'text' | 'checkpoint'
}

export class Submissions {
  readonly session: TaskSession
  readonly budget: Budget
  readonly result: HarnessCaseRun
  private candidates = new Map<string, Answer>()
  accepted?: Answer

  constructor(session: TaskSession, budget: Budget, result: HarnessCaseRun) {
    this.session = session
    this.budget = budget
    this.result = result
  }
  text(text: string, environment: TaskEnvironment) {
    this.result.finalText = text
    this.accept('text', parseAnswer(this.session, text), environment)
  }
  tool(save: boolean, args: Record<string, unknown>, environment: TaskEnvironment) {
    const valid = Object.hasOwn(args, 'answer') && Object.keys(args).length === 1
    this.accept(save ? 'checkpoint' : 'submit', args.answer, environment, valid)
  }
  private accept(
    source: Answer['source'],
    value: unknown,
    environment: TaskEnvironment,
    valid = true,
  ) {
    const { id: phase, paperId } = this.session.phase
    const parsed = this.session.answerSchema.safeParse(value)
    const issue = parsed.success ? undefined : parsed.error.issues[0]
    const error = !valid
      ? '调用参数必须且只能包含 answer 字段'
      : issue
        ? `答案格式不正确 ${issue.path.join('.')} ${issue.message}`
        : this.session.validateSubmission?.(parsed.data, environment)
    const answer = structuredClone(parsed.success ? parsed.data : value)
    this.budget.guard()
    if (source === 'checkpoint') {
      this.result.checkpoints!.push({
        turn: this.budget.usage.turns,
        atMs: this.budget.elapsedMs,
        answer,
        valid: !error,
        phase,
        paperId,
        error,
      })
    }
    if (error) throw new Error(error)
    if (source === 'checkpoint') {
      this.candidates.set(JSON.stringify([phase, paperId]), { value: answer, environment, source })
      this.result.checkpoint = typeof answer === 'string' ? answer : JSON.stringify(answer)
    } else {
      this.accepted = { value: answer, environment, source }
    }
  }
  recover() {
    const { id, paperId } = this.session.phase
    this.accepted = this.candidates.get(JSON.stringify([id, paperId]))
  }
}
