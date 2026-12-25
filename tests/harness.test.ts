import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  applyLibraryMerge,
  builtinScenarios,
  canMergeHarnessRuns,
  createHarnessRun,
  exportBackupZip,
  getScenario,
  manifestForTier,
  MemoryStore,
  mergeCompatibleHarnessRuns,
  parseBackupBytes,
  planLibraryMerge,
  runHarnessScenario,
  VirtualFS,
  wrapHarnessRecord,
  wrapLocalRecord,
  type HarnessRunRecord,
} from '../packages/engine/harness/index.ts'
import { createNodeSandbox } from '../packages/engine/harness/node-sandbox.ts'
import {
  buildHarnessRequest,
  requestHarnessTurn,
  type HarnessTurn,
  type ToolDefinition,
} from '../packages/engine/chat.ts'
import { optionsSchema } from '../packages/engine/types.ts'

describe('Web Harness L2 MemoryStore', () => {
  it('supports KV set/get/delete, deltas, and enforces key and byte limits', () => {
    const store = new MemoryStore({ maxKeys: 2, maxBytes: 120 })
    const d1 = store.set('hyp/a', { states: 4 })
    assert.equal(d1.op, 'set')
    assert.equal(d1.source, 'tool')
    assert.deepEqual(store.get('hyp/a'), { found: true, value: { states: 4 } })

    store.set('hyp/b', [1, 2, 3])
    assert.throws(() => store.set('hyp/c', 1), /数量已达上限/)
    assert.throws(() => store.set('hyp/a', 'x'.repeat(200)), /体积超出上限/)
    assert.throws(() => store.set('bad key!', 1), /键名无效/)

    const dDel = store.delete('hyp/b')
    assert.equal(dDel?.op, 'delete')
    assert.deepEqual(store.keys(), ['hyp/a'])
  })
})

describe('Web Harness L4 VirtualFS', () => {
  it('isolates readonly files, prevents path traversal, and tracks patches', () => {
    const vfs = new VirtualFS(
      { maxFiles: 4, maxBytes: 1024 },
      {
        'SPEC.md': { content: 'line1\nline2\nline3', readonly: true },
        'src/app.js': { content: 'const x = 1;\nreturn x;\n', readonly: false },
      },
    )
    assert.throws(() => vfs.write('SPEC.md', 'hack'), /只读文件/)
    assert.throws(() => vfs.delete('SPEC.md'), /只读文件/)
    assert.throws(() => vfs.read('../etc/passwd'), /非法路径/)
    assert.throws(() => vfs.read('/abs/path'), /非法路径/)

    const slice = vfs.read('SPEC.md', 2, 3)
    assert.equal(slice.content, 'line2\nline3')

    const delta = vfs.patch('src/app.js', 'const x = 1;', 'const x = 42;')
    assert.equal(delta.op, 'patch')
    assert.match(vfs.read('src/app.js').content, /const x = 42;/)

    vfs.write('out.txt', 'done')
    assert.equal(vfs.list().length, 3)
    vfs.delete('out.txt')
    assert.equal(vfs.list().length, 2)
  })
})

