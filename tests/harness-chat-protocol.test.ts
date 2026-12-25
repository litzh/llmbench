import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { buildHarnessRequest, requestHarnessTurn } from '../packages/engine/chat.ts'
import { optionsSchema, type ApiProtocol } from '../packages/engine/types.ts'
import { presetForTier } from '../packages/engine/harness/config.ts'
import { resolveContext } from '../packages/engine/harness/context.ts'
import { createNodeSandbox } from '../packages/engine/harness/node-sandbox.ts'
import { runAgentTurn } from '../packages/engine/harness/runner.ts'
import type { AgentHistory, HarnessConfig, TaskContent } from '../packages/engine/harness/types.ts'

const apis: ApiProtocol[] = ['openai-chat', 'openai-responses', 'gemini', 'anthropic']
const apiKey = 'sk-credential-123'
const privateData = 'provider-private-block'
const baseUrl = 'https://example.invalid/v1'
const sandbox = createNodeSandbox()
const rich: TaskContent[] = [
  { type: 'text', text: '第一次提问' },
  { type: 'image', mimeType: 'image/png', data: 'YWJj' },
]
const options = (api: ApiProtocol, stream = false) =>
  optionsSchema.parse({ api, model: 'test-model', stream })

function answer(api: ApiProtocol, text: string) {
  if (api === 'openai-chat')
    return { choices: [{ message: { role: 'assistant', content: text }, finish_reason: 'stop' }] }
  if (api === 'openai-responses')
    return {
      status: 'completed',
      output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }],
    }
  if (api === 'gemini')
    return { candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] }
  return { content: [{ type: 'text', text }], stop_reason: 'end_turn' }
}

type Tool = [string, Record<string, unknown>]
const pair: Tool[] = [
  ['memo_set', { key: 'value', value: '实际工具结果' }],
  ['memo_get', { key: 'value' }],
]
function tools(api: ApiProtocol, entries: Tool[] = pair, prefix = 'ref') {
  const calls = entries.map(([name, args], i) => ({ name, args, id: prefix + i }))
  if (api === 'openai-chat')
    return {
      choices: [
        {
          message: {
            role: 'assistant',
            reasoning_content: '推理摘要',
            tool_calls: calls.map(({ name, id, args }) => ({
              id,
              type: 'function',
              function: { name, arguments: JSON.stringify(args) },
            })),
          },
          finish_reason: 'tool_calls',
        },
      ],
    }
  if (api === 'openai-responses')
    return {
      status: 'completed',
      output: [
        { type: 'reasoning', encrypted_content: privateData, summary: [{ text: '推理摘要' }] },
        ...calls.map(({ name, id, args }) => ({
          type: 'function_call',
          name,
          call_id: id,
          arguments: JSON.stringify(args),
        })),
      ],
    }
  if (api === 'gemini')
    return {
      candidates: [
        {
          content: {
            parts: [
              { text: '推理摘要', thought: true },
              ...calls.map((functionCall) => ({ functionCall, thoughtSignature: privateData })),
            ],
          },
          finishReason: 'STOP',
        },
      ],
    }
  return {
    content: [
      { type: 'thinking', thinking: '推理摘要', signature: privateData },
      ...calls.map(({ name, id, args }) => ({ type: 'tool_use', name, id, input: args })),
    ],
    stop_reason: 'tool_use',
  }
}

function config(): HarnessConfig {
  const c = presetForTier('L2')
  c.capabilities.contextControl = true
  c.context.memoryInjection = 'manual'
  return c
}

interface Send {
  id: string
  content?: TaskContent[]
  responses?: unknown[]
  history?: AgentHistory[]
  summary?: string
  api?: ApiProtocol
  preset?: HarnessConfig
}
async function send({
  id,
  content = [{ type: 'text', text: '提问' + id }],
  history = [],
  summary,
  api = 'openai-chat',
  preset = config(),
  responses = [answer(api, '回复' + id)],
}: Send) {
  const requests: Record<string, any>[] = []
  let retained: string[] = []
  let currentSummary: string | undefined
  const caseRun = await runAgentTurn(
    {
      caseId: id,
      title: id,
      content,
      previous: { memory: {}, vfs: {} },
      onHistory(ids, next) {
        retained = ids
        currentSummary = next
      },
    },
    preset,
    {
      mode: 'live',
      options: options(api),
      signal: new AbortController().signal,
      sandbox,
      baseUrl,
      apiKey,
      chat: { history, summary },
      systemPrompt: '使用中文。' + apiKey,
      send: async (_url, init) => {
        requests.push(JSON.parse(String(init?.body)))
        assert.ok(responses.length, '发生了意外的额外请求')
        return Response.json(responses.shift())
      },
    },
  )
  const loaded: AgentHistory = JSON.parse(JSON.stringify({ content, caseRun }))
  return { caseRun, requests, loaded, retained, currentSummary }
}

