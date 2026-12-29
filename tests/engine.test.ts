import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { generate } from 'rotation/generator'
import { providerKey } from '@llmbench/publishing/credentials'
import {
  shape,
  mirror,
  rotations,
  parseVox,
  reconstruct,
  type Vec,
} from '../packages/engine/geometry.ts'
import { scoreOne, grade, score, verify, usage } from '../packages/engine/score.ts'
import { feedback, parseTool, payload, readChat } from '@llmbench/engine/checkpoint'
import { runExperiment, createRun, type Host } from '../packages/engine/runner.ts'
import { bankHash, type Bank, type Prediction, type Experiment } from '@llmbench/engine/types'
import { endpoint, requestUrl, optionsSchema, type Options } from '@llmbench/model'
import { sha } from '@llmbench/common'

const key = { answer: 'A', labels: ['A', 'B', 'C', 'D'] }
const bank: Bank = { questions: [{ id: 'one', type: 'choice', prompt: 'pick one' }], keys: { one: key } }
const b = {
  id: 'bench',
  hash: await sha(bank),
  suites: [{ id: 'all', title: 'all', ids: ['one'], hash: await sha(['one']) }],
}
const base = 'https://gateway.example/v1'
const make = (overrides: Partial<Options> = {}) =>
  createRun(b, 'all', ['one'], optionsSchema.parse({ model: 'model', ...overrides }), base)
const host = (send: typeof fetch, extra: Partial<Host> = {}): Host => ({
  base,
  key: 'TEST-SECRET',
  send,
  image: async () => {
    throw Error('no image')
  },
  signal: new AbortController().signal,
  paused: () => false,
  save: async () => {},
  ...extra,
})
const chat = (message: unknown, finish_reason = 'stop') =>
  Response.json({
    choices: [{ message, finish_reason }],
    usage: { prompt_tokens: 5, completion_tokens: 3 },
  })
const call = (args = '{}', id = 'id') => ({
  type: 'function',
  id,
  function: { name: 'checkpoint', arguments: args },
})
const prediction = (extra: Partial<Prediction> = {}): Prediction => ({
  id: 'one',
  started: 1,
  attempts: [],
  checkpoints: [],
  requiresContext: false,
  status: 'ok',
  response: 'ANSWER: A',
  latency_seconds: 2,
  ...extra,
})

