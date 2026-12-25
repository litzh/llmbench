import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  buildHarnessRequest,
  requestHarnessTurn,
  RequestError,
  type HarnessTurn,
} from '../packages/engine/chat.ts'
import type { TaskContent } from '../packages/engine/harness/types.ts'
import { optionsSchema, type ApiProtocol } from '../packages/engine/types.ts'

const protocols: ApiProtocol[] = ['openai-chat', 'openai-responses', 'gemini', 'anthropic']
const tools = ['probe', 'submit'].map((name) => ({
  name,
  description: name,
  parameters: { type: 'object', properties: { value: { type: 'string' } } },
}))
const names = tools.map((t) => t.name)
const ids = ['first', 'second']
const secret = 'sk-local-credential'
const url = 'https://example.invalid/v1'

function request(
  api: ApiProtocol,
  stream = false,
  turns: HarnessTurn[] = [],
  prompt: string | TaskContent[] = '题面',
  image?: string,
) {
  const options = optionsSchema.parse({ api, model: 'mock', stream })
  return buildHarnessRequest(options, undefined, prompt, image, turns, tools, true)
}

function read(api: ApiProtocol, data: unknown, max = 2, allowed = names, key = '') {
  const stream = Array.isArray(data)
  const body = stream
    ? data
        .map(
          (event) =>
            'data: ' + (typeof event === 'string' ? event : JSON.stringify(event)) + '\r\n\r\n',
        )
        .join('')
    : JSON.stringify(data)
  return requestHarnessTurn(
    url,
    key,
    request(api, stream),
    allowed,
    max,
    new AbortController().signal,
    { input: null, output: null },
    () => {},
    async () =>
      new Response(body, {
        headers: {
          'content-type': stream ? 'text/event-stream; charset=utf-8' : 'application/json',
        },
      }),
  )
}

type Fixture = { json: Record<string, any>; events: any[]; history?: unknown[] }