function rows(api: ApiProtocol, body: Record<string, any>): Record<string, any>[] {
  if (api === 'openai-chat') return body.messages.filter((m: any) => m.role !== 'system')
  return body[api === 'gemini' ? 'contents' : api === 'openai-responses' ? 'input' : 'messages']
}

describe('聊天协议与上下文回放', () => {
  for (const [i, api] of apis.entries())
    it(api + ' 在刷新和切换连接后重放完整消息和成对工具', async () => {
      const source = apis[(i + 1) % apis.length]
      const first = await send({
        id: 'one',
        content: rich,
        api: source,
        responses: [tools(source), answer(source, '首条回复')],
      })
      assert.equal(first.caseRun.finalText, '首条回复', first.caseRun.error)
      assert.doesNotMatch(JSON.stringify(first.loaded), /provider-private-block|sk-credential-123/)
      const original = first.loaded.caseRun
      const replay = resolveContext(original, original.turns[1].context!)
      assert.deepEqual(
        replay.protocol,
        JSON.parse(JSON.stringify(first.requests[1]).replaceAll(privateData, '[REDACTED]')),
      )
      const next = await send({ id: 'two', api, history: [first.loaded] })
      assert.equal(next.caseRun.finalText, '回复two', next.caseRun.error)
      const last = await send({ id: 'three', api, history: [first.loaded, next.loaded] })
      assert.equal(last.caseRun.finalText, '回复three', last.caseRun.error)
      const request = last.requests[0]
      const messages = rows(api, request)
      const text = JSON.stringify(request)
      assert.doesNotMatch(
        text,
        /交卷|当前题目|submit|checkpoint|推理摘要|provider-private-block|sk-credential-123/,
      )
      assert.match(text, /使用中文。\[REDACTED\]/)
      assert.match(JSON.stringify(messages[0]), /第一次提问/)
      assert.match(JSON.stringify(messages.at(-4)), /首条回复/)
      assert.match(JSON.stringify(messages.at(-3)), /提问two/)
      assert.match(JSON.stringify(messages.at(-2)), /回复two/)
      assert.match(JSON.stringify(messages.at(-1)), /提问three/)
      const batch = messages.slice(1, -4)
      assert.match(JSON.stringify(batch), /实际工具结果/)
      const ids = ['ref0', 'ref1']
      if (api === 'openai-chat') {
        assert.deepEqual(
          batch[0].tool_calls.map((c: any) => c.id),
          ids,
        )
        assert.deepEqual(
          batch.slice(1).map((r) => r.tool_call_id),
          ids,
        )
      } else if (api === 'openai-responses') {
        assert.deepEqual(
          batch.map((r) => r.type),
          ['function_call', 'function_call', 'function_call_output', 'function_call_output'],
        )
        assert.deepEqual(
          batch.map((r) => r.call_id),
          [...ids, ...ids],
        )
      } else if (api === 'gemini') {
        assert.deepEqual(
          batch[0].parts.map((p: any) => p.functionCall.id),
          ids,
        )
        assert.deepEqual(
          batch[1].parts.map((p: any) => p.functionResponse.id),
          ids,
        )
      } else {
        assert.deepEqual(
          batch[0].content.map((p: any) => p.id),
          ids,
        )
        assert.deepEqual(
          batch[1].content.map((p: any) => p.tool_use_id),
          ids,
        )
      }
      const loaded = last.loaded.caseRun
      const snapshot = loaded.turns[0].context!
      assert.deepEqual(snapshot.chat?.included, ['one', 'two'])
      assert.equal(snapshot.imageCount, 1)
      assert.equal(snapshot.imageBytes, 3)
      assert.equal(snapshot.requestBytes, Buffer.byteLength(text))
      assert.equal(
        snapshot.sections.reduce((n, s) => n + s.bytes, 0),
        snapshot.inputBytes,
      )
      const resolved = resolveContext(loaded, snapshot)
      assert.equal(resolved.chat?.length, 2)
      assert.deepEqual(resolved.protocol, request)
      assert.equal(JSON.stringify(loaded).split('YWJj').length, 2)
    })

  it('不同消息复用同一个调用 ID 时，当前批次保留原 ID，历史请求和结果共同改名', async () => {
    const first = await send({
      id: 'one',
      responses: [tools('openai-chat'), answer('openai-chat', '回复one')],
    })
    const second = await send({
      id: 'two',
      history: [first.loaded],
      responses: [tools('openai-chat'), answer('openai-chat', '回复two')],
    })
    const messages = rows('openai-chat', second.requests[1])
    const calls = messages.flatMap((m) => m.tool_calls ?? []).map((c) => c.id)
    const replies = messages.filter((m) => m.role === 'tool').map((m) => m.tool_call_id)
    assert.deepEqual(calls, replies)
    assert.equal(new Set(calls).size, 4)
    assert.deepEqual(calls.slice(-2), ['ref0', 'ref1'])
    for (const [i, turn] of second.loaded.caseRun.turns.entries()) {
      assert.deepEqual(
        resolveContext(second.loaded.caseRun, turn.context!).protocol,
        second.requests[i],
      )
    }
    assert.equal(first.loaded.caseRun.turns[0].toolCalls[0].id, 'ref0')
  })

  it('切换到结构化参数协议时，跳过无法表达的错误调用整批，仍保留提问和回答', async () => {
    const broken = tools('openai-chat') as Record<string, any>
    broken.choices[0].message.tool_calls[1].function.arguments = '{'
    const first = await send({ id: 'one', responses: [broken, answer('openai-chat', '回复one')] })
    assert.equal(first.caseRun.turns[0].toolCalls[1].errorCode, 'invalid_arguments')
    for (const api of ['anthropic', 'gemini'] as const) {
      const second = await send({ id: 'two', api, history: [first.loaded] })
      assert.equal(second.caseRun.finalText, '回复two')
      assert.equal(rows(api, second.requests[0]).length, 3)
      assert.match(JSON.stringify(second.requests[0]), /回复one/)
      assert.doesNotMatch(JSON.stringify(second.requests[0]), /实际工具结果|ref0|ref1/)
    }
  })

  it('按窗口、无状态和预算裁剪整条旧消息，当前消息及其最新工具对完整保留', async () => {
    const first = await send({
      id: 'one',
      responses: [tools('openai-chat'), answer('openai-chat', '回复one')],
    })
    const second = await send({ id: 'two', history: [first.loaded] })
    const history = [first.loaded, second.loaded]
    for (const strategy of ['window', 'stateless', 'budget'] as const) {
      const preset = config()
      preset.context.strategy = strategy
      preset.context.keepLastTurns = 1
      if (strategy === 'budget') {
        const baseline = await send({ id: 'three', preset: config(), history: [second.loaded] })
        preset.context.maxInputBytes = baseline.caseRun.turns[0].context!.inputBytes + 64
      }
      const { caseRun, requests } = await send({ id: 'three', history, preset })
      assert.deepEqual(
        caseRun.turns[0].context?.chat?.included,
        strategy === 'stateless' ? [] : ['two'],
      )
      assert.doesNotMatch(JSON.stringify(requests[0]), /提问one|回复one|实际工具结果|ref0/)
      assert.match(JSON.stringify(requests[0]), /提问three/)
    }
    const preset = config()
    preset.context.strategy = 'stateless'
    const { requests } = await send({
      id: 'three',
      history,
      preset,
      responses: [tools('openai-chat'), answer('openai-chat', 'OK')],
    })
    assert.doesNotMatch(JSON.stringify(requests[1]), /提问one|提问two/)
    assert.match(JSON.stringify(requests[1]), /实际工具结果/)
    assert.equal(rows('openai-chat', requests[1]).filter((r) => r.role === 'tool').length, 2)
  })

  it('摘要和重置跨消息生效，已删除的历史和工具不会重新出现', async () => {
    const first = await send({ id: 'one' })
    const second = await send({
      id: 'two',
      history: [first.loaded],
      responses: [
        tools('openai-chat'),
        tools('openai-chat', [['context_compact', { summary: '新的摘要' }]], 'compress'),
        answer('openai-chat', '处理完毕'),
      ],
    })
    assert.equal(second.currentSummary, '新的摘要')
    assert.deepEqual(second.retained, [])
    assert.doesNotMatch(JSON.stringify(second.requests.at(-1)), /提问one|实际工具结果/)
    const third = await send({
      id: 'three',
      api: 'anthropic',
      history: [second.loaded],
      summary: second.currentSummary,
      responses: [tools('anthropic', [['context_reset', {}]]), answer('anthropic', '已重置')],
    })
    const firstRequest = third.requests[0]
    assert.match(JSON.stringify(firstRequest), /新的摘要/)
    assert.doesNotMatch(firstRequest.system, /新的摘要/)
    assert.doesNotMatch(JSON.stringify(firstRequest), /实际工具结果|提问one/)
    assert.doesNotMatch(JSON.stringify(third.requests[1]), /新的摘要|提问two/)
    assert.equal(third.currentSummary, undefined)
    assert.deepEqual(third.retained, [])
  })
})

