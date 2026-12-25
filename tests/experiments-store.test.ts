import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { canonical } from '@llmbench/common'
import {
  MemoryExperiments,
  compareResults,
  createExperiments,
  createRun,
  exportResults,
  makeProfile,
  readResults,
  type ExperimentStore,
} from '@llmbench/experiments'
import { createQuestionRegistry, staticQuestionType } from '@llmbench/questions'
import { presetForTier, type HarnessRunHost } from '@llmbench/harness'
import { modelConfigSchema } from '@llmbench/model'
import { Workspace } from '../packages/engine/local/workspace.ts'

const registry = createQuestionRegistry([staticQuestionType])
const { gradeRecord, inspectResults, prepareQueue } = createExperiments(registry)
const host: HarnessRunHost = {
  mode: 'demo',
  options: modelConfigSchema.parse({ model: 'offline' }),
  sandbox: async () => assert.fail('静态题不运行程序'),
  signal: new AbortController().signal,
}

async function question(answer = 'a') {
  const spec = registry.questionSourceSchema.parse({
    id: 'Q9100',
    title: '名称',
    type: 'static',
    version: 1,
    prompt: 'prompt.md',
    answer: { type: 'object', properties: { program: { type: 'string' } } },
    grading: { type: 'exact' },
  })
  return registry.materializeQuestion(
    spec,
    '请填写名称',
    { expected: { program: answer } },
    async () => assert.fail(),
  )
}

function workspace(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'llmbench-experiment-store-'))
  const db = new Workspace(root, process.cwd())
  t.after(() => {
    db.close()
    rmSync(root, { recursive: true, force: true })
  })
  return db
}

async function execute(writer: ExperimentStore) {
  const q = await question()
  const profile = await makeProfile(presetForTier('L0'), host)
  const run = await createRun([q], profile, q.title)
  const start = await prepareQueue({
    run,
    host,
    questions: [q],
    writer,
    previous: [],
    pauseRequested: () => false,
  })
  await start()
  return q
}

for (const [name, create] of [
  ['内存', () => new MemoryExperiments()],
  ['SQLite', workspace],
] as const) {
  test(name + ' 固定批次与答案，导入分数不能覆盖独立评价', async (t) => {
    const store: ExperimentStore = create(t)
    const q = await execute(store)
    const {
      runs: [run],
      rows: [row],
    } = await store.library()
    assert.equal(run.state, 'completed')
    assert.equal(row.evaluation?.grade?.score, 1)
    assert.equal(row.programHash, undefined)
    const record = await store.load(row.id)
    assert.ok(record.trace)
    record.frozen.answer = null
    await assert.rejects(async () => store.saveAttempt(record), /冻结/)
    assert.match((await gradeRecord(q, record, host.sandbox)).error!, /冻结作答摘要/)
    const original = await store.load(row.id, false)
    assert.equal(original.trace, undefined)
    assert.deepEqual(original.frozen.answer, { program: 'a' })
    const revision = await question('b')
    assert.equal(q.contentHash, revision.contentHash)
    assert.notEqual(q.gradingHash, revision.gradingHash)
    const incompatible = await gradeRecord({ ...q, version: 2 }, original, host.sandbox)
    assert.match(incompatible.error!, /作答与题目/)
    const updated = await gradeRecord(revision, original, host.sandbox)
    assert.equal(updated.grade?.score, 0)
    await store.saveEvaluation(updated)
    await assert.rejects(async () => store.saveEvaluation(updated), /重复评分/)
    await store.saveEvaluation({
      ...original.evaluations[0],
      id: crypto.randomUUID(),
      source: 'imported',
    })
    const history = (await store.load(row.id)).evaluations
    assert.deepEqual(
      history.map((e) => [e.source, e.grade?.score]),
      [
        ['local', 1],
        ['local', 0],
        ['imported', 1],
      ],
    )
    const { runs, rows } = await store.library()
    assert.equal(rows[0].evaluation?.id, updated.id)
    assert.equal(compareResults(runs, rows, [q.id], 'mean', [q])[0].coverage, 0)
    assert.equal(compareResults(runs, rows, [q.id], 'mean', [revision])[0].score, 0)
    run.questions[0].version++
    await assert.rejects(async () => store.saveRun(run), /批次冲突/)
    assert.equal((await store.library()).runs[0].questions[0].version, q.version)
  })

  test(name + ' 导入 ZIP 原子提交，拒绝重复确认和只读批次变更', async (t) => {
    const source = new MemoryExperiments()
    const q = await execute(source)
    const { runs, rows } = source.library()
    const record = source.load(rows[0].id)
    const bytes = await exportResults({ runs, records: [record] }, { traces: true })
    const bundle = await readResults(bytes)
    const target: ExperimentStore = create(t)
    const inspect = async () =>
      inspectResults(bundle, await target.library(), async () => q, host.sandbox)
    const { accepted } = await inspect()
    assert.equal(accepted.records.length, 1)
    const first = accepted.records[0]
    await assert.rejects(
      async () => target.importResults({ ...accepted, records: [first, first] }),
      /冲突/,
    )
    assert.equal((await target.library()).runs.length, 0)
    assert.equal((await target.library()).rows.length, 0)
    await target.importResults(accepted)
    await assert.rejects(async () => target.importResults(accepted), /冲突/)
    const again = await inspect()
    assert.equal(again.report.duplicate, 1)
    assert.equal(again.report.added, 0)
    const loaded = await target.load(record.attempt.id)
    assert.deepEqual(loaded.frozen.answer, { program: 'a' })
    assert.equal(loaded.attempt.digest, record.attempt.digest)
    assert.deepEqual(
      loaded.evaluations.map((e) => e.source),
      ['imported', 'verified'],
    )
    await assert.rejects(async () => target.saveAttempt(loaded), /只读/)
    await assert.rejects(async () => target.saveRun(runs[0]), /只读/)
    const regraded = await gradeRecord(q, loaded, host.sandbox)
    await target.saveEvaluation(regraded)
    const final = await target.load(record.attempt.id)
    // SQLite and the ZIP serialize JSON, so optional undefined properties may be absent.
    assert.equal(canonical(final.evaluations), canonical([...loaded.evaluations, regraded]))
    const zip = await exportResults({ runs: accepted.runs, records: [final] }, { traces: true })
    assert.equal(canonical((await readResults(zip)).records), canonical([final]))
  })
}
