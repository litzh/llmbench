import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { z } from 'zod'
import {
  builtinScenarios,
  computeHarnessFingerprint,
  createHarnessRun,
  getScenario,
  inferPreset,
  presetForTier,
  runHarnessCase,
  runHarnessScenario,
  validateHarnessConfig,
  type HarnessRunHost,
  type HarnessTask,
  type TaskSession,
  type HarnessConfig,
} from '../packages/engine/harness/index.ts'
import { createNodeSandbox } from '../packages/engine/harness/node-sandbox.ts'
import { optionsSchema } from '../packages/engine/types.ts'

const options = optionsSchema.parse({ model: 'fixture', stream: false })
const baseUrl = 'http://127.0.0.1:9000/v1'
const sandbox = createNodeSandbox()
const lock = getScenario('stateful-lock')!.cases[0]
const answer = { n: 42 }
const submit = ['submit', { answer }] as const
const checkpoint = ['checkpoint', { answer }] as const
const file = ['fs_write', { path: 'note', content: 'first' }] as const

// Small, independent task fixtures exercise the public contract without loading a benchmark.
function question(extra: Partial<TaskSession> = {}): HarnessTask {
  return {
    id: 'sum',
    title: '数值作答',
    version: '1',
    createSession: () => ({
      input: { content: [{ type: 'text', text: '21 + 21? Return JSON {n:number}' }] },
      phase: { id: 'answer' },
      answerSchema: z.strictObject({ n: z.int() }),
      grade: ({ submission }) => {
        const passed = (submission as typeof answer).n === 42
        return { passed, score: passed ? 1 : 0, maxScore: 1, summary: 'sum', checks: [] }
      },
      ...extra,
    }),
  }
}

type Call = readonly [string, unknown, string?]
let serial = 0
function calls(...batch: Call[]) {
  return {
    choices: [
      {
        finish_reason: 'tool_calls',
        message: {
          content: '过程说明',
          tool_calls: batch.map(([name, args, id]) => ({
            type: 'function',
            id: id ?? `c${++serial}`,
            function: { name, arguments: JSON.stringify(args) },
          })),
        },
      },
    ],
  }
}
function text(value: unknown = answer) {
  return { choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }] }
}

function mock(replies: unknown[], extra: Partial<HarnessRunHost> = {}) {
  const requests: Record<string, any>[] = []
  const host: HarnessRunHost = {
    options,
    mode: 'live',
    signal: new AbortController().signal,
    baseUrl,
    sandbox,
    send: async (_, init) => {
      requests.push(JSON.parse(String(init?.body)))
      const reply = replies.shift()
      return Response.json(typeof reply === 'function' ? reply() : reply)
    },
    ...extra,
  }
  return { host, requests }
}
function run(
  replies: unknown[],
  config = presetForTier('L4'),
  task = question(),
  extra: Partial<HarnessRunHost> = {},
) {
  return runHarnessCase(task, config, mock(replies, extra).host)
}