test('v0.5 · MRBench v1 题库与图片摘要固定，包含四个非镜像等价的重建结构', async () => {
  const { mrbench } = JSON.parse(
    readFileSync(new URL('./fixtures/v0.5/domains.json', import.meta.url), 'utf8'),
  )
  const root = 'content/benchmarks/mrbench'
  const { dataset } = parse(readFileSync(`${root}/benchmark.yaml`, 'utf8'))
  assert.deepEqual(dataset, { id: mrbench.dataset, hash: mrbench.datasetHash })
  const config = parse(readFileSync(`${root}/datasets/${dataset.id}/config.yaml`, 'utf8'))
  assert.deepEqual(config, mrbench.config)
  const images = new Map<string, Uint8Array>()
  const result = await generate(config.seed, config.groups, (name, bytes) =>
    images.set(name, bytes),
  )
  assert.equal(await sha(result), dataset.hash)
  assert.equal(await bankHash('mrbench', dataset.id, result), mrbench.bankHash)
  assert.equal(result.questions.length, 48)
  assert.equal(images.size, 48)
  let n = 0
  const hashes: Record<string, string> = {}
  for (const q of result.questions) {
    hashes[q.image!] = await sha(images.get(q.image!))
    assert.equal(hashes[q.image!], q.imageHash)
    assert.ok(!('answer' in q))
    const k = result.keys[q.id]
    assert.ok(grade(k, k.answer).correct)
    if (k.points) {
      n++
      assert.equal(reconstruct(k.points, k.answer).iou, 1)
      assert.equal(reconstruct(mirror(k.points), k.answer).status, 'mirror_error')
    }
  }
  assert.equal(await sha(hashes), mrbench.imagesHash)
  assert.equal(n, 4)
})
test('24 种旋转和平移保持同一形状，拒绝非法锚点和重叠', () => {
  const ps: Vec[] = [
    [1, 2, 3],
    [2, 2, 3],
    [2, 3, 3],
    [2, 3, 4],
  ]
  assert.equal(new Set(rotations.map((r) => String(r([1, 2, 3])))).size, 24)
  for (const r of rotations)
    assert.equal(shape(ps.map((p) => r([p[0] + 2, p[1] - 3, p[2] + 4]))), shape(ps))
  assert.equal(parseVox('START\nR 1\nL 1'), 'geometry_error')
  for (const text of ['', 'START\nMARK x\nMARK x', 'START\nGOTO y', 'START\nU 256', 'START\nR 1e9'])
    assert.equal(parseVox(text), 'syntax_error')
})
test('评分只看末行，错答与无效回答区分', () => {
  assert.equal(grade(key, 'B\n答案：a。').status, 'correct')
  assert.equal(grade(key, 'A\nANSWER: B').status, 'incorrect')
  assert.equal(grade(key, 'A or B').status, 'ambiguous_answer')
  assert.equal(grade(key, 'maybe').valid, false)
  assert.ok(grade({ answer: '3' }, ' 3 ').correct)
})
test('严格检查连接、配置和候选参数', () => {
  assert.equal(endpoint(base + '/chat/completions/'), base + '/chat/completions')
  for (const addr of [
    'https://user:pw@host',
    'http://remote',
    'https://host/?secret=x',
    'https://host/#token',
  ])
    assert.throws(() => endpoint(addr))
  assert.throws(() => optionsSchema.parse({ model: 'X', apiKey: 'secret' }))
  assert.throws(() => optionsSchema.parse({ model: 'X', concurrency: 0 }))
  for (const raw of [
    '{"answer":"a","answer":"b"}',
    '{"answer":1}',
    '{"answer":""}',
    '{"foo":1}',
    '{"answer":null,}',
    '{"answer":"\\ud800"}',
  ])
    assert.equal(parseTool([call(raw)]), null)
  assert.equal(parseTool([call(), call()]), null)
  assert.equal(parseTool([{ ...call(), function: { name: 'other', arguments: '{}' } }]), null)
  assert.equal(parseTool([call('{"answer":"你好"}')])?.answer, '你好')
})
test('时间阈值及第八次检查点后关闭工具', () => {
  assert.deepEqual(
    [0, 300, 480, 570].map((t) => feedback(t, 600, null, 1).status),
    ['normal', 'reminder', 'warning', 'urgent'],
  )
  assert.equal(feedback(0, 600, null, 8).status, 'urgent')
  const history = Array.from({ length: 8 }, (_, i) => ({
    id: String(i),
    event: { elapsed_seconds: i, answer: i === 0 ? 'B' : null },
  }))
  const { body, allow } = payload(
    optionsSchema.parse({ model: 'x', protocol: 'checkpoint' }),
    'text',
    undefined,
    history,
  )
  assert.equal(allow, false)
  assert.equal(body.tool_choice, 'none')
  const last = JSON.parse((body.messages.at(-1) as { content: string }).content)
  assert.equal(last.saved_answer, 'B')
  assert.ok(!('correct' in last))
})
test('只在超时后使用最后一个有效候选，不能择优或改写原始记录', async () => {
  const p = prediction({
    response: '',
    latency_seconds: 120,
    status: 'timeout',
    checkpoints: [
      { elapsed_seconds: 5, answer: 'A' },
      { elapsed_seconds: 40, answer: 'B' },
      { elapsed_seconds: 80, answer: 'bad' },
    ],
  })
  const r = await make({ protocol: 'checkpoint', timeout: 120 })
  r.predictions = [p]
  const result = score(bank, r)
  assert.equal(result.results.one.recovered, true)
  assert.equal(result.results.one.correct, false)
  assert.equal(result.results.one.response, 'B')
  assert.equal(p.status, 'timeout')
  assert.deepEqual(
    result.checkpoint?.budget_curve.map((v) => v.correct),
    [1, 0, 0],
  )
  for (const status of [
    'truncated',
    'api_error',
    'tool_call',
    'empty_response',
    'invalid_response',
    'ok',
  ] as const)
    assert.equal(
      scoreOne(key, { ...p, status, latency_seconds: 100 }, 'checkpoint', 120).recovered,
      false,
    )
  assert.throws(() => scoreOne(key, { ...p, status: 'ok' }, 'checkpoint', 120))
  assert.throws(() => scoreOne(key, p, 'strict', 120))
  assert.throws(() =>
    scoreOne(
      key,
      {
        ...p,
        checkpoints: [
          { elapsed_seconds: 115, answer: null },
          { elapsed_seconds: 116, answer: null },
        ],
      },
      'checkpoint',
      120,
    ),
  )
})
test('Strict 禁止工具和泄露，独立处理长度限制和空回答', async () => {
  for (const [res, status] of [
    [chat({ tool_calls: [call()] }, 'tool_calls'), 'tool_call'],
    [chat({ content: 'A', tool_calls: [] }), 'ok'],
    [chat({ content: 'A', tool_calls: [] }, 'tool_calls'), 'tool_call'],
    [chat({ content: 'A' }, 'length'), 'truncated'],
    [chat({ content: '  ' }), 'empty_response'],
    [chat({ content: 'TEST-SECRET' }), 'ok'],
  ] as const) {
    const r = await runExperiment(
      await make({ effort: 'high' }),
      b,
      bank.questions,
      host(async (url, init) => {
        assert.equal(url, base + '/chat/completions')
        assert.equal(init?.redirect, 'error')
        const body = JSON.parse(String(init?.body))
        assert.equal(body.messages.length, 1)
        assert.equal(body.tools, undefined)
        assert.equal(body.reasoning_effort, 'high')
        assert.equal(body.messages[0].content, 'pick one')
        return res
      }),
    )
    assert.equal(r.predictions[0].status, status)
    assert.ok(!JSON.stringify(r).includes('TEST-SECRET'))
  }
})
test('SSE 可跨字节片段合并调用并单独计量 usage', async () => {
  const chunks = [
    { index: 0, id: 'id', type: 'function', function: { name: 'check', arguments: '{"ans' } },
    { index: 0, function: { name: 'point', arguments: 'wer":"答案"}' } },
  ]
  const parts = chunks.map((c, i) => ({
    choices: [{ delta: { tool_calls: [c] }, finish_reason: i ? 'tool_calls' : null }],
  }))
  const raw =
    [...parts, { choices: [], usage: { prompt_tokens: 9, completion_tokens: 10 } }]
      .map((p) => 'data: ' + JSON.stringify(p) + '\r\n\r\n')
      .join('') + 'data: [DONE]\n\n'
  const stream = new ReadableStream({
    start(c) {
      for (const n of new TextEncoder().encode(raw)) c.enqueue(Uint8Array.of(n))
      c.close()
    },
  })
  const usage = { input: null, output: null }
  const x = await readChat(
    new Response(stream, { headers: { 'content-type': 'text/event-stream' } }),
    true,
    usage,
    () => {},
  )
  assert.ok(x.status === 'checkpoint' && x.call.answer === '答案')
  assert.deepEqual(usage, { input: 9, output: 10 })
})
test('确认暂存后才续轮，临时推理字段不写入实验', async () => {
  let requests = 0
  const records: Experiment[] = []
  const run = await runExperiment(
    await make({ protocol: 'checkpoint' }),
    b,
    bank.questions,
    host(
      async (_, init) => {
        const body = JSON.parse(String(init!.body))
        if (!requests++)
          return chat(
            { tool_calls: [call('{"answer":"B"}')], reasoning_content: 'private-context' },
            'tool_calls',
          )
        assert.equal(records.at(-1)?.active[0].checkpoints.length, 1)
        assert.equal(body.messages[1].reasoning_content, 'private-context')
        return chat({ content: 'A' })
      },
      {
        save: async (r) => {
          records.push(r)
        },
      },
    ),
  )
  assert.equal(requests, 2)
  assert.equal(usage(run).total_tokens, 16)
  assert.ok(!JSON.stringify(records).includes('private-context'))
  assert.ok(score(bank, run).results.one.correct)
})
test('SSE 中断后不会自动重问', async () => {
  let count = 0
  const r = await runExperiment(
    await make({ retries: 2 }),
    b,
    bank.questions,
    host(async () => {
      count++
      return new Response('data: {"choices":[{"delta":{"content":"A"}}]}\n\n', {
        headers: { 'content-type': 'text/event-stream' },
      })
    }),
  )
  assert.equal(count, 1)
  assert.equal(r.predictions[0].status, 'api_error')
})
test('多次手动中断后可以继续计量并导入完成的答卷', async () => {
  let run = await make({ protocol: 'checkpoint' })
  for (let i = 0; i < 54; i++) {
    const stop = new AbortController()
    run = await runExperiment(
      run,
      b,
      bank.questions,
      host(
        async () => {
          stop.abort()
          throw stop.signal.reason
        },
        { signal: stop.signal },
      ),
    )
    assert.equal(run.state, 'stopped')
  }
  const result = await runExperiment(
    run,
    b,
    bank.questions,
    host(async () => chat({ content: 'A' })),
  )
  const imported = await verify(result, b, true)
  assert.equal(usage(imported).requests, 55)
  assert.equal(usage(imported).unmetered_requests, 54)
  assert.ok(score(bank, imported).results.one.correct)
})
test('过期续跑使用原时限，不重新调用模型', async () => {
  const r = await make({ protocol: 'checkpoint', timeout: 1 })
  r.active.push({
    id: 'one',
    started: Date.now() - 2000,
    requiresContext: false,
    attempts: [],
    checkpoints: [{ elapsed_seconds: 0.2, answer: 'A' }],
  })
  let called = 0
  const result = await runExperiment(
    r,
    b,
    bank.questions,
    host(async () => {
      called++
      return chat({ content: 'B' })
    }),
  )
  assert.equal(called, 0)
  assert.equal(result.predictions[0].status, 'timeout')
  assert.ok(score(bank, result).results.one.correct)
})
test('拒绝题库、选题、版本和隐藏字段被篡改的导入', async () => {
  const r = await make()
  for (const incorrect of [
    { hash: 'a'.repeat(64) },
    { suiteHash: 'e'.repeat(64) },
    { ids: ['one', 'one'] },
    { version: 'other' },
    { predictions: [prediction(), prediction()] },
    { state: 'completed' },
    { api_key: 'private' },
  ]) {
    await assert.rejects(verify({ ...r, ...incorrect }, b))
  }
})

