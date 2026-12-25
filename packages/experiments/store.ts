import { canonical, ensure } from '@llmbench/common'
import { currentEvaluation } from './results.ts'
import type {
  Attempt,
  AttemptRecord,
  Evaluation,
  ResultBundle,
  ResultRow,
  TestRun,
} from './types.ts'

type MaybePromise<T> = T | Promise<T>

/** The queue awaits every write, including synchronous hosts, before the next model request. */
export interface ExperimentWriter {
  saveRun(run: TestRun): MaybePromise<void>
  saveAttempt(record: AttemptRecord): MaybePromise<void>
  saveEvaluation(evaluation: Evaluation): MaybePromise<void>
}

export interface ExperimentIndex {
  runs: TestRun[]
  rows: ResultRow[]
}

export interface ExperimentStore extends ExperimentWriter {
  library(): MaybePromise<ExperimentIndex>
  load(id: string, withTrace?: boolean): MaybePromise<AttemptRecord>
  /** Atomically commit the accepted subset returned by inspectResults. */
  importResults(bundle: ResultBundle): MaybePromise<void>
}

function sameRun(a: TestRun, b: TestRun) {
  return a.profile.id === b.profile.id && canonical(a.questions) === canonical(b.questions)
}

export function assertRunWrite(old: TestRun | undefined, run: TestRun) {
  ensure(
    !run.imported &&
      (!old ||
        (!old.imported && sameRun(old, run) && canonical(old.profile) === canonical(run.profile))),
    '批次冲突或只读',
  )
}

export function canImportRun(old: TestRun | undefined, run: TestRun) {
  return !old || (!!old.imported && sameRun(old, run))
}

export function assertAttemptWrite(
  run: TestRun | undefined,
  existing: Attempt | undefined,
  attempt: Attempt,
  evaluations: Evaluation[],
  importing = false,
): asserts run is TestRun {
  ensure(
    run &&
      run.id === attempt.runId &&
      run.profile.id === attempt.profileId &&
      run.questions.some((q) => q.id === attempt.questionId),
    '作答与批次不匹配',
  )
  if (importing) {
    ensure(run.imported && !existing && attempt.status !== 'running', '记录冲突，请重新检查结果包')
  } else {
    ensure(!run.imported, '导入批次只读')
    ensure(
      !existing ||
        (existing.status === 'running' &&
          existing.runId === attempt.runId &&
          existing.questionId === attempt.questionId &&
          existing.executionId === attempt.executionId &&
          existing.snapshotHash === attempt.snapshotHash),
      '作答已冻结或冲突',
    )
  }
  if (attempt.status === 'running') ensure(!evaluations.length, '进行中的作答不能评分')
  else ensure(attempt.digest, '冻结作答缺少摘要')
  ensure(
    evaluations.every((e) => e.attemptId === attempt.id),
    '评分记录归属错误',
  )
  ensure(new Set(evaluations.map((e) => e.id)).size === evaluations.length, '重复评分')
}

export function resultRow({ attempt, trace, evaluations }: AttemptRecord): ResultRow {
  return { ...attempt, hasTrace: !!trace, evaluation: currentEvaluation(evaluations) }
}

export function appendEvaluation(
  row: ResultRow | undefined,
  history: Evaluation[],
  evaluation: Evaluation,
) {
  ensure(row && row.id === evaluation.attemptId && row.status !== 'running', '未找到冻结作答')
  ensure(!history.some((e) => e.id === evaluation.id), '重复评分')
  const evaluations = [...history, evaluation]
  return { evaluations, row: { ...row, evaluation: currentEvaluation(evaluations) } }
}

/** Temporary storage has the same snapshot and conflict semantics as durable hosts. */
export class MemoryExperiments implements ExperimentStore {
  private runs = new Map<string, TestRun>()
  private records = new Map<string, AttemptRecord>()

  library(): ExperimentIndex {
    return structuredClone({
      runs: [...this.runs.values()].sort((a, b) => b.updated - a.updated),
      rows: [...this.records.values()].map(resultRow).sort((a, b) => b.startedAt - a.startedAt),
    })
  }

  load(id: string, withTrace = true) {
    const record = this.records.get(id)
    ensure(record, '未找到作答记录')
    return structuredClone(withTrace ? record : { ...record, trace: undefined })
  }

  saveRun(run: TestRun) {
    assertRunWrite(this.runs.get(run.id), run)
    this.runs.set(run.id, structuredClone(run))
  }

  saveAttempt(record: AttemptRecord) {
    const { attempt, evaluations } = record
    assertAttemptWrite(
      this.runs.get(attempt.runId),
      this.records.get(attempt.id)?.attempt,
      attempt,
      evaluations,
    )
    this.records.set(attempt.id, structuredClone(record))
  }

  saveEvaluation(evaluation: Evaluation) {
    const record = this.records.get(evaluation.attemptId)
    ensure(record, '未找到冻结作答')
    const { evaluations } = appendEvaluation(
      resultRow(record),
      record.evaluations,
      structuredClone(evaluation),
    )
    record.evaluations = evaluations
  }

  importResults(bundle: ResultBundle) {
    // Stage on private maps so a conflict in the last record cannot partially import a batch.
    const runs = new Map(this.runs)
    const records = new Map(this.records)
    for (const run of bundle.runs) {
      const old = runs.get(run.id)
      ensure(canImportRun(old, run), '批次冲突，请重新检查结果包')
      if (!old) runs.set(run.id, structuredClone({ ...run, imported: true }))
    }
    for (const record of bundle.records) {
      const { attempt, evaluations } = record
      assertAttemptWrite(
        runs.get(attempt.runId),
        records.get(attempt.id)?.attempt,
        attempt,
        evaluations,
        true,
      )
      records.set(attempt.id, structuredClone(record))
    }
    this.runs = runs
    this.records = records
  }
}