describe('配置与通用任务输入', () => {
  it('独立组合与有效指纹，不计未启用模块的配额和题号', async () => {
    const config = presetForTier('L0')
    const before = await computeHarnessFingerprint(config)
    config.limits.memoryMaxKeys = 2
    assert.equal(await computeHarnessFingerprint(config), before)
    config.capabilities.javascript = true
    assert.equal(inferPreset(config), 'custom')
    assert.deepEqual(validateHarnessConfig(config), [])
    assert.notEqual(await computeHarnessFingerprint(config), before)
    const records = await Promise.all(
      builtinScenarios
        .slice(0, 2)
        .map((scenario) =>
          createHarnessRun({ scenario, config, mode: 'demo', model: 'demo', api: 'openai-chat' }),
        ),
    )
    assert.equal(records[0].harnessFingerprint, records[1].harnessFingerprint)
    assert.notEqual(records[0].scenarioHash, records[1].scenarioHash)
    config.submission.recoverOnTimeout = true
    config.context.budgetFeedback = 'onDemand'
    assert.equal(validateHarnessConfig(config).length, 2)
    assert.equal(records[0].config?.submission.recoverOnTimeout, false)
  })

  it('不把模型图片自动交给 JS，按授权独立读取附件', async () => {
    const task = question({
      input: {
        content: [
          { type: 'text', text: '观察图形' },
          {
            type: 'image',
            mimeType: 'image/png',
            data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
          },
          { type: 'json', value: { unit: 'px' } },
        ],
        assets: [
          { name: 'visible', content: 'model-only', model: true, javascript: false },
          { name: 'raw', content: 'js-only', model: false, javascript: true },
        ],
      },
    })
    const config = presetForTier('L0')
    config.capabilities.javascript = true
    const { host, requests } = mock([
      calls(['run_js', { code: 'return [typeof memo, typeof FACTS, typeof FILES, ASSETS]' }]),
      text(),
    ])
    await assert.rejects(runHarnessCase(task, config, { ...host, supportsImages: false }), /图片/)
    assert.equal(requests.length, 0)
    const c = await runHarnessCase(task, config, host)
    assert.equal(c.grade?.passed, true)
    assert.deepEqual(c.turns[0].availableTools, ['run_js'])
    assert.match(JSON.stringify(requests[0]), /data:image\/png;base64/)
    assert.match(JSON.stringify(requests[0]), /model-only/)
    assert.doesNotMatch(JSON.stringify(requests[0]), /js-only|remainingMs|harness_status/)
    const output = JSON.parse(requests[1].messages.at(-1).content)
    assert.deepEqual(output.result.value, [
      'undefined',
      'undefined',
      'undefined',
      { raw: 'js-only' },
    ])
  })

  it('缺必需能力、工作区超额或工具名冲突时不调用模型', async () => {
    const { host, requests } = mock([])
    const required = builtinScenarios.find((s) => s.cases[0].id === 'ledger-fix')!
    assert.equal(validateHarnessConfig(presetForTier('L0'), required).length, 2)
    const config = presetForTier('L4')
    config.limits.vfsMaxFiles = 1
    await assert.rejects(runHarnessCase(required.cases[0], config, host), /工作区/)
    const collision = question({
      tools: [
        {
          name: 'memo_set',
          description: 'collision',
          parameters: z.strictObject({}),
          execute: () => ({ output: 1 }),
        },
      ],
    })
    await assert.rejects(runHarnessCase(collision, presetForTier('L0'), host), /工具名冲突/)
    assert.equal(requests.length, 0)
  })
})