test('同一题不重置计时，过期自动终止并恢复暂存答案', async () => {
  let n = 0
  const run = await runExperiment(
    await make({ protocol: 'checkpoint', timeout: 1 }),
    b,
    bank.questions,
    host(async (_, init) => {
      if (!n++) return chat({ tool_calls: [call('{"answer":"A"}')] }, 'tool_calls')
      return new Promise<Response>((_, reject) =>
        init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason)),
      )
    }),
  )
  assert.equal(run.predictions[0].status, 'timeout')
  assert.equal(run.predictions[0].latency_seconds, 1)
  assert.equal(score(bank, run).checkpoint?.recovered, 1)
})
test('鉴权失败后自动暂停后续题目', async () => {
  const data = {
    ...b,
    suites: [{ id: 'all', title: 'all', ids: ['one', 'two'], hash: await sha(['one', 'two']) }],
  }
  const r = await createRun(data, 'all', ['one', 'two'], optionsSchema.parse({ model: 'x' }), base)
  let n = 0
  const result = await runExperiment(
    r,
    data,
    [...bank.questions, { ...bank.questions[0], id: 'two' }],
    host(async () => {
      n++
      return new Response('', { status: 401 })
    }),
  )
  assert.equal(n, 1)
  assert.equal(result.state, 'paused')
  assert.equal(result.predictions[0].error, 'HTTP 401')
})
for (const cause of ['401', '手动暂停', '回调暂停', '检查点续跑鉴权失败']) {
  test('限速等待在' + cause + '后立即退出，并保留在途作答', { timeout: 3000 }, async () => {
    const ids = ['one', 'two', 'three']
    const data = { ...b, suites: [{ id: 'all', title: 'all', ids, hash: await sha(ids) }] }
    const questions = ids.map((id) => ({ ...bank.questions[0], id }))
    const resumed = cause === '检查点续跑鉴权失败'
    const unauthorized = resumed || cause === '401'
    const options = optionsSchema.parse({
      model: 'x',
      concurrency: 3,
      rpm: 1,
      retries: 0,
      protocol: resumed ? 'checkpoint' : 'strict',
      timeout: 120,
    })
    const input = await createRun(data, 'all', ids, options, base)
    if (resumed)
      input.active = ids.map((id) => ({
        id,
        started: Date.now() - 500,
        requiresContext: false,
        attempts: [],
        checkpoints: [{ elapsed_seconds: 0.2, answer: 'A' }],
      }))
    const pause = new AbortController()
    const stop = new AbortController()
    const watchdog = setTimeout(() => stop.abort(), 1800)
    let sent = 0
    try {
      const run = await runExperiment(
        input,
        data,
        questions,
        host(
          async (_, init) => {
            sent++
            if (unauthorized) return new Response('', { status: 401 })
            pause.abort()
            await new Promise((resolve) => setTimeout(resolve, 15))
            assert.equal(init?.signal?.aborted, false)
            return chat({ content: 'ANSWER: A' })
          },
          {
            signal: stop.signal,
            pauseSignal: cause === '回调暂停' ? undefined : pause.signal,
            paused: () => pause.signal.aborted,
          },
        ),
      )
      assert.equal(stop.signal.aborted, false, '不应等待下一分钟的限速名额')
      assert.equal(run.state, 'paused')
      assert.equal(sent, 1)
      assert.equal(run.predictions.length, 1)
      assert.equal(run.predictions[0].status, unauthorized ? 'api_error' : 'ok')
      assert.deepEqual(run.active, input.active.slice(1))
    } finally {
      clearTimeout(watchdog)
    }
  })
}
test('并发限制、题目隔离以及有序结果', async () => {
  const ids = ['one', 'two', 'three', 'four']
  const d = { ...b, suites: [{ id: 'all', title: 'all', ids, hash: await sha(ids) }] }
  const r = await createRun(d, 'all', ids, optionsSchema.parse({ model: 'x', concurrency: 2 }), base)
  let active = 0,
    high = 0
  const questions = ids.map((id) => ({ id, type: 'text', prompt: id }))
  const result = await runExperiment(
    r,
    d,
    questions,
    host(async (_, init) => {
      const messages = JSON.parse(String(init?.body)).messages
      high = Math.max(high, ++active)
      await new Promise((resolve) => setTimeout(resolve, messages[0].content === 'one' ? 30 : 5))
      active--
      return chat({ content: messages[0].content })
    }),
  )
  assert.equal(high, 2)
  assert.deepEqual(
    result.predictions.map((p) => p.response),
    ids,
  )
  assert.equal(result.state, 'completed')
})
test('重复调用、未知工具、每轮多次请求、超限调用一律拒绝', async () => {
  for (const scenario of ['duplicate', 'unknown', 'multiple', 'limit']) {
    let n = 0
    const result = await runExperiment(
      await make({ protocol: 'checkpoint' }),
      b,
      bank.questions,
      host(async () => {
        n++
        const c = call('{}', scenario === 'duplicate' ? 'again' : String(n))
        if (scenario === 'unknown') c.function.name = 'other'
        return chat({ tool_calls: scenario === 'multiple' ? [c, c] : [c] }, 'tool_calls')
      }),
    )
    assert.equal(result.predictions[0].status, 'tool_call')
    assert.equal(
      result.predictions[0].checkpoints.length,
      scenario === 'limit' ? 8 : scenario === 'duplicate' ? 1 : 0,
    )
  }
})
test('重试只发生在尚未接收正文的网络错误中', async () => {
  let n = 0
  const r = await runExperiment(
    await make({ retries: 1 }),
    b,
    bank.questions,
    host(async () => (!n++ ? new Response('', { status: 503 }) : chat({ content: 'A' }))),
  )
  assert.equal(usage(r).requests, 2)
  assert.equal(usage(r).unmetered_requests, 1)
  assert.equal(r.predictions[0].status, 'ok')
})
test('已经恢复的实验不能切换目的地或更换图片', async () => {
  const r = await make()
  const offline = host(async () => {
    throw Error('不得请求')
  })
  await assert.rejects(
    runExperiment(r, b, bank.questions, { ...offline, base: 'https://other.example' }),
    /服务地址/,
  )
  await assert.rejects(
    runExperiment(r, b, [{ ...bank.questions[0], image: 'file.png', imageHash: 'xyz' }], {
      ...offline,
      image: async () => new Uint8Array([1]),
    }),
    /题图摘要/,
  )
})

