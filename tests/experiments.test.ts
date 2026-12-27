import test from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { strFromU8, unzipSync, zipSync } from 'fflate'
import { readQuestions } from '@llmbench/publishing/questions'
import { optionsSchema } from '@llmbench/model'
import { presetForTier, type HarnessRunHost } from 'web-harness'
import { createNodeSandbox } from 'web-harness/node'
import {
  type AttemptRecord,
  type ResultBundle,
  type TestRun,
  type ResultRow,
  createRun,
  makeProfile,
  attemptDigest,
  exportResults,
  readResults,
  compareResults,
  currentEvaluation,
  resultsCsv,
} from '@llmbench/experiments'
import { gradeRecord, inspectResults, prepareQueue } from '@llmbench/catalog'

const { questions: bank } = await readQuestions(resolve('content'))
const questions = bank.filter((q) => Number(q.id.slice(1)) <= 6)
const config = presetForTier('L4')
const sandbox = createNodeSandbox()
const demo: HarnessRunHost = {
  mode: 'demo',
  sandbox,
  systemPrompt: '只用于本机的系统提示词',
  options: optionsSchema.parse({ model: 'offline' }),
  signal: new AbortController().signal,
}
const manual: HarnessRunHost = { ...demo, mode: 'manual', manual: async () => ({ text: '233168' }) }
async function suite(host = demo, selected = questions) {
  const profile = await makeProfile(config, host)
  const run = await createRun(selected, profile, '测试批次')
  const bundle: ResultBundle = { runs: [run], records: [] }
  const events: string[] = []
  const writer: import('@llmbench/experiments').ExperimentWriter = {
    async saveRun(r: TestRun) {
      bundle.runs = [r]
    },
    async saveAttempt(record) {
      if (record.attempt.status === 'running') return
      events.push('freeze')
      bundle.records.push(record)
    },
    async saveEvaluation(e) {
      events.push('grade')
      const record = bundle.records.find((r) => r.attempt.id === e.attemptId)!
      assert.ok(record.attempt.digest)
      record.evaluations.push(e)
    },
  }
  const queue = (qs = selected, pauseRequested = () => false) =>
    prepareQueue({
      run: bundle.runs[0],
      questions: qs,
      host,
      previous: bundle.records.map((r) => r.attempt),
      writer,
      pauseRequested,
    })
  return { queue, bundle, events, writer }
}
const row = (r: AttemptRecord): ResultRow => ({
  ...r.attempt,
  hasTrace: !!r.trace,
  evaluation: currentEvaluation(r.evaluations),
})
const lookup = async (id: string) => bank.find((q) => q.id === id)
const empty = { runs: [], rows: [] }

test('正式评测不接受工作台的调试干预、会话上下文和未计入配置的扩展参数', async () => {
  for (const field of [
    { debug: () => undefined },
    { chat: { history: [] } },
    { extraBody: { seed: 8 } },
  ]) {
    const { bundle, queue } = await suite({ ...demo, ...field }, questions.slice(0, 1))
    await assert.rejects(queue(), /禁止注入/)
    assert.equal(bundle.records.length, 0)
  }
})

