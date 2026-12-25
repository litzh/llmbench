import { Dexie, type Table } from 'dexie'
import { ensure } from '@llmbench/common'
import {
  appendEvaluation,
  assertAttemptWrite,
  assertRunWrite,
  canImportRun,
  pack,
  resultRow,
  unpack,
  type AttemptRecord,
  type Evaluation,
  type ExperimentStore,
  type Packed,
  type ResultBundle,
  type ResultRow,
  type TestPlan,
  type TestRun,
} from '@llmbench/experiments'
import type { QuestionSet } from '@llmbench/questions'
import type { SavedSetup } from '@llmbench/harness-ui/chatSetup'

type Payload = Pick<AttemptRecord, 'snapshot' | 'frozen'>
// Preserve append order even when imported timestamps are skewed or two grades share a millisecond.
// Existing v1 rows lack an order and retain their previous chronological order.
type StoredEvaluation = Evaluation & { position?: number }

type Prepared = {
  row: ResultRow
  payload: Packed
  trace?: Packed
  assets: Map<string, string>
  evaluations: Evaluation[]
}

async function prepare(record: AttemptRecord): Promise<Prepared> {
  const { trace, evaluations, snapshot, frozen } = record
  const assets = new Map<string, string>()
  const payload = await pack({ snapshot, frozen }, assets)
  const body = trace ? await pack(trace, assets) : undefined
  const row = resultRow(record)
  return { row, payload, trace: body, assets, evaluations }
}

export class BrowserExperiments extends Dexie implements ExperimentStore {
  declare runs: Table<TestRun, string>
  declare plans: Table<TestPlan, string>
  declare sets: Table<QuestionSet, string>
  declare bindings: Table<SavedSetup, string>
  declare attempts: Table<ResultRow, string>
  declare payloads: Table<Packed, string>
  declare traces: Table<Packed, string>
  declare assets: Table<string, string>
  declare evaluations: Table<StoredEvaluation, string>

  constructor() {
    super('llmbench-experiments-v1')
    this.version(1).stores({
      runs: 'id,updated',
      plans: 'id,created',
      sets: 'id',
      bindings: '',
      attempts: 'id,runId,profileId,questionId,startedAt,[questionId+profileId]',
      payloads: '',
      traces: '',
      assets: '',
      evaluations: 'id,attemptId',
    })
  }

  async library() {
    const [runs, rows, plans, sets] = await Promise.all([
      this.runs.orderBy('updated').reverse().toArray(),
      this.attempts.orderBy('startedAt').reverse().toArray(),
      this.plans.orderBy('created').reverse().toArray(),
      this.sets.toArray(),
    ])
    return { runs, rows, plans, sets }
  }

  async saveRun(run: TestRun) {
    await this.transaction('rw', this.runs, async () => {
      assertRunWrite(await this.runs.get(run.id), run)
      await this.runs.put(run)
    })
  }

  private async putPrepared(
    { row, payload, trace, assets, evaluations }: Prepared,
    importing = false,
  ) {
    const run = await this.runs.get(row.runId)
    const existing = await this.attempts.get(row.id)
    assertAttemptWrite(run, existing, row, evaluations, importing)
    if (assets.size) {
      const hashes = Array.from(assets.keys())
      const known = await this.assets.bulkGet(hashes)
      const missing = hashes.filter((_, i) => known[i] === undefined)
      if (missing.length)
        await this.assets.bulkPut(
          missing.map((k) => assets.get(k)!),
          missing,
        )
    }
    await this.payloads.put(payload, row.id)
    if (trace) await this.traces.put(trace, row.id)
    else if (existing?.hasTrace) await this.traces.delete(row.id)
    if (evaluations.length)
      await this.evaluations.bulkAdd(evaluations.map((e, position) => ({ ...e, position })))
    await this.attempts.put(row)
  }

  async saveAttempt(record: AttemptRecord) {
    const data = await prepare(record)
    await this.transaction(
      'rw',
      [this.runs, this.attempts, this.traces, this.assets, this.payloads, this.evaluations],
      () => this.putPrepared(data),
    )
  }

  async saveEvaluation(evaluation: Evaluation) {
    await this.transaction('rw', this.attempts, this.evaluations, async () => {
      const a = await this.attempts.get(evaluation.attemptId)
      const history = await this.history(evaluation.attemptId)
      const next = appendEvaluation(a, history, evaluation)
      await this.evaluations.add({ ...evaluation, position: history.length })
      await this.attempts.put(next.row)
    })
  }

  private async history(id: string): Promise<Evaluation[]> {
    const values = await this.evaluations.where('attemptId').equals(id).sortBy('created')
    return values
      .sort((a, b) => (a.position ?? -1) - (b.position ?? -1))
      .map(({ position, ...evaluation }) => evaluation)
  }

  async load(id: string, withTrace = true): Promise<AttemptRecord> {
    const [row, payload, trace, evaluations] = await Promise.all([
      this.attempts.get(id),
      this.payloads.get(id),
      withTrace ? this.traces.get(id) : undefined,
      this.history(id),
    ])
    ensure(row && payload, '未找到作答记录')
    const { evaluation, hasTrace, ...attempt } = row
    const refs = [...new Set([...payload.refs, ...(trace?.refs ?? [])].map((r) => r.hash))]
    const values = await this.assets.bulkGet(refs)
    const assets = new Map(refs.map((k, i) => [k, values[i]!]))
    return {
      ...unpack<Payload>(payload, assets),
      attempt,
      trace: trace ? unpack(trace, assets) : undefined,
      evaluations,
    }
  }

  async importResults(bundle: ResultBundle) {
    const items = await Promise.all(bundle.records.map(prepare))
    await this.transaction(
      'rw',
      [this.runs, this.attempts, this.traces, this.assets, this.payloads, this.evaluations],
      async () => {
        for (const r of bundle.runs) {
          const old = await this.runs.get(r.id)
          ensure(canImportRun(old, r), '批次冲突，请重新检查结果包')
          if (!old) await this.runs.add({ ...r, imported: true })
        }
        for (const item of items) await this.putPrepared(item, true)
      },
    )
  }
}