describe('Web Harness L3 Stateless QuickJS Sandbox + L2 KV Bridge', () => {
  const sandbox = createNodeSandbox()

  it('keeps VM stateless across invocations while persisting state via L2 memo bridge', async () => {
    const controller = new AbortController()
    const r1 = await sandbox(
      {
        code: `globalThis.leaked = 999;
memo.set('sum', FACTS.reduce((a, f) => a + f.output.v, 0));
console.log('stored', memo.get('sum'));
return { sum: memo.get('sum'), fileText: FILES['a.txt'] };`,
        facts: [
          { id: 1, turn: 1, tool: 'probe', input: { x: 1 }, output: { v: 10 }, atMs: 1 },
          { id: 2, turn: 1, tool: 'probe', input: { x: 2 }, output: { v: 25 }, atMs: 2 },
        ],
        memory: {},
        memoryLimits: { maxKeys: 16, maxBytes: 4096 },
        allowMemoryWrite: true,
        files: { 'a.txt': { content: 'hello-vfs', readonly: true } },
        timeoutMs: 800,
        memoryBytes: 8 * 1024 * 1024,
        maxOutputBytes: 4096,
      },
      controller.signal,
    )
    assert.equal(r1.ok, true)
    assert.deepEqual(r1.value, { sum: 35, fileText: 'hello-vfs' })
    assert.deepEqual(r1.logs, ['stored 35'])
    assert.equal(r1.memoryDeltas.length, 1)
    assert.equal(r1.memoryDeltas[0].source, 'js')
    assert.equal(r1.nextMemory.sum, 35)

    // Second invocation starts a brand-new stateless VM, yet reads L2 memo written by first call
    const r2 = await sandbox(
      {
        code: `return { leaked: typeof globalThis.leaked, sumFromMemo: memo.get('sum') };`,
        facts: [],
        memory: r1.nextMemory,
        memoryLimits: { maxKeys: 16, maxBytes: 4096 },
        allowMemoryWrite: true,
        timeoutMs: 800,
        memoryBytes: 8 * 1024 * 1024,
        maxOutputBytes: 4096,
      },
      controller.signal,
    )
    assert.equal(r2.ok, true)
    assert.deepEqual(r2.value, { leaked: 'undefined', sumFromMemo: 35 })
  })

  it('aborts infinite loops and rolls back memo writes on runtime error', async () => {
    const controller = new AbortController()
    const timeoutRes = await sandbox(
      {
        code: 'while (true) {}',
        facts: [],
        memory: {},
        memoryLimits: { maxKeys: 8, maxBytes: 2048 },
        allowMemoryWrite: true,
        timeoutMs: 120,
        memoryBytes: 8 * 1024 * 1024,
        maxOutputBytes: 2048,
      },
      controller.signal,
    )
    assert.equal(timeoutRes.ok, false)
    assert.match(timeoutRes.error || '', /超时|interrupted/i)

    const errRes = await sandbox(
      {
        code: `memo.set('partial', 1); throw new Error('boom');`,
        facts: [],
        memory: { keep: true },
        memoryLimits: { maxKeys: 8, maxBytes: 2048 },
        allowMemoryWrite: true,
        timeoutMs: 500,
        memoryBytes: 8 * 1024 * 1024,
        maxOutputBytes: 2048,
      },
      controller.signal,
    )
    assert.equal(errRes.ok, false)
    assert.equal(errRes.memoryDeltas.length, 0)
    assert.deepEqual(errRes.nextMemory, { keep: true })
  })
})

describe('Multi-tool-call chat protocol across all 4 APIs', () => {
  const tools: ToolDefinition[] = [
    { name: 'a', description: 'tool a', parameters: { type: 'object', properties: {} } },
    { name: 'b', description: 'tool b', parameters: { type: 'object', properties: {} } },
  ]
  const sampleTurns: HarnessTurn[] = [
    {
      reasoning: 'plan',
      content: 'batching',
      calls: [
        { call: { id: 'c1', name: 'a', arguments: '{"x":1}' }, result: { ok: true } },
        { call: { id: 'c2', name: 'b', arguments: '{"y":2}' }, result: { ok: true } },
      ],
    },
  ]

  it('builds valid multi-call payloads for all 4 protocols', () => {
    for (const api of ['openai-chat', 'openai-responses', 'gemini', 'anthropic'] as const) {
      const opts = optionsSchema.parse({ api, model: 'test-model', stream: false })
      const req = buildHarnessRequest(opts, 'sys prompt', 'user prompt', undefined, sampleTurns, tools, true)
      assert.equal(req.api, api)
      if (api === 'openai-chat') {
        assert.equal(req.body.messages[0].role, 'system')
        assert.equal(req.body.messages[2].tool_calls.length, 2)
        assert.equal(req.body.messages[3].role, 'tool')
        assert.equal(req.body.messages[4].role, 'tool')
      } else if (api === 'openai-responses') {
        assert.equal(req.body.instructions, 'sys prompt')
        const outputs = req.body.input.filter((x: any) => x.type === 'function_call_output')
        assert.equal(outputs.length, 2)
      } else if (api === 'gemini') {
        assert.equal(req.body.systemInstruction.parts[0].text, 'sys prompt')
        assert.equal(req.body.contents[2].parts.length, 2)
      } else {
        assert.equal(req.body.system, 'sys prompt')
        assert.equal(req.body.messages[2].content.length, 2)
      }
    }
  })

  it('parses concurrent SSE tool calls and enforces maxCalls cap', async () => {
    const opts = optionsSchema.parse({ api: 'openai-chat', model: 'm', stream: true })
    const prep = buildHarnessRequest(opts, 'sys', 'hi', undefined, [], tools, true)
    const sseBody = [
      'data: {"choices":[{"index":0,"delta":{"reasoning_content":"think","tool_calls":[{"index":0,"id":"t1","type":"function","function":{"name":"a","arguments":"{\\"k\\":"}}]}}]}',
      'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"1}"}},{"index":1,"id":"t2","type":"function","function":{"name":"b","arguments":"{}"}}]}}]}',
      'data: {"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":10,"completion_tokens":5}}',
      'data: [DONE]',
      '',
    ].join('\n')

    const mockFetch: typeof fetch = async () =>
      new Response(sseBody, { headers: { 'content-type': 'text/event-stream' } })

    const attempt = { input: null, output: null }
    const okReply = await requestHarnessTurn(
      'http://127.0.0.1:9999/v1/chat/completions',
      '',
      prep,
      ['a', 'b'],
      2,
      new AbortController().signal,
      attempt,
      () => {},
      mockFetch,
    )
    assert.equal(okReply.status, 'tool_calls')
    assert.equal(okReply.calls.length, 2)
    assert.equal(okReply.reasoning, 'think')
    assert.equal(attempt.input, 10)

    const rejected = await requestHarnessTurn(
      'http://127.0.0.1:9999/v1/chat/completions',
      '',
      prep,
      ['a', 'b'],
      1,
      new AbortController().signal,
      { input: null, output: null },
      () => {},
      mockFetch,
    )
    assert.equal(rejected.status, 'tool_call')
  })
})

