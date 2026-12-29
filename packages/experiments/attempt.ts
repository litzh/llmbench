import { endpoint, modelFingerprint, optionsSchema } from '@llmbench/model'
import { ensure, sha } from '@llmbench/common'
import {
  effectiveHarnessConfig,
  harnessConfigSchema,
  HARNESS_ENGINE_VERSION,
  type HarnessConfig,
  type HarnessCaseRun,
  type JsSandboxExecutor,
  type Termination,
  type HarnessRunHost,
} from 'web-harness'
import type { Question, QuestionRuntime } from '@llmbench/questions'
import type {
  Attempt,
  AttemptRecord,
  AttemptStatus,
  Evaluation,
  Profile,
  QuestionRef,
  TestRun,
} from './types.ts'

export async function profileIdentity(p: Omit<Profile, 'id'>) {
  const model = p.options ? await modelFingerprint(p.endpointHash!, p.options) : p.mode
  return sha({
    mode: p.mode,
    engine: p.engine,
    model,
    harness: effectiveHarnessConfig(p.config),
    limits: p.config.limits.toolLimits ?? {},
    prompt: p.promptHash,
  })
}

export async function makeProfile(
  config: HarnessConfig,
  host: Pick<HarnessRunHost, 'mode' | 'options' | 'baseUrl' | 'systemPrompt' | 'apiKey'>,
): Promise<Profile> {
  const { mode } = host
  const systemPrompt = host.systemPrompt?.trim() || undefined
  const options = mode === 'live' ? optionsSchema.parse(host.options) : undefined
  const endpointHash = options
    ? await sha(endpoint(host.baseUrl ?? '', options.api, options.model))
    : undefined
  const p = {
    mode,
    engine: HARNESS_ENGINE_VERSION,
    options,
    model: options?.model ?? mode,
    endpointHash,
    config: harnessConfigSchema.parse(config),
    systemPrompt,
    promptHash: await sha(systemPrompt ?? ''),
  }
  const labels = [
    systemPrompt,
    options?.model,
    options?.effort,
    ...config.context.pinnedKeys,
    ...Object.keys(config.limits.toolLimits ?? {}),
  ]
  ensure(
    !host.apiKey || !labels.some((value) => value?.includes(host.apiKey!)),
    '参测配置中包含密钥',
  )
  return { ...p, id: await profileIdentity(p) }
}

export const executionIdentity = (profileId: string, q: QuestionRef) =>
  sha({ profileId, id: q.id, version: q.version, contentHash: q.contentHash })

export function outcome(
  reason?: Termination,
  source?: HarnessCaseRun['answerSource'],
): AttemptStatus {
  if (!reason) return 'running'
  if (reason === 'aborted') return 'aborted'
  if (
    reason === 'submitted' ||
    reason === 'text' ||
    (reason === 'timeout' && source === 'checkpoint')
  )
    return 'submitted'
  if (
    ['request_timeout', 'request_error', 'protocol_error', 'task_error', 'demo_exhausted'].includes(
      reason,
    )
  )
    return 'unavailable'
  return 'zero'
}

export function submittedProgram(answer: unknown) {
  if (
    answer &&
    typeof answer === 'object' &&
    'program' in answer &&
    typeof answer.program === 'string'
  )
    return answer.program
}

// The optional solution can travel separately. Its digest remains bound to the attempt.
export function withoutProgram(answer: unknown) {
  if (!answer || typeof answer !== 'object' || !('program' in answer)) return answer
  const { program, ...rest } = answer
  return rest
}
export function attemptDigest({ attempt, frozen }: Pick<AttemptRecord, 'attempt' | 'frozen'>) {
  const { digest, ...fields } = attempt
  const answer = attempt.programHash ? withoutProgram(frozen.answer) : frozen.answer
  return sha({ fields, answer, evidence: frozen.evidence })
}

// A crashed worker has no terminal reason. A worker stopped during shutdown
// reports "aborted". Preserve that distinction and never turn a submission into an interruption.
export function canInterrupt(reason?: Termination) {
  return reason === undefined || reason === 'aborted'
}
export async function interruptAttempt(record: AttemptRecord, message: string) {
  const { attempt, trace, frozen } = record
  ensure(canInterrupt(attempt.termination) && frozen.answer === undefined, '不能中断已交卷的作答')
  attempt.status = 'interrupted'
  attempt.error = message
  attempt.finishedAt ??= attempt.startedAt + Math.round(attempt.elapsedSeconds * 1000)
  if (trace)
    Object.assign(trace, { state: 'aborted', finishedAt: attempt.finishedAt, error: message })
  attempt.digest = await attemptDigest(record)
}