describe('阶段、按序执行和交卷', () => {
  it('L0 可以交互，领卷后拒绝同批探索，次轮保留试卷与每一项调用结果', async () => {
    const { host, requests } = mock([
      calls(['get_exam', {}], ['act', { input: 'A' }]),
      text({ predictions: ['RBB', 'GRGY', 'RYRYR', 'GYGR'], states: 4 }),
    ])
    const c = await runHarnessCase(lock, presetForTier('L0'), host)
    assert.equal(c.grade?.passed, true)
    assert.equal(c.answerSource, 'text')
    assert.equal(c.turns[0].toolCalls[1].errorCode, 'not_available')
    assert.deepEqual(c.turns[1].availableTools, [])
    assert.match(JSON.stringify(requests[1].messages[1]), /sequences/)
    assert.deepEqual(
      requests[1].messages.slice(-2).map((m: any) => m.tool_call_id),
      c.turns[0].toolCalls.map((t) => t.id),
    )
    assert.equal(c.usage.rejectedCalls, 1)
    assert.deepEqual(c.facts, [])
  })

  it('最后一轮自动发卷，无控制和无交互额度时仍可用 submit', async () => {
    const config = presetForTier('L0')
    config.limits.maxTurns = 1
    config.limits.maxToolCalls = 0
    config.submission.mode = 'tool'
    const { host, requests } = mock([
      calls(['submit', { answer: { predictions: ['', '', '', ''] } }]),
    ])
    const c = await runHarnessCase(lock, config, host)
    assert.equal(c.termination, 'submitted')
    assert.deepEqual(c.turns[0].availableTools, ['submit'])
    assert.match(JSON.stringify(requests[0]), /sequences/)
    assert.equal(c.usage.turns, 1)
  })

  it('最后一次探索后自动进入试卷阶段，剩余调用不能消耗题目探测额度', async () => {
    const config = presetForTier('L2')
    config.limits.toolLimits = { act: 1 }
    const c = await run(
      [
        calls(['act', { input: 'B' }], ['act', { input: 'A' }]),
        text({ predictions: ['', '', '', ''] }),
      ],
      config,
      lock,
    )
    assert.equal(c.turns[1].phase, 'exam')
    assert.equal(c.turns[0].toolCalls[1].ok, false)
    assert.equal(c.facts.length, 1)
    assert.equal(c.facts[0].callId, c.turns[0].toolCalls[0].id)
  })

  it('无合法作答路径时不发出空请求，阶段可以关闭全部工具', async () => {
    const config = presetForTier('L4')
    config.limits.maxTurns = 1
    const { host, requests } = mock([text()])
    const c = await runHarnessCase(
      question({ phase: { id: 'probe', submission: 'none' } }),
      config,
      host,
    )
    assert.equal(c.termination, 'stage_incomplete')
    assert.equal(requests.length, 0)
    const closed = question({
      phase: { id: 'closed', submission: 'text', capabilities: [], tools: [] },
    })
    const done = await runHarnessCase(closed, config, host)
    assert.deepEqual(done.turns[0].availableTools, [])
    assert.equal(done.grade?.passed, true)
    config.submission.mode = 'tool'
    await assert.rejects(runHarnessCase(closed, config, host), /交卷协议冲突/)
  })

  it('严格按 schema 校验，首次有效交卷后不再写入或二次交卷', async () => {
    const c = await run([
      calls(['submit', { answer: { n: '42' } }], file),
      calls(
        submit,
        ['fs_write', { path: 'note', content: 'late' }],
        ['submit', { answer: { n: 0 } }],
      ),
    ])
    assert.equal(c.grade?.passed, true)
    assert.equal(c.vfs.note.content, 'first')
    assert.equal(c.turns[0].toolCalls[0].errorCode, 'invalid_answer')
    assert.deepEqual(
      c.turns[1].toolCalls.map((t) => !!t.skipped),
      [false, true, true],
    )
    assert.equal(c.usage.toolCalls, 3)
    assert.equal(c.usage.skippedCalls, 2)
    assert.equal(c.usage.proposedCalls, 5)
  })

  it('跨轮重复 ID 整批拒绝，不能先执行合法前缀', async () => {
    const c = await run([calls(['memo_list', {}, 'old']), calls(file, ['memo_list', {}, 'old'])])
    assert.equal(c.termination, 'protocol_error')
    assert.deepEqual(c.vfs, {})
  })

  it('脚本与真实模型共用整批上限和校验，不模拟 Token', async () => {
    const config = presetForTier('L4')
    config.limits.maxToolCallsPerTurn = 1
    const task = question()
    task.demoScript = () => [
      {
        reasoning: 'test',
        calls: [
          { name: 'fs_write', arguments: file[1] },
          { name: 'submit', arguments: { answer } },
        ],
      },
    ]
    const c = await run([], config, task, { mode: 'demo' })
    assert.equal(c.termination, 'protocol_error')
    assert.equal(c.usage.input, null)
    assert.deepEqual(c.vfs, {})
  })

  it('参数错误也扣总额，不扣 JS 次数，耗尽总额后仍预留合法交卷', async () => {
    const config = presetForTier('L3')
    config.limits.maxToolCalls = 1
    const c = await run(
      [calls(['run_js', { code: 'return 1', path: 'file' }], ['memo_list', {}]), calls(submit)],
      config,
    )
    assert.equal(c.usage.jsCalls, 0)
    assert.deepEqual(c.turns[1].availableTools, ['submit'])
    assert.equal(c.grade?.passed, true)
  })
})