test('CLI 密钥按服务商隔离，回环地址允许缺省', () => {
  const env = { OPENAI_API_KEY: 'openai-only' }
  assert.throws(() => providerKey('gemini', base, env), /GEMINI_API_KEY/)
  assert.throws(() => providerKey('anthropic', base, env), /ANTHROPIC_API_KEY/)
  assert.equal(providerKey('gemini', 'http://localhost:1234', env), '')
  assert.equal(providerKey('openai-responses', base, env), 'openai-only')
  assert.equal(providerKey('anthropic', base, { ...env, ANTHROPIC_API_KEY: 'a' }), 'a')
  assert.equal(providerKey('gemini', base, { ...env, GOOGLE_API_KEY: 'g' }), 'g')
  assert.equal(providerKey('gemini', base, { GOOGLE_API_KEY: 'g', GEMINI_API_KEY: 'm' }), 'm')
})

test('Gemini 完整地址必须与记录模型一致，创建实验和实际请求都检查', async () => {
  const full = base + '/models/demo:generateContent'
  const config = optionsSchema.parse({ api: 'gemini', model: 'other' })
  await assert.rejects(createRun(b, 'all', ['one'], config, full), /模型 ID 不一致/)
  const normalized = endpoint(full, 'gemini', 'models/demo')
  assert.equal(requestUrl(normalized, 'gemini', 'demo', false), full)
  assert.throws(() => requestUrl(normalized, 'gemini', 'other', true), /模型 ID 不一致/)
})

