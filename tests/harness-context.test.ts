import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { z } from 'zod'
import { optionsSchema, type ApiProtocol } from '../packages/engine/types.ts'
import {
  computeHarnessFingerprint,
  experimentPresets,
  harnessConfigSchema,
  presetForTier,
  validateHarnessConfig,
} from '../packages/engine/harness/config.ts'
import { resolveContext, type HarnessRunHost } from '../packages/engine/harness/context.ts'
import { runHarnessCase } from '../packages/engine/harness/runner.ts'
import { createNodeSandbox } from '../packages/engine/harness/node-sandbox.ts'
import type {
  HarnessConfig,
  HarnessTask,
  ManualDecision,
  ManualView,
  TaskSession,
} from '../packages/engine/harness/types.ts'

const sandbox = createNodeSandbox()
function task(extra: Partial<TaskSession> = {}): HarnessTask {
  return {
    id: 'context',
    title: '可见范围',
    createSession() {
      return {
        phase: {
          id: 'exam',
          paperId: 'p1',
          material: [{ type: 'json', value: { paper: '卷一' } }],
        },
        input: { content: [{ type: 'text', text: '请提交 42' }] },
        answerSchema: z.int(),
        tools: [
          {
            name: 'probe',
            description: '观察',
            parameters: z.strictObject({ id: z.int() }),
            execute({ id }) {
              return { output: { id, tokenText: '观察' + id }, recordFact: true }
            },
          },
        ],
        grade({ submission }) {
          return {
            passed: submission === 42,
            score: Number(submission === 42),
            maxScore: 1,
            summary: '整数',
            checks: [],
          }
        },
        ...extra,
      }
    },
  }
}
const options = optionsSchema.parse({ model: 'fixture', stream: false })
function batch(...calls: [string, Record<string, unknown>?][]): ManualDecision {
  return { calls: calls.map(([name, args]) => ({ name, arguments: args ?? {} })) }
}
const finish = { text: '42' }
const probe = (id: number) => batch(['probe', { id }])
function manual(
  config: HarnessConfig,
  steps: ManualDecision[],
  extra: Partial<HarnessRunHost> = {},
  fixture = task(),
) {
  const views: ManualView[] = []
  const host: HarnessRunHost = {
    mode: 'manual',
    options,
    sandbox,
    signal: new AbortController().signal,
    async manual(view) {
      views.push(view)
      return steps.shift()!
    },
    ...extra,
  }
  return { views, done: runHarnessCase(fixture, config, host) }
}