describe('Built-in Web Harness Scenarios (L0-L4) & Live Runner', () => {
  const sandbox = createNodeSandbox()

  it('passes all 5 built-in scenarios at their recommended tiers with real QuickJS sandbox', async () => {
    for (const scenario of builtinScenarios) {
      const manifest = manifestForTier(scenario.recommendedTier)
      const initial = await createHarnessRun({
        scenario,
        manifest,
        budgets: { maxToolCallsPerTurn: 4, maxTurns: 20, timeoutSeconds: 60 },
        mode: 'demo',
        model: 'demo',
        api: 'openai-chat',
      })
      const finished = await runHarnessScenario(initial, scenario, {
        mode: 'demo',
        options: optionsSchema.parse({ model: 'demo' }),
        sandbox,
        signal: new AbortController().signal,
      })
      assert.equal(finished.state, 'completed', `${scenario.id} should complete`)
      assert.equal(finished.score, 100, `${scenario.id} should score 100`)
      assert.equal(finished.passedCases, finished.cases.length, `${scenario.id} should pass all cases`)
    }
  })

  it('runs a live multi-turn concurrent tool session against mocked OpenAI Chat API', async () => {
    const scenario = getScenario('science-lab')!
    const manifest = manifestForTier('L3')
    const initial = await createHarnessRun({
      scenario,
      manifest,
      budgets: { maxToolCallsPerTurn: 3, maxTurns: 10, timeoutSeconds: 30 },
      mode: 'live',
      model: 'mock-gpt',
      api: 'openai-chat',
      baseUrl: 'http://127.0.0.1:9000/v1',
    })

    let step = 0
    const mockFetch: typeof fetch = async () => {
      step++
      if (step === 1) {
        return Response.json({
          choices: [
            {
              finish_reason: 'tool_calls',
              message: {
                reasoning_content: 'Batch two lab runs',
                content: '',
                tool_calls: [
                  {
                    id: 'call_1',
                    type: 'function',
                    function: { name: 'lab_run', arguments: '{"temp":0,"catalyst":0,"ratio":6}' },
                  },
                  {
                    id: 'call_2',
                    type: 'function',
                    function: { name: 'lab_run', arguments: '{"temp":10,"catalyst":0,"ratio":6}' },
                  },
                ],
              },
            },
          ],
          usage: { prompt_tokens: 100, completion_tokens: 40 },
        })
      }
      if (step === 2) {
        return Response.json({
          choices: [
            {
              finish_reason: 'tool_calls',
              message: {
                content: '',
                tool_calls: [
                  {
                    id: 'call_3',
                    type: 'function',
                    function: {
                      name: 'run_js',
                      arguments: JSON.stringify({
                        code: `memo.set('seen_facts', FACTS.length); return FACTS.length;`,
                      }),
                    },
                  },
                  {
                    id: 'exam',
                    type: 'function',
                    function: { name: 'get_exam', arguments: '{}' },
                  },
                ],
              },
            },
          ],
          usage: { prompt_tokens: 140, completion_tokens: 30 },
        })
      }
      return Response.json({
        choices: [
          {
            finish_reason: 'tool_calls',
            message: {
              content: '',
              tool_calls: [
                {
                  id: 'call_4',
                  type: 'function',
                  function: {
                    name: 'submit',
                    arguments: JSON.stringify({
                      answer: { predictions: [106, 96, 95], formula: 'exact' },
                    }),
                  },
                },
              ],
            },
          },
        ],
        usage: { prompt_tokens: 180, completion_tokens: 25 },
      })
    }

    const finished = await runHarnessScenario(initial, scenario, {
      mode: 'live',
      options: optionsSchema.parse({ api: 'openai-chat', model: 'mock-gpt', stream: false }),
      baseUrl: 'http://127.0.0.1:9000/v1',
      apiKey: '',
      sandbox,
      signal: new AbortController().signal,
      send: mockFetch,
    })

    assert.equal(finished.state, 'completed')
    assert.equal(finished.score, 100)
    assert.equal(finished.cases[0].turns[0].toolCalls.length, 2)
    assert.equal(finished.cases[0].turns[1].toolCalls[1].ok, true)
    assert.equal(finished.cases[0].turns[2].phase, 'predict')
    assert.equal(finished.cases[0].memory.seen_facts, 2)
    assert.equal(finished.cases[0].usage.input, 420)
  })
})