function batch(api: ApiProtocol, second = 'second', truncated = false, value = '结果'): Fixture {
  const calls = [ids[0], second].map((id, i) => ({
    id,
    name: names[i],
    args: { value: String(i) + value },
  }))
  if (api === 'openai-chat') {
    const tool_calls = calls.map(({ id, name, args }) => ({
      type: 'function',
      id,
      function: { name, arguments: JSON.stringify(args) },
    }))
    const message = { content: value, reasoning_content: value, tool_calls }
    const finish_reason = truncated ? 'length' : 'tool_calls'
    const deltas = tool_calls.map((c, index) => ({ ...c, index }))
    return {
      json: { choices: [{ message, finish_reason }] },
      events: [
        { choices: [{ index: 0, delta: { ...message, tool_calls: deltas.reverse() } }] },
        { choices: [{ index: 0, delta: {}, finish_reason }] },
        { choices: [], usage: { prompt_tokens: 10, completion_tokens: 4 } },
        '[DONE]',
      ],
    }
  }
  if (api === 'openai-responses') {
    const output = [
      {
        type: 'reasoning',
        id: 'rs',
        summary: [{ type: 'summary_text', text: value }],
        encrypted_content: 'signature',
      },
      {
        type: 'message',
        id: 'msg',
        role: 'assistant',
        content: [{ type: 'output_text', text: value }],
      },
      ...calls.map(({ id, name, args }, i) => ({
        type: 'function_call',
        id: 'fc_' + i,
        call_id: id,
        name,
        arguments: JSON.stringify(args),
        status: 'completed',
      })),
    ]
    const status = truncated ? 'incomplete' : 'completed'
    const json = {
      status,
      output,
      ...(truncated ? { incomplete_details: { reason: 'max_output_tokens' } } : {}),
    }
    const events = output.flatMap((item, output_index) => {
      const fn = 'arguments' in item
      return [
        {
          type: 'response.output_item.added',
          output_index,
          item: fn ? { ...item, arguments: '', status: 'in_progress' } : item,
        },
        ...(fn
          ? [
              {
                type: 'response.function_call_arguments.delta',
                output_index,
                item_id: item.id,
                delta: item.arguments,
              },
              {
                type: 'response.function_call_arguments.done',
                output_index,
                item_id: item.id,
                arguments: item.arguments,
              },
            ]
          : []),
        { type: 'response.output_item.done', output_index, item },
      ]
    })
    return {
      json,
      events: [...events, { type: 'response.' + status, response: json }],
      history: output,
    }
  }
  if (api === 'gemini') {
    const parts = [
      { text: value, thought: true },
      { text: value },
      ...calls.map((functionCall, i) => ({ functionCall, thoughtSignature: 'sig' + i })),
    ]
    const finishReason = truncated ? 'MAX_TOKENS' : 'STOP'
    return {
      json: { candidates: [{ content: { parts }, finishReason }] },
      events: [
        ...parts.map((part) => ({ candidates: [{ content: { parts: [part] } }] })),
        { candidates: [{ finishReason }] },
      ],
      history: parts,
    }
  }
  const content = [
    { type: 'thinking', thinking: value, signature: 'signature' },
    { type: 'text', text: value },
    ...calls.map(({ id, name, args }) => ({ type: 'tool_use', id, name, input: args })),
  ]
  const stop_reason = truncated ? 'max_tokens' : 'tool_use'
  const events = content.flatMap((b, index) => {
    const deltas =
      'input' in b
        ? [JSON.stringify(b.input).slice(0, 4), JSON.stringify(b.input).slice(4)].map(
            (partial_json) => ({ type: 'input_json_delta', partial_json }),
          )
        : 'signature' in b
          ? [{ type: 'signature_delta', signature: b.signature }]
          : []
    const content_block =
      'input' in b ? { ...b, input: {} } : 'signature' in b ? { ...b, signature: '' } : b
    return [
      { type: 'content_block_start', index, content_block },
      ...deltas.map((delta) => ({ type: 'content_block_delta', index, delta })),
      { type: 'content_block_stop', index },
    ]
  })
  return {
    json: { content, stop_reason },
    events: [
      { type: 'message_start', message: {} },
      ...events,
      { type: 'message_delta', delta: { stop_reason } },
      { type: 'message_stop' },
    ],
    history: content,
  }
}

function userContent(api: ApiProtocol, body: Record<string, any>) {
  if (api === 'openai-responses') return body.input[0].content
  if (api === 'gemini') return body.contents[0].parts
  return body.messages[0].content
}