describe('时限、候选快照与用量', () => {
  function timed() {
    let elapsed = 0
    const config = presetForTier('L4')
    config.limits.timeoutSeconds = 10
    return {
      clock: { now: () => elapsed },
      at: (time: number) => {
        elapsed = time
      },
      config,
    }
  }

  it('9.3 秒启动的脚本仅剩 700ms，迟到结果不得提交或执行后续动作', async () => {
    const { clock, at, config } = timed()
    let timeout = 0
    const c = await run(
      [
        () => {
          at(9300)
          return calls(['run_js', { code: 'return 1' }], submit)
        },
      ],
      config,
      question(),
      {
        clock,
        sandbox: async (req) => {
          timeout = req.timeoutMs
          at(10400)
          return {
            ok: true,
            logs: [],
            durationMs: 1100,
            nextMemory: { late: 1 },
            memoryDeltas: [{ op: 'set', key: 'late', after: 1, source: 'js' }],
            nextFiles: { 'bad.js': { content: 'late', readonly: false } },
          }
        },
      },
    )
    assert.equal(timeout, 700)
    assert.equal(c.termination, 'timeout')
    assert.deepEqual(c.memory, {})
    assert.deepEqual(c.vfs, {})
    assert.equal(c.usage.jsCalls, 1)
    assert.equal(c.turns[0].toolCalls[1].skipped, true)
    assert.equal(c.grade, undefined)
  })

  it('只恢复同一试卷最近的有效候选，评分读取对应文件，运行轨迹保留后续改动', async () => {
    const { clock, at, config } = timed()
    const task = question({
      grade: ({ vfs }) => ({
        passed: vfs.note.content === 'first',
        score: 1,
        maxScore: 1,
        checks: [],
        summary: 'snapshot',
      }),
    })
    const c = await run(
      [
        calls(
          file,
          checkpoint,
          ['checkpoint', { answer: { n: 'invalid' } }],
          ['fs_write', { path: 'note', content: 'second' }],
        ),
        () => {
          at(10000)
          return text({ n: 0 })
        },
      ],
      config,
      task,
      { clock },
    )
    assert.equal(c.state, 'timeout')
    assert.equal(c.answerSource, 'checkpoint')
    assert.deepEqual(c.submission, answer)
    assert.equal(c.grade?.passed, true)
    assert.deepEqual(
      c.checkpoints?.map((item) => item.valid),
      [true, false],
    )
    assert.equal(c.vfs.note.content, 'second')
    assert.equal(c.recoveredEnvironment?.vfs.note.content, 'first')
  })

  it('换卷后旧候选失效', async () => {
    const { clock, at, config } = timed()
    const phase = { id: 'exam', paperId: 'first' }
    const task = question({
      phase,
      tools: [
        {
          name: 'next',
          description: '换卷',
          parameters: z.strictObject({}),
          execute() {
            phase.paperId = 'next'
            return { output: 'ok' }
          },
        },
      ],
    })
    const c = await run(
      [
        calls(checkpoint, ['next', {}]),
        () => {
          at(11000)
          return text()
        },
      ],
      config,
      task,
      { clock },
    )
    assert.equal(c.state, 'timeout')
    assert.equal(c.submission, undefined)
    assert.equal(c.checkpoints?.[0].paperId, 'first')
  })

  it('截断、协议错误、无效文本、单次请求超时、取消和轮数用尽均不回退', async () => {
    const truncated = calls(file, submit)
    truncated.choices[0].finish_reason = 'length'
    const controller = new AbortController()
    const { clock, at, config } = timed()
    const scenarios: [unknown, string, Partial<HarnessRunHost>?, HarnessConfig?][] = [
      [truncated, 'truncated'],
      [{}, 'protocol_error'],
      [text({}), 'invalid_answer'],
      [
        () => {
          at(1200)
          return text()
        },
        'request_timeout',
        { clock, options: { ...options, timeout: 1 } },
      ],
      [
        () => {
          controller.abort()
          return text()
        },
        'aborted',
        { signal: controller.signal },
      ],
      [
        calls(['submit', { answer: { n: false } }]),
        'turn_limit',
        {},
        { ...config, limits: { ...config.limits, maxTurns: 2 } },
      ],
      [
        text(),
        'missing_submission',
        {},
        { ...config, submission: { mode: 'tool', recoverOnTimeout: true } },
      ],
    ]
    for (const [second, termination, host, overrides] of scenarios) {
      const c = await run([calls(checkpoint), second], overrides ?? config, question(), host)
      assert.equal(c.termination, termination)
      assert.equal(c.answerSource, undefined)
      assert.deepEqual(c.vfs, {})
      assert.equal(c.checkpoints?.length, 1)
    }
  })

  it('脚本文件与间接调用共享额度，独立判分不消耗模型额度', async () => {
    const config = presetForTier('L4')
    config.limits.sandboxMaxCalls = 1
    const task = question({
      tools: [
        {
          name: 'suite',
          description: 'test',
          parameters: z.strictObject({}),
          usesJs: true,
          async execute(_, ctx) {
            const res = await ctx.runJs!('return 42')
            return { output: res.value }
          },
        },
      ],
      grade: async ({ runJs }) => {
        const result = await runJs('return 42')
        return { passed: result.value === 42, score: 1, maxScore: 1, summary: 'suite', checks: [] }
      },
    })
    for (const first of ['suite', 'run_js']) {
      const script = ['run_js', { path: 'test.js' }] as const
      const suite = ['suite', {}] as const
      const c = await run(
        [
          calls(
            ['fs_write', { path: 'test.js', content: 'return 42' }],
            first === 'suite' ? suite : script,
            first === 'suite' ? script : suite,
          ),
          calls(submit),
        ],
        config,
        task,
      )
      assert.deepEqual(
        c.turns[0].toolCalls.map((t) => t.ok),
        [true, true, false],
      )
      assert.equal(c.usage.jsCalls, 1)
      assert.equal(c.turns[1].availableTools?.includes('suite'), false)
      assert.equal(c.turns[1].availableTools?.includes('run_js'), false)
      assert.equal(c.grade?.passed, true)
    }
  })

  it('独立 Facts 支持分页与按 ID 读取，阶段收紧后移除对应 JS 接口', async () => {
    const config = presetForTier('L3')
    config.capabilities.memory = false
    const phase: TaskSession['phase'] = { id: 'first' }
    const task = question({
      phase,
      tools: [
        {
          name: 'sample',
          description: 'probe',
          parameters: z.strictObject({ n: z.int() }),
          execute(args) {
            return { output: args.n, recordFact: true }
          },
        },
        {
          name: 'close',
          description: 'close',
          parameters: z.strictObject({}),
          execute() {
            phase.capabilities = ['javascript']
            return { output: true }
          },
        },
      ],
    })
    const c = await run(
      [
        calls(['sample', { n: 1 }], ['sample', { n: 2 }], ['sample', { n: 2, unexpected: true }]),
        calls(
          ['facts_list', { limit: 1, tool: 'sample' }],
          ['facts_get', { ids: [2, 1] }],
          ['run_js', { code: 'return [typeof memo,FACTS.length]' }],
        ),
        calls(['close', {}], ['facts_list', {}], ['run_js', { code: 'return typeof FACTS' }]),
        text(),
      ],
      config,
      task,
    )
    const normal = c.turns[1].toolCalls.map((t) => (t.output as any).result)
    assert.equal(c.facts.length, 2)
    assert.equal(normal[0].nextId, 2)
    assert.deepEqual(
      normal[1].facts.map((f: any) => f.id),
      [2, 1],
    )
    assert.deepEqual(normal[2].value, ['undefined', 2])
    assert.equal(c.turns[2].toolCalls[1].ok, false)
    assert.equal((c.turns[2].toolCalls[2].output as any).result.value, 'undefined')
    assert.equal(c.grade?.passed, true)
  })

  it('按 UTF-8 限制结果大小，原始数据保留，前缀检索和脚本写入共用存储', async () => {
    const config = presetForTier('L4')
    config.limits.maxToolOutputBytes = 256
    const value = '中文🌟'.repeat(500)
    const c = await run(
      [
        calls(
          ['memo_set', { key: 'text/1', value }],
          ['memo_get', { key: 'text/1' }],
          ['run_js', { code: "memo.set('num/2',42);fs.write('out','valid');return 42" }],
          ['memo_list', { prefix: 'num/' }],
        ),
        text(),
      ],
      config,
    )
    assert.equal(c.memory['text/1'], value)
    assert.equal(c.vfs.out.content, 'valid')
    const outputs = c.turns[0].toolCalls.map((t) => t.output as any)
    assert.equal(outputs[1].result.truncated, true)
    assert.equal(outputs[3].result.entries[0].key, 'num/2')
    for (const output of outputs) assert.ok(Buffer.byteLength(JSON.stringify(output)) <= 256)
  })

  it('保存失败向宿主传播，判分异常单独记录并保留已接受的提交', async () => {
    const scenario = { ...builtinScenarios[0], cases: [question(), { ...question(), id: 'next' }] }
    const initial = await createHarnessRun({
      scenario,
      mode: 'live',
      model: options.model,
      api: options.api,
      options,
      baseUrl,
      config: presetForTier('L1'),
    })
    const { host, requests } = mock([calls(checkpoint), text()])
    await assert.rejects(
      runHarnessScenario(initial, scenario, {
        ...host,
        onRunUpdate: (r) => {
          if (r.cases[0].turns.length) throw new Error('storage')
        },
      }),
      /storage/,
    )
    assert.equal(requests.length, 1)
    const { clock, at, config } = timed()
    const c = await run(
      [calls(submit)],
      config,
      question({
        grade() {
          at(11000)
          throw new Error('broken grader')
        },
      }),
      { clock },
    )
    assert.equal(c.termination, 'submitted')
    assert.deepEqual(c.submission, answer)
    assert.equal(c.gradingError, 'broken grader')
    assert.equal(c.grade, undefined)
  })
})

