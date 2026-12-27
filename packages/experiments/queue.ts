import { ensure, sha } from '@llmbench/common'
import { preflightCase, runHarnessCase, type HarnessRunHost } from 'web-harness'
import { questionConfigErrors, type Question, type QuestionRuntime } from '@llmbench/questions'
import { checkpoint, executionIdentity, gradeRecord, makeProfile } from './attempt.ts'
import { sameQuestion } from './results.ts'
import type { Attempt, AttemptRecord, TestRun } from './types.ts'
import type { ExperimentWriter } from './store.ts'

export interface QueueOptions {
  run: TestRun
  questions: Question[]
  host: HarnessRunHost
  previous: Attempt[]
  writer: ExperimentWriter
  pauseRequested(): boolean
}

export function preflightJob(
  runtime: QuestionRuntime,
  run: TestRun,
  q: Question,
  host: HarnessRunHost,
) {
  const { config } = run.profile
  ensure(!run.imported, '导入批次只读')
  ensure(
    !host.debug && !host.chat && !host.extraBody,
    '评测任务禁止注入调试操作、聊天历史或额外请求参数',
  )
  const ref = run.questions.find((item) => item.id === q.id)
  ensure(ref && sameQuestion(q, ref), '题目版本有变化，请新建测试')
  const issues = questionConfigErrors(q, config)
  ensure(!issues.length, issues.join('，'))
  const task = runtime.createQuestionTask(q)
  preflightCase(task, config, host)
  return task
}

/** One isolated attempt. The caller owns scheduling and run-level state. */
export function prepareJob(
  runtime: QuestionRuntime,
  run: TestRun,
  q: Question,
  host: HarnessRunHost,
  previous: Attempt[],
  writer: Pick<ExperimentWriter, 'saveAttempt' | 'saveEvaluation'>,
) {
  const { config, id: profileId } = run.profile
  const task = preflightJob(runtime, run, q, host)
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
      debug: undefined,
      chat: undefined,
      extraBody: undefined,
      deferGrading: true,
      async onCaseUpdate(trace) {
        saved = await checkpoint(runtime, trace, base, q, snapshot)
        await writer.saveAttempt(saved)
      },
    })
    ensure(saved, '未保存交卷结果')
    if (saved.attempt.status === 'submitted' || saved.attempt.status === 'zero') {
      const evaluation = await gradeRecord(runtime, q, saved, host.sandbox)
      await writer.saveEvaluation(evaluation)
    }

    return saved
  }
}
export async function prepareQueue(
  runtime: QuestionRuntime,
  { run, questions, host, previous, writer, pauseRequested }: QueueOptions,
) {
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
      return prepareJob(runtime, run, q, host, previous, writer)
    } catch (e) {
      errors.push(q.id + ' · ' + (e instanceof Error ? e.message : '预检失败'))
    }
  })
  ensure(!errors.length, errors.join('。'))
  return async function execute() {
    const update = async (state: TestRun['state']) =>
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