// The grading rules may change without changing the identity of the original submission.
export async function verifySubmission(
  q: QuestionRef,
  { attempt, frozen }: Pick<AttemptRecord, 'attempt' | 'frozen'>,
) {
  ensure(
    attempt.questionId === q.id &&
      attempt.executionId === (await executionIdentity(attempt.profileId, q)),
    '作答与题目或执行配置不一致',
  )
  const program = submittedProgram(frozen.answer)
  if (attempt.programHash && program !== undefined)
    ensure((await sha(program)) === attempt.programHash, '程序摘要不匹配')
  ensure((await attemptDigest({ attempt, frozen })) === attempt.digest, '冻结作答摘要有误')
}

export async function gradeRecord(
  runtime: QuestionRuntime,
  q: Question,
  record: AttemptRecord,
  sandbox: JsSandboxExecutor,
  imported = false,
): Promise<Evaluation> {
  const { attempt: a, frozen } = record
  ensure(a.status === 'submitted' || a.status === 'zero', '此作答未产生可评分结果')
  const program = a.programHash ? submittedProgram(frozen.answer) : undefined
  const skipped = !!a.programHash && (imported || program === undefined)
  const base: Evaluation = {
    id: crypto.randomUUID(),
    attemptId: a.id,
    created: Date.now(),
    graderVersion: runtime.graderVersion(q),
    source: imported ? 'verified' : 'local',
    programSkipped: skipped || undefined,
  }
  try {
    await verifySubmission(q, record)
    ensure((a.status === 'submitted') === (frozen.answer !== undefined), '答案与交卷状态不匹配')
    if (runtime.supportsProgram(q) && submittedProgram(frozen.answer) !== undefined)
      ensure(a.programHash, '程序缺少摘要')
    const grade = await runtime.evaluateQuestion(q, structuredClone(frozen), sandbox, {
      verifyProgram: !imported && !skipped,
    })
    ensure(
      grade.maxScore > 0 &&
        grade.score >= 0 &&
        grade.score <= grade.maxScore &&
        Number.isFinite(grade.maxScore),
      '无效评分',
    )
    return { ...base, grade }
  } catch (error) {
    return { ...base, error: error instanceof Error ? error.message : '评分异常' }
  }
}

export async function createRun(
  questions: QuestionRef[],
  profile: Profile,
  title: string,
): Promise<TestRun> {
  ensure(
    questions.length > 0 && new Set(questions.map((q) => q.id)).size === questions.length,
    '题号不能为空或重复',
  )
  const now = Date.now()
  return {
    id: crypto.randomUUID(),
    title: title.trim() || questions[0].title,
    created: now,
    updated: now,
    state: 'ready',
    questions: questions.map(({ id, title, version, contentHash }) => ({
      id,
      title,
      version,
      contentHash,
    })),
    profile: structuredClone(profile),
  }
}

export async function checkpoint(
  runtime: QuestionRuntime,
  trace: HarnessCaseRun,
  base: Pick<Attempt, 'id' | 'runId' | 'profileId' | 'executionId' | 'retryOf' | 'snapshotHash'>,
  q: Question,
  snapshot: AttemptRecord['snapshot'],
): Promise<AttemptRecord> {
  const frozen = { answer: trace.submission, evidence: trace.evidence }
  const program = runtime.supportsProgram(q) ? submittedProgram(frozen.answer) : undefined
  const status = outcome(trace.termination, trace.answerSource)
  const attempt: Attempt = {
    ...base,
    questionId: q.id,
    startedAt: trace.startedAt,
    finishedAt: trace.finishedAt,
    elapsedSeconds: trace.elapsedSeconds,
    usage: trace.usage,
    status,
    termination: trace.termination,
    answerSource: trace.answerSource,
    error: trace.error,
    programHash: program === undefined ? undefined : await sha(program),
    digest: '',
  }
  if (status !== 'running') attempt.digest = await attemptDigest({ attempt, frozen })
  return { attempt, snapshot, frozen, trace, evaluations: [] }
}
