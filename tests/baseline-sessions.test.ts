import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import test from 'node:test'
import { readQuestions } from '../packages/cli/questions.ts'
import { optionsSchema } from '../packages/engine/types.ts'
import {
  isAgentSession,
  parseBackupBytes,
  presetForTier,
  replayFiles,
  resolveContext,
  sendAgentMessage,
  type HarnessRunHost,
  type HarnessRunRecord,
} from '../packages/engine/harness/index.ts'
import { createNodeSandbox } from '../packages/engine/harness/node-sandbox.ts'
import { createRun, makeProfile } from '../packages/engine/experiments/attempt.ts'
import {
  exportResults,
  inspectResults,
  readResults,
} from '../packages/engine/experiments/archive.ts'
import { prepareQueue, type ExperimentWriter } from '../packages/engine/experiments/queue.ts'
import type { AttemptRecord } from '../packages/engine/experiments/types.ts'

// Original v0.5 exports (8c11c96). Both use offline inputs and contain no API keys.
const agent = new URL('./fixtures/v0.5/sessions-agent.zip', import.meta.url)
const results = new URL('./fixtures/v0.5/sessions-results.zip', import.meta.url)
const sandbox = createNodeSandbox()

const { questions } = await readQuestions(resolve('content'))
const lookup = async (id: string) => questions.find((q) => q.id === id)

test('v0.5 · 旧会话备份可回放文件改动并沿用已存上下文续聊', async () => {
  const [record] = await parseBackupBytes(await readFile(agent))
  const session = record.payload as unknown as HarnessRunRecord
  assert.ok(isAgentSession(session))
  const [trace] = session.cases
  assert.equal(replayFiles(trace, 0)['count.txt'].content, '0')
  assert.equal(replayFiles(trace, 1)['count.txt'].content, '7')
  const context = resolveContext(trace, trace.turns[1].context!)
  assert.deepEqual(
    context.history[0].calls.map(({ call }) => call.name),
    ['memo_set', 'fs_write'],
  )

  const resumed = await sendAgentMessage(
    session,
    { content: [{ type: 'text', text: '继续' }] },
    {
      options: session.chat.messages[0].options,
      baseUrl: 'https://example.test/v1',
      sandbox,
      signal: new AbortController().signal,
      send: async () =>
        Response.json({
          choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '7' } }],
        }),
    },
  )
  const next = resumed.cases[1]
  assert.equal(next.finalText, '7')
  assert.equal(next.memory.count, 7)
  assert.deepEqual(next.vfs, trace.vfs)
  assert.equal(
    resolveContext(next, next.turns[0].context!).chat?.[0].response,
    '已记住 7 并写入 count.txt。',
  )
})

// A new attempt has fresh timestamps, UUIDs and a digest that incorporates both.
function outcome({ attempt, frozen, snapshot, evaluations }: AttemptRecord) {
  const { questionId, executionId, status, termination, answerSource, usage, snapshotHash } =
    attempt
  return {
    questionId,
    executionId,
    status,
    termination,
    answerSource,
    usage,
    snapshotHash,
    snapshot,
    frozen,
    grades: evaluations.map(({ source, graderVersion, grade }) => ({
      source,
      graderVersion,
      grade,
    })),
  }
}

test('v0.5 · 逐题暂停与恢复后，冻结结果保持一致', async () => {
  const expected = await readResults(await readFile(results))
  const selected = ['Q0001', 'Q0003'].map((id) => questions.find((q) => q.id === id)!)
  const host: HarnessRunHost = {
    mode: 'manual',
    options: optionsSchema.parse({ model: 'offline' }),
    manual: async ({ caseId }) => ({ text: caseId === 'Q0001' ? '233168' : 'B' }),
    signal: new AbortController().signal,
    sandbox,
  }
  let run = await createRun(selected, await makeProfile(presetForTier('L0'), host), 'v0.5')
  const records: AttemptRecord[] = []
  const writer: ExperimentWriter = {
    async saveRun(value) {
      run = value
    },
    async saveAttempt(record) {
      if (record.attempt.status !== 'running') records.push(record)
    },
    async saveEvaluation(evaluation) {
      const last = records.at(-1)!
      assert.equal(evaluation.attemptId, last.attempt.id)
      last.evaluations.push(evaluation)
    },
  }
  const start = await prepareQueue({
    run,
    host,
    writer,
    questions: selected,
    previous: [],
    pauseRequested: () => records.length > 0,
  })
  await start()
  assert.equal(run.state, 'paused')
  assert.equal(records.length, 1)
  const resume = await prepareQueue({
    run: structuredClone(run),
    host,
    writer,
    questions: selected.slice(1),
    previous: [records[0].attempt],
    pauseRequested: () => false,
  })
  await resume()
  assert.equal(run.state, 'completed')
  const actual = await readResults(await exportResults({ runs: [run], records }))
  assert.deepEqual(actual.records.map(outcome), expected.records.map(outcome))
})

test('v0.5 · 作答 ZIP 去重、复判与再次导出保留答案、图片和轨迹', async () => {
  const original = await readResults(await readFile(results))
  const { accepted, report } = await inspectResults(
    original,
    { runs: [], rows: [] },
    lookup,
    sandbox,
  )
  assert.equal(report.added, 2)
  assert.deepEqual(report.issues, [])
  const rows = accepted.records.map(({ attempt, trace }) => ({ ...attempt, hasTrace: !!trace }))
  const again = await inspectResults(original, { runs: accepted.runs, rows }, lookup, sandbox)
  assert.equal(again.report.duplicate, 2)
  assert.deepEqual(again.accepted.records, [])

  const exported = await readResults(await exportResults(accepted, { traces: true }))
  assert.equal(exported.records.length, 2)
  for (const [index, record] of exported.records.entries()) {
    const before = original.records[index]
    assert.deepEqual(record.attempt, before.attempt)
    assert.deepEqual(record.frozen, before.frozen)
    assert.deepEqual(record.snapshot, before.snapshot)
    assert.ok(record.trace)
    assert.deepEqual(record.trace, before.trace)
    assert.deepEqual(
      record.evaluations.map((e) => e.source),
      ['imported', 'verified'],
    )
    for (const evaluation of record.evaluations) {
      assert.deepEqual(evaluation.grade, before.evaluations[0].grade)
    }
  }
  const image = exported.records[1].snapshot!.content.find((c) => c.type === 'image')
  assert.ok(image && image.data.length > 0)
})