test('six tasks run independently offline, freeze before grading and round-trip with traces', async () => {
  const { bundle, queue, events } = await suite()
  await (
    await queue()
  )()
  assert.equal(bundle.runs[0].state, 'completed')
  assert.equal(bundle.records.length, 6)
  assert.deepEqual(events, Array(6).fill(['freeze', 'grade']).flat())
  for (const record of bundle.records) {
    assert.ok(row(record).evaluation?.grade?.passed, JSON.stringify(row(record)))
    assert.equal(record.trace?.grade, undefined)
  }
  const bytes = await exportResults(bundle, { traces: true })
  const files = unzipSync(bytes)
  assert.ok(Object.keys(files).some((path) => path.startsWith('artifacts/')))
  assert.ok(Object.values(files).every((v) => !strFromU8(v).includes(demo.systemPrompt!)))
  const loaded = await readResults(bytes)
  const { report, accepted } = await inspectResults(loaded, empty, lookup, sandbox)
  assert.equal(report.added, 6)
  assert.equal(report.mismatch, 0)
  for (const [i, r] of accepted.records.entries()) {
    assert.equal(row(r).evaluation?.source, 'verified')
    assert.equal(row(r).evaluation?.grade?.passed, true)
    assert.equal(r.attempt.digest, bundle.records[i].attempt.digest)
    assert.equal(r.trace?.turns.length, bundle.records[i].trace?.turns.length)
  }
  const summary = compareResults(
    accepted.runs,
    accepted.records.map(row),
    questions.map((q) => q.id),
    'mean',
    questions,
  )
  assert.equal(summary[0].score, 1)
  assert.match(resultsCsv(accepted.runs, accepted.records.map(row)), /Q0001/)
  files[Object.keys(files).find((p) => p.startsWith('attempts/'))!][18] ^= 1
  await assert.rejects(readResults(zipSync(files)), /校验失败/)
})
test('pausing preserves completed work, retry appends a new ID, mean is weighted by question', async () => {
  const { bundle, queue } = await suite(
    {
      ...manual,
      manual: async (view) => ({ text: view.caseId === 'Q0002' ? '1.41421356237' : '233168' }),
    },
    questions.slice(0, 2),
  )
  await (
    await queue(undefined, () => !!bundle.records.length)
  )()
  assert.equal(bundle.runs[0].state, 'paused')
  assert.equal(bundle.records.length, 1)
  await (
    await queue([questions[1]])
  )()
  const first = bundle.records[0].attempt
  await (
    await queue([questions[0]])
  )()
  const retry = bundle.records[2].attempt
  assert.notEqual(first.id, retry.id)
  assert.equal(retry.retryOf, first.id)
  const rows = bundle.records.map(row)
  rows[2].evaluation!.grade!.score = 0
  rows[2].startedAt = first.startedAt + 1
  const ids = ['Q0001', 'Q0002']
  assert.equal(compareResults(bundle.runs, rows, ids)[0].score, 0.75)
  assert.equal(compareResults(bundle.runs, rows, ids, 'first')[0].score, 1)
  assert.equal(compareResults(bundle.runs, rows, [...ids, 'Q0003'])[0].score, undefined)
})
test('request failures are missing, invalid final answers score zero, a failed write stops before grading', async () => {
  const invalid = await suite(
    { ...manual, manual: async () => ({ text: 'not an integer' }) },
    questions.slice(0, 1),
  )
  await (
    await invalid.queue()
  )()
  assert.equal(row(invalid.bundle.records[0]).evaluation?.grade?.score, 0)
  let count = 0
  const bad = await suite(
    {
      ...demo,
      mode: 'live',
      baseUrl: 'https://example.test/v1',
      send: async () => {
        count++
        throw Error('bad request')
      },
    },
    questions.slice(0, 1),
  )
  await (
    await bad.queue()
  )()
  assert.equal(count, 1)
  assert.equal(row(bad.bundle.records[0]).status, 'unavailable')
  assert.equal(bad.bundle.records[0].evaluations.length, 0)
  const fault = await suite(manual)
  fault.writer.saveAttempt = async (r) => {
    if (r.attempt.status !== 'running') throw Error('disk full')
  }
  await assert.rejects((await fault.queue())(), /disk full/)
  assert.deepEqual(fault.events, [])
  assert.equal(fault.bundle.runs[0].state, 'interrupted')
})
test('preflight rejects stale questions and mode changes before work, identity includes prompt and tool limits', async () => {
  const suite1 = await suite()
  await assert.rejects(suite1.queue([questions[0], { ...questions[1], version: 77 }]), /版本/)
  assert.equal(suite1.bundle.records.length, 0)
  const p = suite1.bundle.runs[0].profile
  assert.notEqual((await makeProfile(config, { ...demo, systemPrompt: 'new' })).id, p.id)
  assert.notEqual(
    (await makeProfile({ ...config, limits: { ...config.limits, toolLimits: { query: 1 } } }, demo))
      .id,
    p.id,
  )
  suite1.bundle.runs[0].profile = await makeProfile(config, manual)
  await assert.rejects(suite1.queue(), /配置/)
})
test('import rejects conflicting and duplicate records, keeps unavailable versions out of scoring and regrades claimed scores', async () => {
  const { bundle, queue } = await suite(manual, questions.slice(0, 1))
  await (
    await queue()
  )()
  const r = bundle.records[0]
  r.evaluations[0].grade!.score = 0
  const copy = await readResults(await exportResults(bundle))
  assert.equal(copy.records[0].trace, undefined)
  const { report, accepted } = await inspectResults(copy, empty, lookup, sandbox)
  assert.equal(report.mismatch, 1)
  assert.equal(row(accepted.records[0]).evaluation?.grade?.score, 1)
  assert.equal(
    (await inspectResults(copy, { runs: [], rows: [row(r)] }, lookup, sandbox)).report.duplicate,
    1,
  )
  assert.equal(
    (
      await inspectResults(
        copy,
        { runs: [], rows: [{ ...row(r), digest: 'other' }] },
        lookup,
        sandbox,
      )
    ).report.conflict,
    1,
  )
  const stale = await inspectResults(copy, empty, async () => undefined, sandbox)
  assert.equal(stale.report.incompatible, 1)
  assert.equal(
    compareResults(stale.accepted.runs, stale.accepted.records.map(row), ['Q0001'])[0].coverage,
    0,
  )
  r.frozen.answer = 0
  await assert.rejects(readResults(await exportResults(bundle)), /冻结作答/)
})
test('export can omit submitted programs, import never runs them, explicit regrade can use isolated QuickJS', async () => {
  const q = questions[4]
  const { bundle, queue } = await suite(demo, [q])
  await (
    await queue()
  )()
  const r = bundle.records[0]
  const a = r.frozen.answer as { program: string }
  a.program = 'function solve(input) { return 999 /* test-only */ }'
  const { sha } = await import('@llmbench/common')
  r.attempt.programHash = await sha(a.program)
  r.attempt.digest = await attemptDigest(r)
  const omitted = await readResults(await exportResults(bundle, { traces: true }))
  assert.doesNotMatch(JSON.stringify(omitted), /test-only/)
  const full = await readResults(await exportResults(bundle, { programs: true }))
  let calls = 0
  const imported = await inspectResults(full, empty, lookup, async () => {
    calls++
    throw Error('unexpected')
  })
  assert.equal(calls, 0)
  assert.equal(row(imported.accepted.records[0]).evaluation?.programSkipped, true)
  assert.equal((await gradeRecord(q, r, sandbox)).grade?.metrics?.programTotal, 64)
})