test('多协议地址规范化与 Gemini 流式路径生成', () => {
  assert.equal(endpoint('https://api.openai.com', 'openai-chat'), 'https://api.openai.com/v1/chat/completions')
  assert.equal(endpoint('https://api.openai.com', 'openai-responses'), 'https://api.openai.com/v1/responses')
  assert.equal(endpoint('https://gateway.example/v1/', 'openai-responses'), 'https://gateway.example/v1/responses')
  assert.equal(endpoint('https://api.anthropic.com', 'anthropic'), 'https://api.anthropic.com/v1/messages')
  assert.equal(endpoint('https://api.anthropic.com/v1/', 'anthropic'), 'https://api.anthropic.com/v1/messages')
  assert.equal(endpoint('https://gateway.example/custom', 'anthropic'), 'https://gateway.example/custom/messages')
  assert.equal(
    endpoint('https://generativelanguage.googleapis.com', 'gemini'),
    'https://generativelanguage.googleapis.com/v1beta',
  )
  assert.equal(
    endpoint('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent', 'gemini'),
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro',
  )
  assert.equal(
    requestUrl('https://generativelanguage.googleapis.com/v1beta', 'gemini', 'models/gemini-3-pro', true),
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-3-pro:streamGenerateContent?alt=sse',
  )
  assert.equal(
    requestUrl('https://generativelanguage.googleapis.com/v1beta', 'gemini', 'gemini-3-pro', false),
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-3-pro:generateContent',
  )
})