for (const api of protocols)
  describe(api, () => {
    it('preserves the order and native wire formats of text, images and JSON', () => {
      const prompt: TaskContent[] = [
        { type: 'text', text: '图片一' },
        { type: 'image', mimeType: 'image/png', data: 'YQ==' },
        { type: 'json', value: { label: 2 } },
        { type: 'image', mimeType: 'image/jpeg', data: 'Yg==' },
        { type: 'text', text: '结束' },
      ]
      const text = (text: string) =>
        api === 'gemini'
          ? { text }
          : { type: api === 'openai-responses' ? 'input_text' : 'text', text }
      function image(mimeType: string, data: string) {
        const url = 'data:' + mimeType + ';base64,' + data
        if (api === 'openai-chat') return { type: 'image_url', image_url: { url } }
        if (api === 'openai-responses') return { type: 'input_image', image_url: url }
        if (api === 'gemini') return { inlineData: { mimeType, data } }
        return { type: 'image', source: { type: 'base64', media_type: mimeType, data } }
      }
      const a = image('image/png', 'YQ=='),
        b = image('image/jpeg', 'Yg==')
      assert.deepEqual(userContent(api, request(api, false, [], prompt).body), [
        text('图片一'),
        a,
        text('{"label":2}'),
        b,
        text('结束'),
      ])
      assert.deepEqual(
        userContent(api, request(api, false, [], '旧版', 'data:image/png;base64,YQ==').body),
        [text('旧版'), a],
      )
      assert.throws(
        () =>
          request(
            api,
            false,
            [],
            [{ type: 'image', mimeType: 'image/png', data: 'https://example.invalid' }],
          ),
        /图片/,
      )
    })

    for (const mode of ['json', 'events'] as const) {
      it(
        mode + ' pairs both results and replays signed or reasoning fields unchanged',
        async () => {
          const fixture = batch(api)
          const reply = await read(api, fixture[mode])
          assert.equal(reply.status, 'tool_calls')
          assert.equal(reply.content, '结果')
          assert.equal(reply.reasoning, '结果')
          assert.deepEqual(
            reply.calls.map((c) => c.id),
            ids,
          )
          assert.deepEqual(
            reply.calls.map((c) => c.name),
            names,
          )
          assert.deepEqual(
            reply.calls.map((c) => JSON.parse(c.arguments).value),
            ['0结果', '1结果'],
          )
          assert.deepEqual(reply.raw, fixture.history)
          const turn = {
            ...reply,
            calls: reply.calls.map((call, i) => ({
              call: { ...call, id: 'local-' + i },
              result: { ok: true, result: i },
            })),
          }
          const { body } = request(api, mode === 'events', [turn])
          if (api === 'openai-chat') {
            assert.equal(body.messages[1].reasoning_content, reply.reasoning)
            assert.deepEqual(
              body.messages[1].tool_calls.map((c: any) => c.id),
              ids,
            )
            assert.deepEqual(
              body.messages.slice(2).map((m: any) => m.tool_call_id),
              ids,
            )
          } else if (api === 'openai-responses') {
            assert.deepEqual(body.input.slice(1, -2), reply.raw)
            assert.deepEqual(
              body.input.slice(-2).map((m: any) => m.call_id),
              ids,
            )
          } else if (api === 'gemini') {
            assert.deepEqual(body.contents[1].parts, reply.raw)
            assert.deepEqual(
              body.contents[2].parts.map((p: any) => p.functionResponse.id),
              ids,
            )
          } else {
            assert.deepEqual(body.messages[1].content, reply.raw)
            assert.deepEqual(
              body.messages[2].content.map((p: any) => p.tool_use_id),
              ids,
            )
          }
        },
      )
      it(
        mode + ' rejects whole batches with truncation, duplicate IDs, disabled or excess calls',
        async () => {
          assert.equal((await read(api, batch(api, 'second', true)[mode])).status, 'truncated')
          assert.equal((await read(api, batch(api, 'first')[mode])).status, 'tool_call')
          assert.equal((await read(api, batch(api)[mode], 1)).status, 'tool_call')
          assert.equal((await read(api, batch(api)[mode], 2, ['probe'])).status, 'tool_call')
          assert.equal((await read(api, batch(api, ' ')[mode])).status, 'tool_call')
        },
      )
      it(mode + ' removes credentials from text, arguments and replayed history', async () => {
        const reply = await read(api, batch(api, 'second', false, secret)[mode], 2, names, secret)
        assert.equal(reply.status, 'tool_calls')
        assert.ok(!JSON.stringify(reply).includes(secret))
        assert.equal(reply.content, '[REDACTED]')
        assert.equal(
          (await read(api, batch(api, secret)[mode], 2, names, secret)).status,
          'tool_call',
        )
      })
    }
    it('rejects interrupted streams even when both calls are fully formed', async () => {
      assert.equal((await read(api, batch(api).events.slice(0, -1))).status, 'invalid_response')
    })
  })

