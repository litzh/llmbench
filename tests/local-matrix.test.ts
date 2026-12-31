import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { presetForTier } from 'web-harness'
import { attemptDigest, exportResults, readResults } from '@llmbench/experiments'
import { Workspace } from '@llmbench/local/workspace'
import { Matrix } from '@llmbench/local/matrix'
import { RequestGate } from '@llmbench/local/connections'
import type { Preview, TaskView } from '@llmbench/local/matrix-plan'

function answer(text = '233168') {
  return Response.json({
    choices: [{ message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 8, completion_tokens: 2 },
  })
}
const provider = { base: 'http://localhost:8888', name: '测试', credential: 'none' }
const config = presetForTier('L2')
async function fixture(t: TestContext, send: typeof fetch = async () => answer()) {
  const dir = mkdtempSync(join(tmpdir(), 'llmbench-matrix-'))
  const db = new Workspace(dir, resolve('.'))
  const matrix = new Matrix(db, send)
  t.after(async () => {
    await matrix.close()
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const id = (await matrix.handle('provider', { provider })) as string
  const model = (name: string, images = true) =>
    matrix.handle('model', {
      provider: id,
      name,
      images,
      options: { model: name, stream: false, inputPrice: 1, outputPrice: 2 },
    }) as Promise<string>
  const modelId = await model('one')
  const single = { title: '独立批次', ids: ['Q0001'], modelId, config, systemPrompt: '' }
  const tasks = () => matrix.handle('tasks', {}) as Promise<TaskView[]>
  const done = async () => {
    const timeout = Date.now() + 15000
    while (matrix.active().count && Date.now() < timeout) await wait(10)
    assert.equal(matrix.active().count, 0)
    return (await tasks())[0]
  }
  return { db, matrix, id, model, single, tasks, done }
}

test('72 planned jobs share concurrency, preflight, independent repeats and current grade filtering', async (t) => {
  let active = 0,
    max = 0,
    requests = 0
  const { matrix, model, single, db, done } = await fixture(t, async () => {
    requests++
    active++
    max = Math.max(max, active)
    await wait(2)
    active--
    return answer()
  })
  const models = [single.modelId, await model('two')]
  const plan = {
    title: '矩阵',
    entries: models.flatMap((modelId) =>
      (['L2', 'L3', 'L4'] as const).map((name) => ({ modelId, name, config: presetForTier(name) })),
    ),
    questions: ['Q0001', 'Q0002', 'Q0109', 'Q0113', 'Q0005', 'Q0006'],
    repeat: 2,
  }
  const p = (await matrix.handle('preview', plan)) as Preview
  assert.deepEqual(p.errors, [])
  assert.equal(p.count, 72)
  assert.equal(p.runs, 12)
  assert.equal(requests, 0)
  assert.ok(p.sequence.every((line) => line.startsWith('Q0001')))
  await assert.rejects(
    matrix.handle('start', { plan: { ...plan, repeat: 1 }, stamp: p.stamp }),
    /重新预检/,
  )
  await matrix.handle('start', { plan, stamp: p.stamp })
  const task = await done()
  assert.equal(task.state, 'completed')
  assert.equal(requests, 72)
  assert.equal(task.requests, 72)
  assert.equal(max, 2)
  assert.equal(task.input, 576)
  assert.equal(task.output, 144)
  assert.equal(task.amount?.toFixed(6), '0.000864')
  const { rows, runs } = db.library()
  assert.equal(runs.length, 12)
  assert.equal(rows.length, 72)
  assert.ok(
    rows.every((row) => row.evaluation?.grade && db.source(row.id) === 'managed' && !row.retryOf),
  )
  const missing = (await matrix.handle('preview', { ...plan, repeat: 3, missing: true })) as Preview
  assert.equal(missing.count, 36)
  assert.equal(missing.skipped, 72)
  const shuffle = { ...plan, order: 'shuffle', seed: 42 }
  assert.deepEqual(await matrix.handle('preview', shuffle), await matrix.handle('preview', shuffle))
})

test('transient errors append separate attempts, wrong answers do not retry', async (t) => {
  let requests = 0
  const { matrix, single, db, done } = await fixture(t, async () =>
    ++requests === 1 ? new Response('', { status: 429 }) : answer('7'),
  )
  const runId = await matrix.startSingle(single)
  const task = await done()
  assert.equal(requests, 2)
  assert.equal(task.jobs[0].retries, 1)
  assert.equal(task.amount, null)
  const rows = db.library().rows
  assert.equal(rows[0].retryOf, rows[1].id)
  assert.equal(rows[0].evaluation?.grade?.score, 0)
  assert.equal(rows[1].status, 'unavailable')
  await matrix.startSingle({ ...single, runId })
  await done()
  assert.equal(db.library().rows[0].retryOf, rows[0].id)
})

test('configuration errors pause related provider and memory credentials never follow a changed address', async (t) => {
  let calls = 0
  const { matrix, single, id, db, done } = await fixture(t, async () => {
    calls++
    return new Response('', { status: 401 })
  })
  await matrix.startSingle({ ...single, ids: ['Q0001', 'Q0002'] })
  assert.equal((await done()).state, 'paused')
  assert.equal(calls, 1)
  assert.throws(() => matrix.host(single.modelId, new AbortController().signal), /暂停/)
  const p = { ...provider, id, credential: 'memory' }
  const key = 'test-key-123456'
  await matrix.handle('provider', { provider: p, key })
  assert.ok(!JSON.stringify(await matrix.handle('connections', {})).includes(key))
  assert.ok(!JSON.stringify(db.list('providers')).includes(key))
  assert.throws(() => db.put('test', 'x', key), /凭据/)
  assert.equal(matrix.host(single.modelId, new AbortController().signal).apiKey, key)
  await matrix.handle('provider', { provider: { ...p, base: 'https://example.com' } })
  assert.equal(matrix.models()[0].ready, false)
  await assert.rejects(
    matrix.handle('provider', { provider: { ...p, credential: 'env', env: 'HOME' } }),
    /授权/,
  )
  await assert.rejects(
    matrix.handle('provider', { provider: { ...provider, base: 'https://example.com' } }),
    /本机/,
  )
})

test('preflight checks all capabilities, budgets halt further requests and probes require explicit actions', async (t) => {
  let count = 0
  const { matrix, model, done } = await fixture(t, async () => {
    count++
    return answer()
  })
  const modelId = await model('text', false)
  const plan = {
    title: '限制',
    entries: [{ name: '测试', modelId, config }],
    questions: ['Q0001', 'Q0109'],
    caps: { requests: 1 },
  }
  const bad = (await matrix.handle('preview', plan)) as Preview
  assert.match(bad.errors.join(''), /图片|图像/)
  assert.equal(count, 0)
  const ok = { ...plan, questions: ['Q0001', 'Q0002'] }
  const { stamp } = (await matrix.handle('preview', ok)) as Preview
  await matrix.handle('start', { plan: ok, stamp })
  const task = await done()
  assert.equal(task.state, 'paused')
  assert.match(task.reason!, /请求次数/)
  assert.equal(count, 1)
  assert.equal(
    ((await matrix.handle('probe', { kind: 'text', id: modelId })) as { pass: boolean }).pass,
    true,
  )
  assert.equal(count, 2)
})

test('shutdown preserves interrupted attempts and waits for explicit resume before queued work', async (t) => {
  let calls = 0
  const { matrix, db, single } = await fixture(t, async (_url, init) => {
    calls++
    return new Promise((_resolve, reject) =>
      init!.signal!.addEventListener('abort', () => reject(Error('aborted')), { once: true }),
    )
  })
  const run = await matrix.startSingle({ ...single, ids: ['Q0001', 'Q0002'] })
  while (!calls) await wait(5)
  await matrix.close()
  await db.recover()
  const { rows, runs } = db.library()
  for (const traces of [false, true]) {
    const zip = await exportResults({ runs, records: rows.map((r) => db.load(r.id)) }, { traces })
    const { records } = await readResults(zip)
    assert.equal(records.length, 1)
    assert.equal(records[0].attempt.status, 'interrupted')
    assert.equal(records[0].attempt.termination, 'aborted')
    assert.equal(!!records[0].trace, traces)
    assert.equal(records[0].frozen.answer, undefined)
    if (!traces) {
      records[0].attempt.termination = 'request_error'
      records[0].attempt.digest = await attemptDigest(records[0])
      const bad = await exportResults({ runs, records })
      await assert.rejects(readResults(bad), /作答状态与提交不一致/)
    }
  }
  const again = new Matrix(db, async () => {
    calls++
    return answer()
  })
  try {
    assert.equal(again.active().count, 0)
    assert.equal(db.library().rows[0].status, 'interrupted')
    assert.equal(calls, 1)
    await again.control(run, 'resume')
    while (again.active().count) await wait(10)
    assert.equal(calls, 2)
    assert.equal(db.library().rows[0].questionId, 'Q0002')
  } finally {
    await again.close()
  }
})

test('rolling request limit is independent of concurrency, waiting is cancellable', async () => {
  const gate = new RequestGate(60)
  const limits = [{ id: 'a', concurrency: 2, rpm: 1 }]
  const signal = new AbortController().signal
  const started = Date.now()
  const release = await gate.acquire(limits, signal)
  release()
  const abort = new AbortController()
  const blocked = gate.acquire(limits, abort.signal)
  abort.abort()
  await assert.rejects(blocked, /中止/)
  const next = await gate.acquire(limits, signal)
  assert.ok(Date.now() - started >= 55)
  next()
  gate.close()
})

const tool = (name: string) =>
  Response.json({
    choices: [
      {
        message: {
          role: 'assistant',
          tool_calls: [{ id: 'call01', type: 'function', function: { name, arguments: '{}' } }],
        },
        finish_reason: 'tool_calls',
      },
    ],
  })
test('all connection probes are explicit, and the feedback probe validates the returned tool result', async (t) => {
  const requests: string[] = []
  const { matrix, single } = await fixture(t, async (_url, init) => {
    const body = String(init?.body)
    requests.push(body)
    if (JSON.parse(body).stream)
      return new Response(
        'data: {"choices":[{"delta":{"content":"OK"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
        { headers: { 'Content-Type': 'text/event-stream' } },
      )
    if (body.includes('Birch17')) return answer('Birch17')
    if (body.includes('Indigo42')) return answer('Indigo42')
    if (body.includes('data:image/png')) return answer('white')
    if (body.includes('144'))
      return Response.json({
        choices: [
          {
            message: { role: 'assistant', content: '1008', reasoning_content: 'thinking' },
            finish_reason: 'stop',
          },
        ],
      })
    if (body.includes('probe')) return tool('probe')
    return answer('OK')
  })
  assert.equal(requests.length, 0)
  for (const kind of ['text', 'stream', 'tool', 'feedback', 'history', 'image', 'thinking']) {
    const probe = (await matrix.handle('probe', { kind, id: single.modelId })) as {
      pass: boolean
      count: number
    }
    assert.ok(probe.pass, kind)
    assert.equal(probe.count, kind === 'feedback' ? 2 : 1)
  }
  assert.equal(requests.length, 8)
})

test('连接探测区分普通响应、真实流式和思考输出，不因答案中含有验码就通过工具回传', async (t) => {
  const { matrix, single } = await fixture(t, async () => answer('Birch17'))
  for (const kind of ['text', 'stream', 'thinking', 'feedback']) {
    const result = (await matrix.handle('probe', { kind, id: single.modelId })) as {
      pass: boolean
      count: number
      status: string
    }
    assert.equal(result.status, 'ok')
    assert.equal(result.count, 1)
    assert.equal(result.pass, kind === 'text', kind)
  }
})

test('探测的工具回传逐次申请额度，遇到请求失败会释放额度', async (t) => {
  const { matrix, single } = await fixture(t, async (_url, init) => {
    const body = String(init?.body)
    if (body.includes('Birch17')) return new Response('', { status: 503 })
    if (body.includes('probe')) return tool('probe')
    return answer('OK')
  })
  const gate = matrix.connections.gate
  const acquire = gate.acquire.bind(gate)
  let acquired = 0
  let released = 0
  gate.acquire = async (limits, signal) => {
    const done = await acquire(limits, signal)
    acquired++
    return () => {
      released++
      done()
    }
  }
  const id = single.modelId
  await assert.rejects(matrix.handle('probe', { id, kind: 'feedback' }))
  assert.deepEqual([acquired, released], [2, 2])
  await matrix.handle('probe', { id, kind: 'text' })
  assert.deepEqual([acquired, released], [3, 3])
})

test('request cap covers tool feedback and queued jobs in parallel', async (t) => {
  let calls = 0
  const { matrix, single, done, model } = await fixture(t, async () => {
    calls++
    return tool('status')
  })
  const plan = {
    title: '并发限制',
    entries: [single.modelId, await model('two')].map((modelId) => ({
      modelId,
      name: 'L2',
      config,
    })),
    questions: ['Q0001'],
    caps: { requests: 1 },
  }
  const { stamp } = (await matrix.handle('preview', plan)) as Preview
  await matrix.handle('start', { plan, stamp })
  const task = await done()
  assert.equal(task.requests, 1)
  assert.equal(calls, 1)
  assert.equal(task.jobs[1].attempts.length, 0)
  assert.equal(task.state, 'paused')
})

test('retryable connection loss signals uncertain billing, and persisted plans do not embed connection secrets', async (t) => {
  let calls = 0
  const { matrix, id, single, db, done } = await fixture(t, async () => {
    calls++
    if (calls === 1) throw Error('network down')
    return answer()
  })
  const key = 'volatile-secret-testing'
  await matrix.handle('provider', { provider: { ...provider, id, credential: 'memory' }, key })
  const plan = {
    title: '测试',
    entries: [{ modelId: single.modelId, name: 'L2', config }],
    questions: ['Q0001'],
  }
  await matrix.handle('savePlan', plan)
  assert.ok(!JSON.stringify(db.list('matrixPlans')).includes(key))
  await assert.rejects(matrix.handle('savePlan', { ...plan, title: 'bad ' + key }), /凭据/)
  await matrix.startSingle(single)
  const task = await done()
  assert.equal(task.jobs[0].uncertain, true)
  assert.equal(task.requests, 2)
  assert.ok(!JSON.stringify(db.library()).includes(key))
})

test('pausing finishes the current job, resumes missing questions and keeps immutable prior rows', async (t) => {
  let finish!: () => void
  const hold = new Promise<void>((resolve) => {
    finish = resolve
  })
  let count = 0
  const { matrix, single, db, done } = await fixture(t, async () => {
    count++
    await hold
    return answer()
  })
  const runId = await matrix.startSingle({ ...single, ids: ['Q0001', 'Q0002'] })
  while (!count) await wait(5)
  await matrix.control(runId, 'pause')
  finish()
  assert.equal((await done()).state, 'paused')
  assert.equal(count, 1)
  const first = db.library().rows[0]
  await matrix.control(runId, 'resume')
  assert.equal((await done()).state, 'completed')
  assert.equal(count, 2)
  assert.deepEqual(
    db.library().rows.find((r) => r.id === first.id),
    first,
  )
})

test('explicit restart policy runs queued jobs only; missing ephemeral credentials keep jobs paused', async (t) => {
  const { matrix, single, id, db } = await fixture(t)
  await matrix.handle('settings', { autoResume: true })
  await matrix.handle('provider', {
    provider: { ...provider, id, credential: 'memory' },
    key: 'volatile-credential',
  })
  const runId = await matrix.startSingle(single)
  await matrix.close()
  await db.recover()
  let count = 0
  const restarted = new Matrix(db, async () => {
    count++
    return answer()
  })
  try {
    while (restarted.active().count) await wait(5)
    assert.equal(count, 0)
    assert.equal(db.library().rows.length, 0)
    assert.equal(db.library().runs[0].state, 'paused')
    await restarted.handle('provider', {
      provider: { ...provider, id, credential: 'memory' },
      key: 'new-credential',
    })
    await restarted.control(runId, 'resume')
    while (restarted.active().count) await wait(5)
    assert.equal(count, 1)
  } finally {
    await restarted.close()
  }
})

test('a storage failure while dispatching stops billing even if saving the interruption fails', async (t) => {
  let calls = 0
  const { matrix, single, db, done } = await fixture(t, async () => {
    calls++
    return answer()
  })
  await matrix.startSingle(single)
  const put = db.put.bind(db)
  db.put = () => {
    throw Error('disk full')
  }
  const task = await done()
  db.put = put
  assert.equal(calls, 0)
  assert.equal(task.state, 'paused')
  assert.match(task.reason!, /读写失败/)
  await assert.rejects(matrix.startSingle(single), /调度已停止/)
})

async function repeated(matrix: Matrix, modelId: string) {
  const plan = {
    title: '独立批次',
    entries: [{ modelId, name: 'L2', config }],
    questions: ['Q0001', 'Q0002'],
    repeat: 2,
  }
  const { stamp } = (await matrix.handle('preview', plan)) as Preview
  const id = await matrix.handle('start', { plan, stamp })
  const [task] = (await matrix.handle('tasks')) as TaskView[]
  return { id, first: task.runIds[0], second: task.runIds[1] }
}

test('暂停或中止一个批次不会暂停、取消其他批次，整组命令仍作用于全部批次', async (t) => {
  let calls = 0
  const { matrix, single, done } = await fixture(t, async () => {
    calls++
    return answer()
  })
  for (const action of ['pause', 'stop'] as const) {
    calls = 0
    const { id, first, second } = await repeated(matrix, single.modelId)
    await matrix.control(first, action)
    assert.deepEqual(matrix.active().runIds, [second])
    const task = await done()
    assert.equal(calls, 2)
    assert.equal(task.runs[0].state, action === 'pause' ? 'paused' : 'aborted')
    assert.equal(task.runs[1].state, 'completed')
    await matrix.handle('control', { id, command: action === 'pause' ? 'resume' : 'retry' })
    assert.equal((await done()).state, 'completed')
    assert.equal(calls, 4)
  }
  const { id } = await repeated(matrix, single.modelId)
  await matrix.handle('control', { id, command: 'stop' })
  assert.ok((await done()).jobs.every((j) => j.state === 'cancelled'))
  assert.equal(calls, 4)
})

test('整组暂停时仍在途的请求返回 503，恢复另一个批次不会触发该请求重试', async (t) => {
  let calls = 0
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  const { matrix, single, done } = await fixture(t, async () => {
    if (++calls !== 1) return answer()
    await pending
    return new Response('', { status: 503 })
  })
  await matrix.handle('settings', { concurrency: 1 })
  const { id, first, second } = await repeated(matrix, single.modelId)
  while (!calls) await wait(5)
  try {
    await matrix.handle('control', { id, command: 'pause' })
    await matrix.control(second, 'resume')
    assert.deepEqual(matrix.active().pausing, [first])
  } finally {
    release()
  }
  const task = await done()
  assert.equal(calls, 3)
  assert.equal(task.jobs[0].retries, 1)
  assert.equal(task.runs[0].state, 'paused')
  assert.equal(task.runs[1].state, 'completed')
})

test('整组暂停后仅恢复选中批次，服务重启也不会激活剩余队列', async (t) => {
  const { matrix, single, db, done } = await fixture(t)
  const { id, first, second } = await repeated(matrix, single.modelId)
  await matrix.handle('control', { id, command: 'pause' })
  await matrix.startSingle({ ...single, runId: first, ids: ['Q0001', 'Q0002'] })
  const paused = await done()
  assert.equal(paused.requests, 2)
  assert.equal(paused.state, 'paused')
  assert.equal(paused.runs[1].state, 'paused')
  assert.ok(
    paused.jobs.filter((j) => j.runId === second).every((j) => j.state === 'queued' && j.held),
  )
  await matrix.close()
  const again = new Matrix(db, async () => answer())
  try {
    assert.equal(again.active().count, 0)
    await again.control(second, 'resume')
    assert.deepEqual(again.active().runIds, [second])
    while (again.active().count) await wait(10)
    const [task] = (await again.handle('tasks')) as TaskView[]
    assert.equal(task.requests, 4)
    assert.equal(task.state, 'completed')
  } finally {
    await again.close()
  }
})