test('preflight checks every selected task before starting a model request', async () => {
  let calls = 0
  const host: HarnessRunHost = {
    ...demo,
    mode: 'live',
    baseUrl: 'https://example.test/v1',
    supportsImages: false,
    send: async () => {
      calls++
      throw Error('unexpected')
    },
  }
  const check = await suite(host, questions.slice(0, 4))
  await assert.rejects(check.queue(), /Q0003.*图片/)
  await assert.rejects(
    (await suite({ ...host, supportsTools: false }, questions.slice(0, 1))).queue(),
    /工具调用/,
  )
  assert.equal(calls, 0)
  assert.deepEqual(check.events, [])
})

test('a short private prompt never changes trace references or answer data, scored versions stay distinct', async () => {
  const { bundle, queue } = await suite({ ...demo, systemPrompt: 'a' }, [
    questions[0],
    questions[4],
  ])
  await (
    await queue()
  )()
  const copy = await readResults(await exportResults(bundle, { traces: true }))
  assert.equal(copy.runs[0].profile.systemPrompt, undefined)
  assert.match(copy.records[0].trace!.turns[0].context!.systemPrompt, /^\[REDACTED\]/)
  const updated = questions.map((q) => ({ ...q, gradingHash: '0'.repeat(64) }))
  const result = compareResults(bundle.runs, bundle.records.map(row), ['Q0001'], 'mean', updated)
  assert.equal(result[0].coverage, 0)
  assert.equal(result[0].score, undefined)
})
