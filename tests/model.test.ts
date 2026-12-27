import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createModelClient,
  modelConfigSchema,
  modelFingerprint,
  NetworkError,
  optionsSchema,
  RequestError,
  type ApiProtocol,
  type ModelMessage,
  type ModelRequest,
} from '@llmbench/model'

const baseUrl = 'https://example.invalid/v1'
const apiKey = 'sk-local-test'
const config = modelConfigSchema.parse({ model: 'mock' })
const user: ModelMessage = { role: 'user', content: '继续' }
const input: ModelRequest = { config, messages: [user] }
const protocols: [ApiProtocol, string, unknown][] = [
  [
    'openai-chat',
    '/chat/completions',
    {
      choices: [{ finish_reason: 'stop', message: { content: '完成' } }],
      usage: { prompt_tokens: 6, completion_tokens: 3 },
    },
  ],
  [
    'openai-responses',
    '/responses',
    {
      status: 'completed',
      output: [
        { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '完成' }] },
      ],
      usage: { input_tokens: 6, output_tokens: 3 },
    },
  ],
  [
    'anthropic',
    '/messages',
    {
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: '完成' }],
      usage: { input_tokens: 5, cache_read_input_tokens: 1, output_tokens: 3 },
    },
  ],
  [
    'gemini',
    '/models/mock:generateContent',
    {
      candidates: [{ content: { parts: [{ text: '完成' }] }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 6, candidatesTokenCount: 2, thoughtsTokenCount: 1 },
    },
  ],
]

for (const [api, suffix, body] of protocols) {
  test(api + ' 独立请求保留公开历史、图片和 JSON，汇总用量', async () => {
    let url,
      sent = ''
    const client = createModelClient({
      baseUrl,
      apiKey,
      send: async (target, init) => {
        url = String(target)
        sent = String(init?.body)
        return Response.json(body)
      },
    })
    const messages: ModelMessage[] = [
      { role: 'system', content: '规则' },
      {
        role: 'user',
        content: [
          { type: 'image', mimeType: 'image/png', data: 'YWJj' },
          { type: 'json', value: { label: '输入' } },
        ],
      },
      {
        role: 'tool',
        turn: {
          content: '查询中',
          reasoning: '私有推理',
          raw: [{ text: '私有块' }],
          calls: [
            { call: { id: 'first', name: 'lookup', arguments: '{}' }, result: { value: '已找到' } },
          ],
        },
      },
      { role: 'assistant', content: '前文' },
      user,
    ]
    const result = await client.generate({
      messages,
      config: optionsSchema.parse({
        api,
        model: 'mock',
        stream: false,
        concurrency: 2,
        protocol: 'checkpoint',
      }),
    })
    assert.equal(url, baseUrl + suffix)
    for (const text of ['规则', 'YWJj', '输入', '查询中', '已找到', '前文', '继续'])
      assert.ok(sent.includes(text), text)
    assert.doesNotMatch(sent, /私有|concurrency|checkpoint|sk-local-test/)
    assert.deepEqual(result, {
      reply: { status: 'ok', response: '完成' },
      usage: { input: 6, output: 3 },
    })
  })
}

test('同一问题的工具结果带回调用 ID 与推理，支持关闭后续调用', async () => {
  const tools = [{ name: 'lookup', description: '查询', parameters: { type: 'object' } }]
  const calls = [{ id: 'wire-1', type: 'function', function: { name: 'lookup', arguments: '{}' } }]
  const bodies: string[] = []
  const client = createModelClient({
    baseUrl,
    send: async (_, init) => {
      bodies.push(String(init?.body))
      return Response.json({
        choices: [
          {
            finish_reason: 'tool_calls',
            message: { reasoning_content: '保留', tool_calls: calls },
          },
        ],
      })
    },
  })
  const { reply } = await client.generate({ ...input, tools })
  assert.equal(reply.status, 'tool_calls')
  const next = await client.generate(
    {
      ...input,
      tools,
      messages: [
        user,
        {
          role: 'tool',
          turn: {
            ...reply,
            calls: reply.calls.map((call) => ({ call, result: { count: 2 } })),
          },
        },
      ],
    },
    { maxCalls: 0 },
  )
  const { messages, tool_choice } = JSON.parse(bodies[1])
  assert.equal(messages[1].reasoning_content, '保留')
  assert.deepEqual(messages[1].tool_calls, calls)
  assert.equal(messages[2].tool_call_id, 'wire-1')
  assert.equal(messages[2].content, '{"count":2}')
  assert.equal(tool_choice, 'none')
  assert.equal(next.reply.status, 'tool_call')
})

function stream(...parts: string[]) {
  const data = parts.map(
    (content) => 'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n',
  )
  return new Response(data.join(''), { headers: { 'content-type': 'text/event-stream' } })
}

test('未结束的流只暴露脱敏片段，不能将片段作为完整回答', async () => {
  const client = createModelClient({
    baseUrl,
    apiKey,
    send: async () => stream('片段sk-lo', 'cal-test结束'),
  })
  const chunks: string[] = []
  const result = await client.generate(input, { onTextDelta: (s) => chunks.push(s) })
  assert.deepEqual(chunks, ['片段', '[REDACTED]结束'])
  assert.equal(result.reply.status, 'invalid_response')
})