describe('模型输入与轮末状态', () => {
  for (const strategy of ['window', 'stateless', 'full'] as const)
    it(strategy + ' 只选择整轮并保留固定内容', async () => {
      const config = presetForTier('L0')
      Object.assign(config.context, { strategy, keepLastTurns: 2 })
      const { done, views } = manual(config, [
        probe(1),
        batch(['probe', { id: 2 }], ['probe', { id: 22 }]),
        probe(3),
        finish,
      ])
      const c = await done
      assert.equal(c.grade?.passed, true)
      assert.equal(c.usage.input, null)
      const selected = views[3].context
      assert.deepEqual(
        selected.snapshot.includedTurns,
        strategy === 'full' ? [1, 2, 3] : strategy === 'window' ? [2, 3] : [3],
      )
      assert.equal(selected.history.length, selected.snapshot.includedTurns.length)
      if (strategy !== 'full') assert.doesNotMatch(JSON.stringify(selected.protocol), /观察1/)
      if (strategy === 'window') assert.equal(selected.history[0].calls.length, 2)
      assert.match(JSON.stringify(selected.protocol), /卷一/)
      assert.equal(c.turns[0].toolCalls.length, 1)
      assert.deepEqual(resolveContext(c, c.turns[3].context!), selected)
      assert.equal(
        c.turns[0].budgetBefore!.remainingCalls - c.turns[0].budgetAfter!.remainingCalls,
        1,
      )
      assert.equal(c.turns[0].context?.materialRefs[0], c.turns[3].context?.materialRefs[0])
    })

  it('按容量逐轮淘汰，完整模式同样限制下报错，固定内容太大则不调用驱动', async () => {
    const config = presetForTier('L0')
    const steps = [probe(1), probe(2), probe(3), finish]
    const baseline = await manual(config, [...steps]).done
    config.context.maxInputBytes = baseline.turns[1].context!.inputBytes
    const full = manual(config, [...steps])
    const failed = await full.done
    assert.equal(failed.termination, 'context_overflow')
    assert.equal(full.views.length, 2)
    assert.equal(failed.turns[2].context?.requestBytes, 0)
    config.context.strategy = 'budget'
    const trimmed = await manual(config, [...steps]).done
    assert.equal(trimmed.termination, 'text')
    assert.deepEqual(trimmed.turns[3].context!.includedTurns, [3])
    assert.deepEqual(
      trimmed.turns[3].context!.exclusions.map((i) => i.reason),
      ['budget', 'budget'],
    )
    config.context.maxInputBytes--
    const latest = await manual(config, [...steps]).done
    assert.equal(latest.termination, 'context_overflow')
    assert.deepEqual(latest.turns[1].context?.includedTurns, [1])
    config.context.maxInputBytes = 16
    let requests = 0
    const blocked = await manual(config, [], {
      mode: 'live',
      baseUrl: 'https://example.invalid',
      send: async () => {
        requests++
        throw Error()
      },
    }).done
    assert.equal(blocked.termination, 'context_overflow')
    assert.equal(requests, 0)
    assert.equal(
      blocked.turns[0].context!.sections.reduce((n, s) => n + s.bytes, 0),
      blocked.turns[0].context!.inputBytes,
    )
  })

  for (const mode of ['index', 'manual', 'pinned', 'full'] as const)
    it(mode + ' 注入只使用本轮开始之前的值', async () => {
      const config = presetForTier('L2')
      config.context.memoryInjection = mode
      if (mode === 'pinned') config.context.pinnedKeys = ['n', 'unset']
      const { views, done } = manual(config, [
        batch(
          ['memo_set', { key: 'n', value: null }],
          ['memo_set', { key: 'title', value: '测试' }],
        ),
        probe(2),
        finish,
      ])
      const c = await done
      assert.equal(c.grade?.passed, true)
      const expected = {
        index: [
          { key: 'n', bytes: 4 },
          { key: 'title', bytes: 8 },
        ],
        manual: undefined,
        pinned: { n: null },
        full: { n: null, title: '测试' },
      }
      assert.deepEqual(views[1].context.memory, expected[mode])
      assert.doesNotMatch(JSON.stringify(views[0].context), /测试/)
      assert.equal(c.turns[0].memorySnapshot.title, '测试')
      assert.doesNotMatch(views[1].context.snapshot.systemPrompt, /测试/)
      assert.equal(c.turns[1].context?.memoryRef, c.turns[2].context?.memoryRef)
    })

  it('主动摘要和重置整批生效，历史不能重新出现，保留记忆、事实、文件和试卷', async () => {
    const config = presetForTier('L4')
    config.capabilities.contextControl = true
    const { views, done } = manual(config, [
      batch(['memo_set', { key: 'n', value: 1 }], ['probe', { id: 1 }]),
      batch(
        ['context_compact', { summary: '第一次摘要' }],
        ['context_reset'],
        ['fs_write', { path: 'note', content: 'kept' }],
      ),
      batch(['context_compact', { summary: '第二次摘要', keepLastTurns: 1 }]),
      batch(['context_reset'], ['probe', { id: 4 }]),
      probe(5),
      finish,
    ])
    const c = await done
    assert.equal(c.grade?.passed, true)
    assert.deepEqual(
      c.turns[1].toolCalls.map((t) => t.ok),
      [true, false, true],
    )
    const contexts = views.map((v) => v.context)
    assert.equal(contexts[1].snapshot.summary, undefined)
    assert.equal(contexts[2].snapshot.summary, '第一次摘要')
    assert.equal(contexts[2].history[0].calls.length, 3)
    assert.doesNotMatch(contexts[2].snapshot.systemPrompt, /第一次摘要/)
    assert.match(JSON.stringify(contexts[2].protocol), /第一次摘要/)
    assert.equal(contexts[3].snapshot.summary, '第二次摘要')
    assert.doesNotMatch(JSON.stringify(contexts[3].protocol), /第一次摘要/)
    assert.equal(contexts[4].snapshot.summary, undefined)
    assert.deepEqual(contexts[5].snapshot.includedTurns, [4, 5])
    assert.deepEqual(
      contexts[5].snapshot.exclusions.map((i) => i.reason),
      ['compact', 'compact', 'reset'],
    )
    assert.match(JSON.stringify(contexts[5].protocol), /卷一/)
    assert.equal(c.vfs.note.content, 'kept')
    assert.equal(c.memory.n, 1)
    assert.equal(c.facts.length, 3)
    assert.equal(c.turns.length, 6)
    assert.equal(c.usage.chargedToolCalls, 9)
  })

  it('摘要按 UTF-8 限制，整轮输出预留后续调用的错误和关联结果', async () => {
    const config = presetForTier('L2')
    config.capabilities.contextControl = true
    config.limits.maxSummaryBytes = 128
    config.limits.maxTurnOutputBytes = 4096
    const read: [string, Record<string, unknown>] = ['memo_get', { key: 'a' }]
    const { done } = manual(config, [
      batch(['memo_set', { key: 'a', value: '中文🌟'.repeat(500) }]),
      batch(read, read, ['context_compact', { summary: '测'.repeat(43) }], ['memo_get', {}]),
      finish,
    ])
    const c = await done
    const calls = c.turns[1].toolCalls
    assert.ok(calls.reduce((n, t) => n + Buffer.byteLength(JSON.stringify(t.output)), 0) <= 4096)
    assert.equal((calls[0].output as any).result.truncated, true)
    assert.deepEqual(
      calls.map((t) => t.ok),
      [true, true, false, false],
    )
    assert.equal(c.turns[2].context?.summary, undefined)
  })
})