describe('Backup ZIP Export, Sanitization & Two-Level Merge', () => {
  const sandbox = createNodeSandbox()

  it('exports sanitized ZIP archive and plans deduplicated library merge', async () => {
    const scenario = getScenario('stateful-lock')!
    const init = await createHarnessRun({
      scenario,
      manifest: manifestForTier('L3'),
      budgets: { maxToolCallsPerTurn: 4 },
      mode: 'demo',
      model: 'demo',
      api: 'openai-chat',
    })
    const run = await runHarnessScenario(init, scenario, {
      mode: 'demo',
      options: optionsSchema.parse({ model: 'demo' }),
      sandbox,
      signal: new AbortController().signal,
    })
    const dirtyLocal = {
      id: 'local-1',
      kind: 'html',
      name: 'Sample HTML',
      created: 1000,
      apiKey: 'sk-should-be-stripped',
    }

    const { bytes, manifest } = await exportBackupZip({
      harnessRuns: [run],
      localRecords: [dirtyLocal],
    })
    assert.equal(manifest.count, 2)
    assert.equal(manifest.harnessCount, 1)
    assert.equal(manifest.localCount, 1)

    const parsed = await parseBackupBytes(bytes, 'backup.zip')
    assert.equal(parsed.length, 2)
    const localRec = parsed.find((r) => r.scope === 'local')!
    assert.equal('apiKey' in localRec.payload, false)

    // Library merge: identical vs conflict vs new
    const modifiedRun: HarnessRunRecord = {
      ...structuredClone(run),
      updated: run.updated + 5000,
      name: 'Updated Run Name',
    }
    const existingWrapped = [
      await wrapHarnessRecord(run),
      await wrapLocalRecord(dirtyLocal),
    ]
    const incomingWrapped = [
      await wrapHarnessRecord(modifiedRun),
      await wrapLocalRecord(dirtyLocal),
    ]
    const plan = planLibraryMerge(existingWrapped, incomingWrapped)
    assert.equal(plan.identicalCount, 1)
    assert.equal(plan.conflictCount, 1)

    const keepNewer = applyLibraryMerge(plan, 'keep_newer')
    assert.equal(keepNewer.toUpsert.length, 1)
    assert.equal(keepNewer.toUpsert[0].name, 'Updated Run Name')

    const keepBoth = applyLibraryMerge(plan, 'keep_both')
    assert.equal(keepBoth.renamed, 1)
    assert.notEqual(keepBoth.toUpsert[0].id, run.id)
  })

  it('merges compatible Harness runs by caseId and blocks incompatible fingerprints', async () => {
    const scenario = getScenario('stateful-lock')!
    const baseRun = await createHarnessRun({
      scenario,
      manifest: manifestForTier('L3'),
      budgets: { maxToolCallsPerTurn: 4 },
      mode: 'demo',
      model: 'demo',
      api: 'openai-chat',
    })
    const completed = await runHarnessScenario(baseRun, scenario, {
      mode: 'demo',
      options: optionsSchema.parse({ model: 'demo' }),
      sandbox,
      signal: new AbortController().signal,
    })

    const partialA: HarnessRunRecord = {
      ...structuredClone(completed),
      id: 'run-a',
      cases: [{ ...structuredClone(completed.cases[0]), caseId: 'case-1', title: 'Case 1' }],
    }
    const partialB: HarnessRunRecord = {
      ...structuredClone(completed),
      id: 'run-b',
      cases: [{ ...structuredClone(completed.cases[0]), caseId: 'case-2', title: 'Case 2' }],
    }
    assert.equal(canMergeHarnessRuns([partialA, partialB]).ok, true)
    const merged = mergeCompatibleHarnessRuns([partialA, partialB])
    assert.equal(merged.cases.length, 2)
    assert.equal(merged.score, 200)
    assert.deepEqual(merged.mergedFrom, ['run-a', 'run-b'])

    // Different capability fingerprint must be rejected
    const l1Run = await createHarnessRun({
      scenario,
      manifest: manifestForTier('L1'),
      budgets: { maxToolCallsPerTurn: 4 },
      mode: 'demo',
      model: 'demo',
      api: 'openai-chat',
    })
    assert.equal(canMergeHarnessRuns([partialA, l1Run]).ok, false)
  })
})