test('提前取消不发请求，流中取消后不再输出', async () => {
  let sent = 0
  const client = createModelClient({
    baseUrl,
    send: async () => {
      sent++
      return stream('首段', '末段')
    },
  })
  await assert.rejects(client.generate(input, { signal: AbortSignal.abort() }), {
    name: 'AbortError',
  })
  assert.equal(sent, 0)
  const controller = new AbortController()
  const chunks: string[] = []
  await assert.rejects(
    client.generate(input, {
      signal: controller.signal,
      onTextDelta(text) {
        chunks.push(text)
        controller.abort()
      },
    }),
    { name: 'AbortError' },
  )
  assert.deepEqual(chunks, ['首段'])
})

test('请求超时会中止传输并保留 TimeoutError', async () => {
  const client = createModelClient({
    baseUrl,
    send: (_, init) =>
      new Promise((_, reject) => {
        const signal = init!.signal!
        const timer = setTimeout(() => reject(new Error('未收到取消信号')), 5000)
        signal.addEventListener(
          'abort',
          () => {
            clearTimeout(timer)
            reject(signal.reason)
          },
          { once: true },
        )
      }),
  })
  await assert.rejects(client.generate({ ...input, config: { ...config, timeout: 1 } }), {
    name: 'TimeoutError',
  })
})

test('区分 HTTP、网络与配置错误，不泄露凭据', async () => {
  const limited = createModelClient({
    baseUrl,
    apiKey,
    send: async () => new Response(apiKey, { status: 429, headers: { 'Retry-After': '20' } }),
  })
  await assert.rejects(
    limited.generate(input),
    (e) =>
      e instanceof RequestError &&
      e.kind === 'rate_limit' &&
      e.delay === 20 &&
      !e.message.includes(apiKey),
  )
  const offline = createModelClient({
    baseUrl,
    apiKey,
    send: async () => {
      throw new Error(apiKey)
    },
  })
  await assert.rejects(
    offline.generate(input),
    (e) => e instanceof NetworkError && !e.message.includes(apiKey),
  )
  await assert.rejects(offline.generate({ ...input, messages: [] }), /用户消息/)
  await assert.rejects(
    offline.generate({ ...input, config: { ...config, thinking: 'disabled', effort: 'high' } }),
    /关闭思考/,
  )
})

test('切换到结构化参数协议时保留问答，整批省略无法表达的历史调用', async () => {
  const bad: ModelMessage = {
    role: 'tool',
    turn: {
      calls: ['{}', 'broken'].map((args, i) => ({
        call: { id: 'lookup-' + i, name: 'lookup', arguments: args },
        result: { error: '工具参数错误' },
      })),
    },
  }
  for (const [api, , body] of protocols) {
    if (api !== 'gemini' && api !== 'anthropic') continue
    let sent = ''
    const client = createModelClient({
      baseUrl,
      send: async (_, init) => {
        sent = String(init?.body)
        return Response.json(body)
      },
    })
    const model = { ...config, api }
    await assert.rejects(client.generate({ config: model, messages: [user, bad] }), /JSON 对象/)
    assert.equal(sent, '')
    await client.generate({
      config: model,
      messages: [user, bad, { role: 'assistant', content: '前文' }, user],
    })
    assert.match(sent, /前文/)
    assert.doesNotMatch(sent, /broken|lookup|工具参数错误/)
  }
})

test('新旧轮次复用调用标识时仅重命名历史配对，不改写输入', async () => {
  const call = { id: 'local', wireId: 'a', name: 'lookup', arguments: '{}' }
  const turn: ModelMessage = { role: 'tool', turn: { calls: [{ call, result: 1 }] } }
  let sent = ''
  const client = createModelClient({
    baseUrl,
    send: async (_, init) => {
      sent = String(init?.body)
      return Response.json(protocols[0][2])
    },
  })
  await client.generate({
    config,
    messages: [user, turn, { role: 'assistant', content: '前文' }, user, turn],
  })
  const { messages } = JSON.parse(sent)
  assert.equal(messages[1].tool_calls[0].id, 'history_1')
  assert.equal(messages[2].tool_call_id, 'history_1')
  assert.equal(messages[5].tool_calls[0].id, 'a')
  assert.equal(messages[6].tool_call_id, 'a')
  assert.equal(call.wireId, 'a')
})

test('v0.5 已保存的配置保持字段顺序和指纹，调度和定价不进入模型请求', async () => {
  const saved =
    '{"api":"openai-chat","model":"example","protocol":"checkpoint","timeout":600,"concurrency":3,"retries":2,"rpm":100,"effort":"","thinking":"default","stream":true,"streamUsage":true,"maxTokens":0,"tokenField":"max_completion_tokens","inputPrice":1,"outputPrice":2}'
  const options = optionsSchema.parse(JSON.parse(saved))
  assert.equal(JSON.stringify(options), saved)
  const model = modelConfigSchema.parse({ model: 'example' })
  assert.equal(await modelFingerprint('test-endpoint', options), '197888880b52bae1')
  assert.equal(await modelFingerprint('test-endpoint', model), '197888880b52bae1')
  const client = createModelClient({ baseUrl })
  assert.deepEqual(
    client.prepare({ ...input, config: options }),
    client.prepare({ ...input, config: model }),
  )
  assert.throws(() => modelConfigSchema.parse(options))
})