describe('手动驱动及兼容性', () => {
  it('仅等待输入期间停表，工具仍受时限，传给页面的状态是副本', async () => {
    let now = 0
    const config = presetForTier('L2')
    config.limits.timeoutSeconds = 10
    const c = await manual(
      config,
      [],
      {
        clock: { now: () => now },
        manual: async (view) => {
          view.environment.memory.forged = 1
          view.context.snapshot.includedTurns.push(1000)
          now += 60000
          return view.turn === 1 ? probe(1) : finish
        },
      },
      task({
        tools: [
          {
            name: 'probe',
            description: 'slow',
            parameters: z.strictObject({ id: z.int() }),
            execute() {
              now += 500
              return { output: 'ok' }
            },
          },
        ],
      }),
    ).done
    assert.equal(c.grade?.passed, true)
    assert.equal(c.elapsedSeconds, 0.5)
    assert.equal(c.turns[1].manualWaitMs, 60000)
    assert.deepEqual(c.turns[1].context?.includedTurns, [1])
    assert.deepEqual(c.memory, {})
  })

  it('手动输入挂起时可以中止，后续工具不能执行', async () => {
    const controller = new AbortController()
    const c = await manual(presetForTier('L1'), [], {
      signal: controller.signal,
      manual: async () => {
        queueMicrotask(() => controller.abort())
        return new Promise(() => {})
      },
    }).done
    assert.equal(c.termination, 'aborted')
    assert.equal(c.usage.toolCalls, 0)
  })

  it('旧记录按原有记忆行为恢复，预设展开与有效指纹排除未启用字段', async () => {
    for (const { config } of experimentPresets) assert.deepEqual(validateHarnessConfig(config), [])
    const config = presetForTier('L3')
    assert.equal(config.context.memoryInjection, 'index')
    const legacy = harnessConfigSchema.parse({
      ...config,
      context: { strategy: 'full', budgetFeedback: 'automatic' },
    })
    assert.equal(legacy.context.memoryInjection, 'manual')
    const hash = await computeHarnessFingerprint(config)
    config.context.keepLastTurns = 8
    config.limits.maxSummaryBytes = 256
    assert.equal(await computeHarnessFingerprint(config), hash)
    config.context.strategy = 'window'
    assert.notEqual(await computeHarnessFingerprint(config), hash)
    config.context.strategy = 'budget'
    assert.ok(validateHarnessConfig(config).length)
    config.context.maxInputBytes = 1024
    config.context.memoryInjection = 'pinned'
    config.context.pinnedKeys = ['a', 'a']
    assert.ok(validateHarnessConfig(config).length)
  })
})

