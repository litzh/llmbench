import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { optionsSchema } from '../packages/engine/types.ts'
import {
  canMergeHarnessRuns,
  createAgentSession,
  createHarnessRun,
  getScenario,
  mergeCompatibleHarnessRuns,
  presetForTier,
  resolveContext,
  runHarnessCase,
  runHarnessScenario,
  sendAgentMessage,
  type AgentHost,
  type AgentInput,
  type AgentSession,
} from '../packages/engine/harness/index.ts'
import { createNodeSandbox } from '../packages/engine/harness/node-sandbox.ts'

const options = optionsSchema.parse({ model: 'model-a', api: 'openai-chat', stream: false })
const apiKey = 'mock-credential-for-agent'
const baseUrl = 'https://agent.example.org/v1'
const message = (text: string): AgentInput => ({ content: [{ type: 'text', text }] })
const reload = (session: AgentSession): AgentSession => JSON.parse(JSON.stringify(session))
const host = (send: typeof fetch) =>
  ({
    options,
    baseUrl,
    apiKey,
    send,
    signal: new AbortController().signal,
    sandbox: createNodeSandbox(),
  }) satisfies AgentHost
const reply = (content: string) =>
  Response.json({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content } }] })
function tools(...requests: [string, unknown][]) {
  return Response.json({
    choices: [
      {
        finish_reason: 'tool_calls',
        message: {
          role: 'assistant',
          tool_calls: requests.map(([name, args], i) => ({
            id: name + '-' + i,
            type: 'function',
            function: { name, arguments: JSON.stringify(args) },
          })),
        },
      },
    ],
  })
}