it('returns plain final answers for each protocol in both modes', async () => {
  const message = { role: 'assistant', content: '42' }
  const responses = {
    status: 'completed',
    output: [{ type: 'message', content: [{ type: 'output_text', text: '42' }] }],
  }
  const gemini = { candidates: [{ content: { parts: [{ text: '42' }] }, finishReason: 'STOP' }] }
  const block = { type: 'text', text: '42' }
  const fixtures: Record<ApiProtocol, Fixture> = {
    'openai-chat': {
      json: { choices: [{ message, finish_reason: 'stop' }] },
      events: [{ choices: [{ delta: message, finish_reason: 'stop' }] }, '[DONE]'],
    },
    'openai-responses': {
      json: responses,
      events: [{ type: 'response.completed', response: responses }],
    },
    gemini: { json: gemini, events: [gemini] },
    anthropic: {
      json: { content: [block], stop_reason: 'end_turn' },
      events: [
        { type: 'message_start', message: {} },
        { type: 'content_block_start', index: 0, content_block: block },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: 'end_turn' } },
        { type: 'message_stop' },
      ],
    },
  }
  for (const api of protocols) {
    for (const data of [fixtures[api].json, fixtures[api].events])
      assert.deepEqual(await read(api, data, 0, []), { status: 'ok', response: '42' })
  }
})

it('keeps generated Gemini IDs local and preserves the original function order', async () => {
  const { json } = batch('gemini')
  for (const part of json.candidates[0].content.parts)
    if (part.functionCall) delete part.functionCall.id
  const reply = await read('gemini', json)
  assert.equal(reply.status, 'tool_calls')
  assert.notEqual(reply.calls[0].id, reply.calls[1].id)
  const turn = { ...reply, calls: reply.calls.map((call) => ({ call, result: { ok: true } })) }
  const { body } = request('gemini', false, [turn])
  assert.deepEqual(
    body.contents[2].parts.map((p: any) => p.functionResponse.name),
    names,
  )
  for (const c of reply.calls) assert.ok(!JSON.stringify(body).includes(c.id))
})

it('does not substitute item IDs for missing Responses call IDs or ignore a changed final call', async () => {
  const { json } = batch('openai-responses')
  delete json.output.at(-1).call_id
  assert.equal((await read('openai-responses', json)).status, 'tool_call')
  const { events } = batch('openai-responses')
  const final = structuredClone(events.at(-1))
  final.response.output.at(-1).call_id = 'replacement'
  assert.equal(
    (await read('openai-responses', [...events.slice(0, -1), final])).status,
    'invalid_response',
  )
})

it('rejects missing or contradictory termination reasons and unclosed content blocks', async () => {
  const { json: chat } = batch('openai-chat')
  chat.choices[0].finish_reason = 'stop'
  assert.equal((await read('openai-chat', chat)).status, 'tool_call')
  const { json: responses } = batch('openai-responses')
  responses.output.at(-1).status = 'in_progress'
  assert.equal((await read('openai-responses', responses)).status, 'invalid_response')
  const { json: gemini } = batch('gemini')
  delete gemini.candidates[0].finishReason
  assert.equal((await read('gemini', gemini)).status, 'invalid_response')
  const { events } = batch('anthropic')
  events.splice(-3, 1)
  assert.equal((await read('anthropic', events)).status, 'invalid_response')
})

it('keeps HTTP status and abort distinct from malformed provider data without echoing credentials', async () => {
  const abort = new AbortController()
  const send = (mock: typeof fetch) =>
    requestHarnessTurn(
      url,
      secret,
      request('openai-chat'),
      names,
      2,
      abort.signal,
      { input: null, output: null },
      () => {},
      mock,
    )
  await assert.rejects(
    send(async () => new Response(secret, { status: 429 })),
    (e) => e instanceof RequestError && e.code === 429,
  )
  assert.equal((await send(async () => new Response(secret))).status, 'invalid_response')
  await assert.rejects(
    send(async () => {
      throw new Error(secret)
    }),
    (e) => e instanceof Error && !e.message.includes(secret),
  )
  abort.abort()
  await assert.rejects(
    send(async () => new Response(secret)),
    { name: 'AbortError' },
  )
})
