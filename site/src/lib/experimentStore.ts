import Dexie, { type Table } from 'dexie'
import { ensure } from '../../../packages/engine/types.ts'
import { pack, unpack, type Packed } from '../../../packages/engine/experiments/artifacts.ts'
import { currentEvaluation } from '../../../packages/engine/experiments/results.ts'
import type { ExperimentWriter } from '../../../packages/engine/experiments/queue.ts'
import type {
  AttemptRecord,
  ResultBundle,
  ResultRow,
  TestRun,
  TestPlan,
  Evaluation,
} from '../../../packages/engine/experiments/types.ts'
import type { QuestionSet } from '../../../packages/engine/questions/types.ts'
import type { SavedSetup } from './chatSetup'

type Payload = Pick<AttemptRecord, 'snapshot' | 'frozen'>
type Prepared = {
  row: ResultRow
  payload: Packed
  trace?: Packed
  assets: Map<string, string>
  evaluations: Evaluation[]
}

async function prepare(record: AttemptRecord): Promise<Prepared> {
  const { attempt, trace, evaluations, snapshot, frozen } = record
  const assets = new Map<string, string>()
  const payload = await pack({ snapshot, frozen }, assets)
  const body = trace ? await pack(trace, assets) : undefined
  const row = { ...attempt, hasTrace: !!trace, evaluation: currentEvaluation(evaluations) }
  return { row, payload, trace: body, assets, evaluations }
}

export class BrowserExperiments extends Dexie implements ExperimentWriter {
  declare runs: Table<TestRun, string>
  declare plans: Table<TestPlan, string>
  declare sets: Table<QuestionSet, string>
  declare bindings: Table<SavedSetup, string>
  declare attempts: Table<ResultRow, string>
  declare payloads: Table<Packed, string>
  declare traces: Table<Packed, string>
  declare assets: Table<string, string>
  declare evaluations: Table<Evaluation, string>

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
    await this.runs.put(run)
  }

  private async putPrepared({ row, payload, trace, assets, evaluations }: Prepared) {
    const existing = await this.attempts.get(row.id)
    ensure(!existing || existing.status === 'running', '作答已冻结，无法覆盖')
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
    if (evaluations.length) await this.evaluations.bulkAdd(evaluations)
    await this.attempts.put(row)
  }

  async saveAttempt(record: AttemptRecord) {
    const data = await prepare(record)
    await this.transaction(
      'rw',
      [this.attempts, this.traces, this.assets, this.payloads, this.evaluations],
      () => this.putPrepared(data),
    )
  }

  async saveEvaluation(evaluation: Evaluation) {
    await this.transaction('rw', this.attempts, this.evaluations, async () => {
      const a = await this.attempts.get(evaluation.attemptId)
      ensure(a && a.status !== 'running', '未找到冻结作答')
      await this.evaluations.add(evaluation)
      await this.attempts.put({ ...a, evaluation })
    })
  }

  async load(id: string, withTrace = true): Promise<AttemptRecord> {
    const [row, payload, trace, evaluations] = await Promise.all([
      this.attempts.get(id),
      this.payloads.get(id),
      withTrace ? this.traces.get(id) : undefined,
      this.evaluations.where('attemptId').equals(id).sortBy('created'),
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
          if (!old) await this.runs.add({ ...r, imported: true })
          else ensure(old.imported && old.profile.id === r.profile.id, '批次冲突，请重新检查结果包')
        }
        for (const item of items) {
          ensure(!(await this.attempts.get(item.row.id)), '记录已存在，请重新检查结果包')
          await this.putPrepared(item)
        }
      },
    )
  }
}