describe('Standalone Web Harness agent', () => {
  it('saves first and on each decision, shares the tool loop, and restores after a model change', async () => {
    const config = presetForTier('L4')
    config.limits.maxToolCalls = 2
    const session = await createAgentSession({
      config,
      options,
      baseUrl,
      systemPrompt: '请使用中文',
      initialFiles: {
        'assets/x': { content: 'hello', readonly: true },
      },
    })
    const snapshots: AgentSession[] = []
    const calls: string[] = []
    const run = await sendAgentMessage(session, message('计算并写入'), {
      ...host(async (_, init) => {
        calls.push(String(init?.body))
        return calls.length === 1
          ? tools(
              ['memo_set', { key: 'state', value: 42 }],
              [
                'run_js',
                {
                  code: 'fs.write("work/result",fs.read("assets/x") + memo.get("state")); return 42',
                },
              ],
            )
          : reply('答案为 42，已保存。')
      }),
      async onRunUpdate(updated) {
        await Promise.resolve()
        assert.equal(calls.length, snapshots.length)
        snapshots.push(updated)
      },
    })
    assert.equal(session.cases.length, 0)
    assert.equal(snapshots.length, 3)
    assert.equal(snapshots[0].cases[0].turns.length, 0)
    assert.deepEqual(snapshots[0].chat.messages[0].content, message('计算并写入').content)
    assert.equal(snapshots[1].cases[0].turns.length, 1)
    assert.equal(snapshots[1].cases[0].memory.state, 42)
    assert.equal(snapshots[1].cases[0].vfs['work/result'].content, 'hello42')
    assert.deepEqual(snapshots[2], run)
    assert.match(calls[0], /请使用中文/)
    assert.doesNotMatch(calls[0], /交卷|checkpoint|submit|facts_list|facts_get/)
    assert.equal(run.cases[0].grade, undefined)
    assert.equal(run.cases[0].submission, undefined)
    assert.equal(run.cases[0].answerSource, undefined)
    assert.equal(run.cases[0].finalText, '答案为 42，已保存。')
    assert.equal(run.cases[0].usage.chargedToolCalls, 2)
    assert.equal(run.state, 'completed')
    assert.ok(!JSON.stringify(run).includes(apiKey))
    assert.ok(!JSON.stringify(run).includes(baseUrl))
    let next = ''
    const second = await sendAgentMessage(
      reload(run),
      { ...message('描述上次的操作'), systemPrompt: '回答简短' },
      {
        ...host(async (_, init) => {
          next = String(init?.body)
          return Response.json({
            content: [{ type: 'text', text: '已保存结果' }],
            stop_reason: 'end_turn',
          })
        }),
        options: { ...options, model: 'model-b', api: 'anthropic' },
      },
    )
    assert.equal(second.cases[1].finalText, '已保存结果', second.cases[1].error)
    assert.match(next, /回答简短/)
    assert.doesNotMatch(next, /请使用中文/)
    assert.match(next, /计算并写入/)
    assert.match(next, /答案为 42，已保存。/)
    assert.deepEqual(
      second.chat.messages.map((m) => m.options.model),
      ['model-a', 'model-b'],
    )
    assert.deepEqual(
      second.chat.messages.map((m) => m.options.api),
      ['openai-chat', 'anthropic'],
    )
    assert.equal(second.cases[1].memory.state, 42)
    assert.equal(second.cases[1].vfs['work/result'].content, 'hello42')
    assert.equal(second.cases[1].turns[0].budgetBefore?.remainingCalls, 2)
    assert.equal(second.cases[1].usage.toolCalls, 0)
    assert.equal(second.cases[1].usage.memoryOps, 0)
    assert.equal(second.cases[1].usage.vfsOps, 0)
    const context = resolveContext(second.cases[1], second.cases[1].turns[0].context!)
    assert.equal(context.chat?.[0].response, '答案为 42，已保存。')
    assert.deepEqual(context.protocol, JSON.parse(next))
  })

  it('keeps the draft unchanged and makes no network call if the first save is rejected', async () => {
    const session = await createAgentSession()
    let sent = false
    await assert.rejects(
      sendAgentMessage(session, message('不能丢失'), {
        ...host(async () => {
          sent = true
          return reply('no')
        }),
        onRunUpdate() {
          throw new Error('写入失败')
        },
      }),
      /写入失败/,
    )
    assert.equal(sent, false)
    assert.deepEqual(session.chat.messages, [])
    const again = await sendAgentMessage(
      session,
      message('再试'),
      host(async () => reply('ok')),
    )
    assert.equal(again.cases[0].finalText, 'ok')
  })

  it('preserves committed state after cancellation and resumes an interrupted save without resending it', async () => {
    const controller = new AbortController()
    let count = 0
    const saves: AgentSession[] = []
    const canceled = await sendAgentMessage(await createAgentSession(), message('中途取消的消息'), {
      ...host(async () => {
        if (++count === 1) return tools(['memo_set', { key: 'kept', value: 'yes' }])
        controller.abort()
        return new Promise<Response>(() => {})
      }),
      signal: controller.signal,
      onRunUpdate(value) {
        saves.push(value)
      },
    })
    assert.equal(canceled.state, 'aborted')
    assert.equal(canceled.cases[0].termination, 'aborted')
    assert.equal(canceled.cases[0].memory.kept, 'yes')
    const midway = saves[1]
    assert.equal(midway.state, 'running')
    let body = ''
    const result = await sendAgentMessage(
      reload(midway),
      message('继续之前的工作'),
      host(async (_, init) => {
        body = String(init?.body)
        return reply('收到')
      }),
    )
    assert.match(body, /继续之前的工作/)
    assert.doesNotMatch(body, /中途取消的消息/)
    assert.equal(result.cases[0].state, 'aborted')
    assert.equal(result.cases[1].memory.kept, 'yes')
    assert.deepEqual(result.chat.retained, [result.cases[1].caseId])
  })

  it('retains failed requests for inspection without leaking connection credentials', async () => {
    const snapshots: AgentSession[] = []
    const failed = await sendAgentMessage(await createAgentSession(), message('网络故障'), {
      ...host(async () => {
        throw new Error(apiKey)
      }),
      onRunUpdate(record) {
        snapshots.push(record)
      },
    })
    assert.equal(failed.state, 'failed')
    assert.equal(failed.cases[0].termination, 'request_error')
    assert.deepEqual(snapshots.at(-1), failed)
    assert.deepEqual(failed.chat.retained, [])
    assert.ok(!JSON.stringify(failed).includes(apiKey))
  })

  it('refuses a reflected API key before persisting a user message or connecting', async () => {
    const draft = await createAgentSession()
    let saved = false,
      sent = false
    const connection = {
      ...host(async () => {
        sent = true
        return reply('no')
      }),
      onRunUpdate() {
        saved = true
      },
    }
    await assert.rejects(sendAgentMessage(draft, message('key ' + apiKey), connection), /API Key/)
    await assert.rejects(
      sendAgentMessage(draft, { ...message('x'), systemPrompt: apiKey }, connection),
      /API Key/,
    )
    assert.equal(sent, false)
    assert.equal(saved, false)
  })

  it('rejects overlapping requests on the same session, then releases the session after timeout', async () => {
    const config = presetForTier('L0')
    config.limits.timeoutSeconds = 10
    const draft = await createAgentSession({ config })
    let now = 0
    let resume!: () => void
    const waiting = new Promise<void>((resolve) => {
      resume = resolve
    })
    const processing = sendAgentMessage(draft, message('即将超时'), {
      ...host(async () => {
        await waiting
        now = 10001
        return reply('迟到回复')
      }),
      clock: { now: () => now },
    })
    await assert.rejects(
      sendAgentMessage(
        reload(draft),
        message('并发'),
        host(async () => reply('no')),
      ),
      /正在执行/,
    )
    resume()
    const timedOut = await processing
    assert.equal(timedOut.cases[0].state, 'timeout')
    assert.equal(timedOut.cases[0].finalText, undefined)
    assert.equal(timedOut.cases[0].submission, undefined)
    assert.match(timedOut.cases[0].error ?? '', /消息处理超时/)
    const next = await sendAgentMessage(
      timedOut,
      message('重新开始'),
      host(async () => reply('ok')),
    )
    assert.equal(next.cases[1].finalText, 'ok')
    assert.equal(next.cases[1].turns[0].budgetBefore?.remainingTurns, config.limits.maxTurns - 1)
  })

  it('keeps a disabled workspace and memory isolated until re-enabled', async () => {
    const config = presetForTier('L4')
    const initial = await createAgentSession({
      config,
      initialFiles: { note: { content: 'hidden file', readonly: false } },
    })
    let called = false
    const first = await sendAgentMessage(
      initial,
      message('保存'),
      host(async () => {
        if (called) return reply('完成')
        called = true
        return tools(['memo_set', { key: 'private', value: 88 }])
      }),
    )
    const off = await sendAgentMessage(
      first,
      { ...message('仅文本'), config: presetForTier('L0') },
      host(async () => reply('完成')),
    )
    const t = off.cases[1].turns[0]
    assert.equal(t.context?.memoryRef, undefined)
    assert.deepEqual(t.availableTools, [])
    assert.equal(off.cases[1].vfs.note.content, 'hidden file')
    const back = await sendAgentMessage(
      reload(off),
      { ...message('继续'), config },
      host(async () => reply('完成')),
    )
    assert.equal(back.cases[2].vfs.note.content, 'hidden file')
    assert.equal(back.cases[2].memory.private, 88)
    assert.ok(back.cases[2].turns[0].context?.memoryRef)
  })

  it('carries a compacted summary through reload and never revives cleared history', async () => {
    const config = presetForTier('L3')
    config.capabilities.contextControl = true
    const initial = await createAgentSession({ config })
    const one = await sendAgentMessage(
      initial,
      message('应当移除的旧问题'),
      host(async () => reply('不再可见的旧回答')),
    )
    let calls = 0
    const two = await sendAgentMessage(
      one,
      message('归纳重点'),
      host(async () => {
        if (++calls === 1) return tools(['context_compact', { summary: '摘要保留内容' }])
        return reply('归纳完成')
      }),
    )
    assert.equal(two.chat.summary, '摘要保留内容')
    assert.deepEqual(two.chat.retained, [two.cases[1].caseId])
    const bodies: string[] = []
    const three = await sendAgentMessage(
      reload(two),
      message('从头开始'),
      host(async (_, init) => {
        bodies.push(String(init?.body))
        if (bodies.length === 1) return tools(['context_reset', {}])
        return reply('已经清理')
      }),
    )
    assert.match(bodies[0], /摘要保留内容/)
    assert.match(bodies[0], /归纳完成/)
    assert.doesNotMatch(bodies[0], /旧问题|旧回答/)
    assert.doesNotMatch(bodies[1], /摘要保留内容|归纳完成/)
    assert.equal(three.chat.summary, undefined)
    assert.deepEqual(three.chat.retained, [three.cases[2].caseId])
  })

  it('delivers only incremental stream text and preserves the published final response', async () => {
    const chunks = ['正在', '处理。']
    const stream =
      chunks
        .map(
          (content) =>
            'data: ' +
            JSON.stringify({ choices: [{ index: 0, delta: { content }, finish_reason: null }] }) +
            '\n\n',
        )
        .join('') +
      'data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'
    const visible: string[] = []
    const session = await sendAgentMessage(await createAgentSession(), message('流式'), {
      ...host(
        async () => new Response(stream, { headers: { 'content-type': 'text/event-stream' } }),
      ),
      options: { ...options, stream: true },
      onDelta(text) {
        visible.push(text)
      },
    })
    assert.deepEqual(visible, chunks)
    assert.equal(session.cases[0].finalText, chunks.join(''))
    assert.equal(session.cases[0].turns[0].content, chunks.join(''))
  })

  it('keeps an interrupted stream in the trace but excludes it from later model input', async () => {
    const controller = new AbortController()
    const stream =
      ['第一段', '迟到片段']
        .map(
          (content) =>
            'data: ' +
            JSON.stringify({ choices: [{ index: 0, delta: { content }, finish_reason: null }] }) +
            '\n\n',
        )
        .join('') + 'data: [DONE]\n\n'
    const visible: string[] = []
    const result = await sendAgentMessage(await createAgentSession(), message('途中停止'), {
      ...host(
        async () => new Response(stream, { headers: { 'content-type': 'text/event-stream' } }),
      ),
      signal: controller.signal,
      options: { ...options, stream: true },
      onDelta(delta) {
        visible.push(delta)
        controller.abort()
      },
    })
    assert.equal(result.state, 'aborted')
    assert.deepEqual(visible, ['第一段'])
    assert.equal(result.cases[0].turns[0].content, '第一段')
    assert.equal(result.cases[0].finalText, undefined)
    assert.deepEqual(result.chat.retained, [])
  })

  it('persists a completed compaction even if the next request never starts', async () => {
    const config = presetForTier('L2')
    config.capabilities.contextControl = true
    const first = await sendAgentMessage(
      await createAgentSession({ config }),
      message('旧对话'),
      host(async () => reply('旧结论')),
    )
    const controller = new AbortController()
    const stop = await sendAgentMessage(first, message('整理摘要'), {
      ...host(async () => tools(['context_compact', { summary: '待办事项' }])),
      signal: controller.signal,
      onRunUpdate(session) {
        if (session.cases[1].turns.length) controller.abort()
      },
    })
    assert.equal(stop.state, 'aborted')
    assert.equal(stop.chat.summary, '待办事项')
    assert.deepEqual(stop.chat.retained, [])
    let latest = ''
    const recovered = await sendAgentMessage(
      reload(stop),
      message('接着工作'),
      host(async (_, init) => {
        latest = String(init?.body)
        return reply('好的')
      }),
    )
    assert.equal(recovered.state, 'completed')
    assert.match(latest, /待办事项/)
    assert.doesNotMatch(JSON.stringify(JSON.parse(latest).messages), /旧对话|旧结论|整理摘要/)
  })

  it('rejects chat merges and project execution, while project requests honor system prompts', async () => {
    const session = await createAgentSession()
    const scenario = getScenario('stateful-lock')!
    assert.equal(canMergeHarnessRuns([session, session]).ok, false)
    assert.throws(() => mergeCompatibleHarnessRuns([session, session]), /普通对话/)
    const projectHost = {
      ...host(async () => reply('no')),
      mode: 'live' as const,
      systemPrompt: '项目附加说明',
    }
    await assert.rejects(runHarnessScenario(session, scenario, projectHost), /普通对话/)
    const project = await runHarnessCase(scenario.cases[0], presetForTier('L3'), projectHost)
    assert.match(project.turns[0].context!.systemPrompt, /项目附加说明/)
  })

  it('persists project instructions across executions and prevents mixing different prompts', async () => {
    const scenario = getScenario('stateful-lock')!
    const initial = await createHarnessRun({
      scenario,
      config: presetForTier('L3'),
      mode: 'demo',
      model: 'demo',
      api: options.api,
      systemPrompt: ' 请先列出条件 ',
    })
    const demo = {
      mode: 'demo' as const,
      options,
      signal: new AbortController().signal,
      sandbox: createNodeSandbox(),
    }
    const result = await runHarnessScenario(initial, scenario, demo)
    assert.equal(result.systemPrompt, '请先列出条件')
    assert.match(result.cases[0].turns[0].context!.systemPrompt, /请先列出条件/)
    const other = await runHarnessScenario(initial, scenario, {
      ...demo,
      systemPrompt: '简明回答。' + apiKey,
      apiKey,
    })
    assert.equal(other.systemPrompt, '简明回答。[REDACTED]')
    assert.equal(canMergeHarnessRuns([result, other]).ok, false)
    assert.throws(() => mergeCompatibleHarnessRuns([result, other]), /系统提示词/)
    await assert.rejects(
      runHarnessScenario(result, scenario, { ...demo, systemPrompt: '另一份指令' }),
      /系统提示词/,
    )
    assert.equal(canMergeHarnessRuns([result, await createAgentSession()]).ok, false)
  })
})