test('MRBench 支持 OpenAI Responses / Gemini / Anthropic 图像输入与 Checkpoint 流式往返', async () => {
  const png = new Uint8Array([137, 80, 78, 71])
  const imgHash = await sha(png)
  const imgQuestion = { ...bank.questions[0], image: 'q.png', imageHash: imgHash }
  const imgBank: Bank = { questions: [imgQuestion], keys: bank.keys }
  const imgDataset = { ...b, hash: await sha(imgBank) }

  // 1. OpenAI Responses (SSE checkpoint + image + reasoning preservation)
  {
    let turn = 0
    const r = await createRun(
      imgDataset,
      'all',
      ['one'],
      optionsSchema.parse({
        api: 'openai-responses',
        model: 'gpt-5',
        protocol: 'checkpoint',
        effort: 'medium',
        maxTokens: 2048,
      }),
      'https://api.openai.com/v1',
    )
    const done = await runExperiment(r, imgDataset, imgBank.questions, {
      ...host(async (url, init) => {
        assert.equal(url, 'https://api.openai.com/v1/responses')
        const body = JSON.parse(String(init?.body))
        assert.equal(body.max_output_tokens, 2048)
        assert.deepEqual(body.reasoning, { effort: 'medium' })
        assert.equal(body.input[0].content[1].type, 'input_image')
        assert.ok(body.input[0].content[1].image_url.startsWith('data:image/png;base64,'))
        if (turn++ === 0) {
          const events = [
            { type: 'response.output_item.added', output_index: 0, item: { type: 'reasoning', id: 'rs_1' } },
            {
              type: 'response.output_item.added',
              output_index: 1,
              item: { type: 'function_call', id: 'fc_1', call_id: 'c1', name: 'checkpoint', arguments: '' },
            },
            { type: 'response.function_call_arguments.delta', output_index: 1, delta: '{"answer":"B"}' },
            {
              type: 'response.completed',
              response: {
                status: 'completed',
                output: [
                  { type: 'reasoning', id: 'rs_1', summary: [] },
                  { type: 'function_call', id: 'fc_1', call_id: 'c1', name: 'checkpoint', arguments: '{"answer":"B"}' },
                ],
                usage: { input_tokens: 10, output_tokens: 6 },
              },
            },
          ]
          return new Response(events.map((e) => 'data: ' + JSON.stringify(e) + '\n\n').join(''), {
            headers: { 'content-type': 'text/event-stream' },
          })
        }
        assert.equal(body.input[1].type, 'reasoning')
        assert.equal(body.input[3].type, 'function_call_output')
        assert.equal(body.input[3].call_id, 'c1')
        return Response.json({
          status: 'completed',
          output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'ANSWER: A' }] }],
          usage: { input_tokens: 14, output_tokens: 4 },
        })
      }),
      base: 'https://api.openai.com/v1',
      image: async () => png,
    })
    assert.equal(done.predictions[0].status, 'ok')
    assert.equal(done.predictions[0].requiresContext, true)
    assert.equal(score(imgBank, done).results.one.correct, true)
    assert.equal(usage(done).total_tokens, 34)
  }

  // 2. Gemini (image inlineData + checkpoint + thinking budget disabled)
  {
    let turn = 0
    const r = await createRun(
      imgDataset,
      'all',
      ['one'],
      optionsSchema.parse({
        api: 'gemini',
        model: 'gemini-2.5-pro',
        protocol: 'checkpoint',
        thinking: 'disabled',
        maxTokens: 1024,
        stream: false,
      }),
      'https://generativelanguage.googleapis.com/v1beta',
    )
    const done = await runExperiment(r, imgDataset, imgBank.questions, {
      ...host(async (url, init) => {
        assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent')
        const body = JSON.parse(String(init?.body))
        assert.deepEqual(body.generationConfig, {
          maxOutputTokens: 1024,
          thinkingConfig: { thinkingBudget: 0 },
        })
        assert.equal(body.contents[0].parts[1].inlineData.mimeType, 'image/png')
        if (turn++ === 0) {
          return Response.json({
            candidates: [
              {
                content: {
                  role: 'model',
                  parts: [{ functionCall: { name: 'checkpoint', args: { answer: 'A' } } }],
                },
                finishReason: 'STOP',
              },
            ],
            usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 3 },
          })
        }
        return Response.json({
          candidates: [
            {
              content: { role: 'model', parts: [{ text: 'ANSWER: A' }] },
              finishReason: 'STOP',
            },
          ],
          usageMetadata: { promptTokenCount: 15, candidatesTokenCount: 5 },
        })
      }),
      base: 'https://generativelanguage.googleapis.com/v1beta',
      image: async () => png,
    })
    assert.equal(done.predictions[0].status, 'ok')
    assert.equal(done.predictions[0].requiresContext, false)
    assert.equal(score(imgBank, done).results.one.correct, true)
    assert.equal(usage(done).total_tokens, 35)
  }

  // 3. Anthropic (image base64 + truncated max_tokens handling)
  {
    const r = await createRun(
      imgDataset,
      'all',
      ['one'],
      optionsSchema.parse({
        api: 'anthropic',
        model: 'claude-sonnet-4-6',
        stream: false,
      }),
      'https://api.anthropic.com/v1',
    )
    const done = await runExperiment(r, imgDataset, imgBank.questions, {
      ...host(async (url, init) => {
        assert.equal(url, 'https://api.anthropic.com/v1/messages')
        const body = JSON.parse(String(init?.body))
        assert.equal(body.messages[0].content[1].type, 'image')
        assert.equal(body.messages[0].content[1].source.media_type, 'image/png')
        return Response.json({
          content: [{ type: 'text', text: 'partial' }],
          stop_reason: 'max_tokens',
          usage: { input_tokens: 8, output_tokens: 16384 },
        })
      }),
      base: 'https://api.anthropic.com/v1',
      image: async () => png,
    })
    assert.equal(done.predictions[0].status, 'truncated')
    assert.equal(usage(done).total_tokens, 16392)
  }
})