describe('跨任务接入与预检', () => {
  it('同一预设可以完成纯文本和结构化交卷，题目之间不共享状态', async () => {
    const first = question()
    const next = question({
      answerSchema: z.string().min(1),
      parseText: (raw) => raw.trim().toLowerCase(),
      grade: ({ submission, memory, vfs, facts }) => ({
        passed:
          submission === 'ok' &&
          !Object.keys(memory).length &&
          !Object.keys(vfs).length &&
          !facts.length,
        score: 1,
        maxScore: 1,
        summary: 'text',
        checks: [],
      }),
    })
    next.id = 'plain'
    const scenario = { ...builtinScenarios[0], cases: [first, next] }
    const record = await createHarnessRun({
      scenario,
      mode: 'live',
      model: options.model,
      api: options.api,
      baseUrl,
      options,
      config: presetForTier('L4'),
    })
    const { host, requests } = mock([
      calls(file, ['memo_set', { key: 'secret-data', value: 'first' }], submit),
      { choices: [{ finish_reason: 'stop', message: { content: ' OK ' } }] },
    ])
    const done = await runHarnessScenario(record, scenario, host)
    assert.equal(done.passedCases, 2)
    assert.deepEqual(
      done.cases.map((c) => c.answerSource),
      ['submit', 'text'],
    )
    assert.doesNotMatch(JSON.stringify(requests[1]), /secret-data/)
  })

  it('末题预检失败也不能先发送首题，连接和模型参数与记录绑定', async () => {
    const bad = question({
      tools: [
        {
          name: 'submit',
          description: 'duplicate',
          parameters: z.strictObject({}),
          execute: () => ({ output: 1 }),
        },
      ],
    })
    bad.id = 'bad'
    const scenario = { ...builtinScenarios[0], cases: [question(), bad] }
    const record = await createHarnessRun({
      scenario,
      mode: 'live',
      model: options.model,
      api: options.api,
      baseUrl,
      options,
      config: presetForTier('L4'),
    })
    const { host, requests } = mock([text()])
    await assert.rejects(runHarnessScenario(record, scenario, host), /工具名冲突/)
    await assert.rejects(
      runHarnessScenario(record, scenario, { ...host, baseUrl: baseUrl + '-other' }),
      /模型或连接配置/,
    )
    await assert.rejects(
      runHarnessScenario(record, scenario, { ...host, options: { ...options, temperature: 1 } }),
      /模型或连接配置/,
    )
    assert.equal(requests.length, 0)
  })

  it('提交缺少必要的文件时可补交，缺少 answer 字段也保留无效暂存记录', async () => {
    const task = question({
      validateSubmission: (_, { vfs }) => (vfs.note ? undefined : '缺少文件'),
    })
    const c = await run(
      [calls(['checkpoint', {}], submit, file, submit)],
      presetForTier('L4'),
      task,
    )
    assert.equal(c.checkpoints?.[0].valid, false)
    assert.equal(c.turns[0].toolCalls[1].error, '缺少文件')
    assert.equal(c.grade?.passed, true)
  })
})
