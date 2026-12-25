import { ensure, sha } from '@llmbench/common'
import { preflightCase, runHarnessCase, type HarnessRunHost } from '@llmbench/harness'
import { createQuestionTask, questionConfigErrors, type Question } from '../questions/index.ts'
import { checkpoint, executionIdentity, gradeRecord, makeProfile } from './attempt.ts'
import { sameQuestion } from './results.ts'
import type { Attempt, AttemptRecord, Evaluation, TestRun } from './types.ts'

/** Writes are awaited before the next paid request. Store implementations must reject on failure. */
export interface ExperimentWriter {
  saveRun(run: TestRun): Promise<void>
  saveAttempt(record: AttemptRecord): Promise<void>
  saveEvaluation(evaluation: Evaluation): Promise<void>
}
export interface QueueOptions {
  run: TestRun
  questions: Question[]
  host: HarnessRunHost
  previous: Attempt[]
  writer: ExperimentWriter
  pauseRequested(): boolean
}

export function preflightJob(run: TestRun, q: Question, host: HarnessRunHost) {
  const { config } = run.profile
  ensure(!run.imported, '导入批次只读')
  const ref = run.questions.find((item) => item.id === q.id)
  ensure(ref && sameQuestion(q, ref), '题目版本有变化，请新建测试')
  const issues = questionConfigErrors(q, config)
  ensure(!issues.length, issues.join('，'))
  const task = createQuestionTask(q)
  preflightCase(task, config, host)
  return task
}

/** One isolated attempt. The caller owns scheduling and run-level state. */
export function prepareJob(
  run: TestRun,
  q: Question,
  host: HarnessRunHost,
  previous: Attempt[],
  writer: Pick<ExperimentWriter, 'saveAttempt' | 'saveEvaluation'>,
) {
  const { config, id: profileId } = run.profile
  const task = preflightJob(run, q, host)
  return async () => {
    // Freeze the actual invocation's materials, including any per-attempt data.
    const session = task.createSession({ ...config.capabilities })
    const snapshot = structuredClone(session.input)
    const retryOf = previous
      .filter((a) => a.runId === run.id && a.questionId === q.id)
      .sort((a, b) => b.startedAt - a.startedAt)[0]?.id
    const base = {
      id: crypto.randomUUID(),
      runId: run.id,
      profileId,
      executionId: await executionIdentity(profileId, q),
      retryOf,
      snapshotHash: await sha(snapshot),
    }
    let saved: AttemptRecord | undefined
    await runHarnessCase({ ...task, createSession: () => session }, config, {
      ...host,
      deferGrading: true,
      async onCaseUpdate(trace) {
        saved = await checkpoint(trace, base, q, snapshot)
        await writer.saveAttempt(saved)
      },
    })
    ensure(saved, '未保存交卷结果')
    if (saved.attempt.status === 'submitted' || saved.attempt.status === 'zero') {
      const evaluation = await gradeRecord(q, saved, host.sandbox)
      await writer.saveEvaluation(evaluation)
    }

    return saved
  }
}
export async function prepareQueue({
  run,
  questions,
  host,
  previous,
  writer,
  pauseRequested,
}: QueueOptions) {
  const { config, id: profileId } = run.profile
  ensure(!run.imported, '导入批次只读，请复制配置重新测试')
  ensure(
    (await makeProfile(config, host)).id === profileId,
    '参测配置或模型连接已改变，请复制配置新建测试',
  )
  ensure(
    questions.length && new Set(questions.map((q) => q.id)).size === questions.length,
    '测试题号为空或重复',
  )
  const errors: string[] = []
  const jobs = questions.map((q) => {
    try {
      return prepareJob(run, q, host, previous, writer)
    } catch (e) {
      errors.push(q.id + ' · ' + (e instanceof Error ? e.message : '预检失败'))
    }
  })
  ensure(!errors.length, errors.join('。'))
  return async function execute() {
    const update = (state: TestRun['state']) =>
      writer.saveRun({ ...run, state, updated: Date.now() })
    await update('running')
    try {
      let completed = 0
      for (const job of jobs) {
        if (host.signal.aborted || pauseRequested()) break
        await job!()
        completed++
      }
      const pending = run.questions.some(
        (q) =>
          !questions.some((job) => job.id === q.id) &&
          !previous.some((a) => a.runId === run.id && a.questionId === q.id),
      )
      await update(
        host.signal.aborted
          ? 'aborted'
          : completed < jobs.length || pending
            ? 'paused'
            : 'completed',
      )
    } catch (e) {
      await update('interrupted').catch(() => {})
      throw e
    }
  }
}