function streamEvents(api: ApiProtocol) {
  const chunks = ['你好，', 'sk-cre', 'dential-123', ' 完成']
  if (api === 'openai-chat')
    return [
      { choices: [{ delta: { reasoning_content: '不该显示' } }] },
      ...chunks.map((content) => ({ choices: [{ delta: { content } }] })),
      { choices: [{ delta: {}, finish_reason: 'stop' }] },
      '[DONE]',
    ]
  if (api === 'openai-responses')
    return [
      { type: 'response.reasoning_text.delta', delta: '不该显示' },
      ...chunks.map((delta) => ({ type: 'response.output_text.delta', delta })),
      { type: 'response.completed', response: answer(api, chunks.join('')) },
    ]
  if (api === 'gemini')
    return [
      { candidates: [{ content: { parts: [{ text: '不该显示', thought: true }] } }] },
      ...chunks.map((text) => ({ candidates: [{ content: { parts: [{ text }] } }] })),
      { candidates: [{ finishReason: 'STOP' }] },
    ]
  return [
    { type: 'message_start', message: {} },
    {
      type: 'content_block_start',
      index: 0,
      content_block: { type: 'thinking', thinking: '不该显示' },
    },
    { type: 'content_block_stop', index: 0 },
    { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
    ...chunks.map((text) => ({
      type: 'content_block_delta',
      index: 1,
      delta: { type: 'text_delta', text },
    })),
    { type: 'content_block_stop', index: 1 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' } },
    { type: 'message_stop' },
  ]
}

function encode(events: unknown[]) {
  return new TextEncoder().encode(
    events.map((e) => 'data: ' + (typeof e === 'string' ? e : JSON.stringify(e)) + '\n\n').join(''),
  )
}

describe('流式增量', () => {
  for (const api of apis)
    it(api + ' 在终止信号前显示公开文本，不输出推理和分片凭据', async () => {
      const events = streamEvents(api)
      const first = events.findIndex((e) => JSON.stringify(e).includes('你好，'))
      const deltas: string[] = []
      let release!: () => void
      const gate = new Promise<void>((resolve) => {
        release = resolve
      })
      const body = new ReadableStream<Uint8Array>({
        async start(controller) {
          const data = encode(events.slice(0, first + 1))
          controller.enqueue(data.slice(0, -8))
          controller.enqueue(data.slice(-8))
          await gate
          controller.enqueue(encode(events.slice(first + 1)))
          controller.close()
        },
      })
      const response = await requestHarnessTurn(
        baseUrl,
        apiKey,
        buildHarnessRequest(options(api, true), '中文', '你好', undefined, [], [], false),
        [],
        0,
        AbortSignal.timeout(2000),
        { input: null, output: null },
        () => {},
        async () => new Response(body, { headers: { 'content-type': 'text/event-stream' } }),
        (delta) => {
          deltas.push(delta)
          release()
        },
      )
      assert.equal(response.status, 'ok')
      assert.equal(deltas[0], '你好，')
      assert.equal(deltas.join(''), '你好，[REDACTED] 完成')
      assert.equal(response.response, deltas.join(''))
    })

  it('断流后不会把已显示的文字当成完整回复', async () => {
    const chunks: string[] = []
    const body = encode([{ choices: [{ delta: { content: '尚未结束' } }] }])
    const response = await requestHarnessTurn(
      baseUrl,
      '',
      buildHarnessRequest(
        options('openai-chat', true),
        undefined,
        '测试',
        undefined,
        [],
        [],
        false,
      ),
      [],
      0,
      new AbortController().signal,
      { input: null, output: null },
      () => {},
      async () => new Response(body, { headers: { 'content-type': 'text/event-stream' } }),
      (delta) => chunks.push(delta),
    )
    assert.deepEqual(chunks, ['尚未结束'])
    assert.equal(response.status, 'invalid_response')
  })
})