function mockResponse(api: ApiProtocol, turn: number) {
  const end = turn === 4
  const calls = [1, 2].map((i) => ({
    id: `probe-${turn}-${i}`,
    name: 'probe',
    args: { id: turn * 10 + i },
  }))
  if (api === 'openai-chat')
    return {
      choices: [
        {
          finish_reason: end ? 'stop' : 'tool_calls',
          message: end
            ? { content: '42' }
            : {
                content: '',
                tool_calls: calls.map((c) => ({
                  type: 'function',
                  id: c.id,
                  function: { name: c.name, arguments: JSON.stringify(c.args) },
                })),
              },
        },
      ],
    }
  if (api === 'openai-responses')
    return {
      status: 'completed',
      output: end
        ? [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '42' }] }]
        : [
            { type: 'reasoning', id: 'rs' + turn, summary: [], encrypted_content: 'wire-private' },
            ...calls.map((c) => ({
              type: 'function_call',
              name: c.name,
              id: 'fc' + c.id,
              call_id: c.id,
              arguments: JSON.stringify(c.args),
              status: 'completed',
            })),
          ],
    }
  if (api === 'gemini')
    return {
      candidates: [
        {
          content: {
            parts: end
              ? [{ text: '42' }]
              : calls.map((functionCall) => ({ functionCall, thoughtSignature: 'wire-private' })),
          },
          finishReason: 'STOP',
        },
      ],
    }
  return {
    stop_reason: end ? 'end_turn' : 'tool_use',
    content: end
      ? [{ type: 'text', text: '42' }]
      : [
          { type: 'thinking', thinking: 'checking', signature: 'wire-private' },
          ...calls.map((c) => ({ type: 'tool_use', name: c.name, id: c.id, input: c.args })),
        ],
  }
}

describe('四协议模型视角和存储', () => {
  for (const api of ['openai-chat', 'openai-responses', 'gemini', 'anthropic'] as const) {
    it(api + ' 裁剪后保留完整批次，脱敏回放与发送的 JSON 一致', async () => {
      const config = presetForTier('L2')
      config.context.strategy = 'window'
      config.context.keepLastTurns = 2
      const sent: unknown[] = []
      const fixture = task({
        input: {
          content: [
            { type: 'text', text: '哪一种？' },
            { type: 'image', mimeType: 'image/png', data: 'cGljdHVyZQ==' },
            { type: 'json', value: { label: 'next' } },
          ],
        },
      })
      const { done } = manual(
        config,
        [],
        {
          mode: 'live',
          apiKey: 'local-private-key',
          baseUrl: 'https://example.invalid/v1',
          options: { ...options, api },
          send: async (_url, init) => {
            sent.push(JSON.parse(String(init?.body)))
            return Response.json(mockResponse(api, sent.length))
          },
        },
        fixture,
      )
      const c = await done
      assert.equal(c.termination, 'text', c.error)
      assert.equal(sent.length, 4)
      const stored = JSON.stringify(c)
      assert.doesNotMatch(stored, /local-private-key|wire-private/)
      assert.equal(stored.split('cGljdHVyZQ==').length - 1, 1)
      const loaded = JSON.parse(stored)
      for (const [i, turn] of c.turns.entries()) {
        const snapshot = turn.context!
        const request = JSON.stringify(sent[i])
        assert.equal(snapshot.imageCount, 1)
        assert.equal(snapshot.imageBytes, 7)
        assert.equal(snapshot.requestBytes, Buffer.byteLength(request))
        const resolved = resolveContext(loaded, snapshot)
        assert.deepEqual(
          resolved.protocol,
          JSON.parse(request.replaceAll('wire-private', '[REDACTED]')),
        )
        assert.ok(resolved.history.every((t) => t.calls.length === 2))
      }
      const last = JSON.stringify(sent.at(-1))
      assert.doesNotMatch(last, /probe-1-/)
      for (const id of ['probe-2-1', 'probe-2-2', 'probe-3-1', 'probe-3-2']) {
        assert.equal(last.split(id).length - 1, api === 'openai-responses' ? 3 : 2)
      }
      if (api !== 'openai-chat') assert.match(last, /wire-private/)
      assert.deepEqual(c.turns[3].context!.includedTurns, [2, 3])
    })
  }

  it('长轨迹复用材料与工具定义，持久化体积小于重复保存每次请求', async () => {
    const config = presetForTier('L0')
    config.limits.maxTurns = 40
    const fixture = task({ input: { content: [{ type: 'text', text: '长题面'.repeat(4096) }] } })
    const { done } = manual(
      config,
      [...Array.from({ length: 39 }, (_, i) => probe(i)), finish],
      {},
      fixture,
    )
    const c = await done
    assert.equal(c.grade?.passed, true)
    const wireBytes = c.turns.reduce((sum, t) => sum + t.context!.requestBytes, 0)
    const stored = JSON.stringify(c)
    assert.ok(Buffer.byteLength(stored) < wireBytes / 4)
    const loaded = JSON.parse(stored)
    assert.equal(resolveContext(loaded, c.turns[39].context!).history.length, 39)
    assert.equal(new Set(c.turns.map((t) => t.context!.materialRefs[0])).size, 1)
    assert.equal(new Set(c.turns.slice(0, 39).map((t) => t.context!.toolRefs[0])).size, 1)
  })
})
