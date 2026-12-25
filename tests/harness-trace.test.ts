import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { optionsSchema } from '../packages/engine/types.ts'
import { resolveContext } from '../packages/engine/harness/context.ts'
import { createNodeSandbox } from '../packages/engine/harness/node-sandbox.ts'
import { runHarnessCase } from '../packages/engine/harness/runner.ts'
import { getScenario } from '../packages/engine/harness/scenarios.ts'
import {
  createTraceStore,
  fileVersion,
  replayFiles,
} from '../packages/engine/harness/trace/index.ts'
import {
  manifestForTier,
  type HarnessCaseRun,
  type ToolCallTrace,
  type TurnTrace,
  type VfsDelta,
} from '../packages/engine/harness/types.ts'
import { VirtualFS } from '../packages/engine/harness/vfs.ts'

function emptyCase(): HarnessCaseRun {
  return {
    caseId: 'test',
    title: '轨迹回放',
    state: 'running',
    startedAt: 0,
    elapsedSeconds: 0,
    phase: 'build',
    turns: [],
    facts: [],
    memory: {},
    vfs: {},
    usage: {
      input: null,
      output: null,
      turns: 0,
      toolCalls: 0,
      jsCalls: 0,
      memoryOps: 0,
      vfsOps: 0,
    },
  }
}

function call(deltas: VfsDelta[]): ToolCallTrace {
  return {
    id: 'call',
    name: 'test',
    arguments: '{}',
    ok: true,
    output: null,
    durationMs: 0,
    vfsDeltas: deltas,
  }
}

function turn(index: number, ...toolCalls: ToolCallTrace[]): TurnTrace {
  return {
    index,
    startedAt: 0,
    durationMs: 0,
    attempt: { input: null, output: null },
    reasoning: '',
    content: '',
    status: 'tool_calls',
    toolCalls,
    memorySnapshot: {},
    vfsPaths: [],
  }
}

describe('Web Harness trace replay', () => {
  it('stores immutable content once per case, with collision checks', () => {
    const c = emptyCase()
    const store = createTraceStore(c, {})
    const entry = { type: 'image', data: 'A'.repeat(10000), mimeType: 'image/png' }
    const first = store.put(entry)
    assert.equal(store.put({ mimeType: entry.mimeType, data: entry.data, type: entry.type }), first)
    entry.data = 'changed'
    assert.notDeepEqual(c.artifacts?.[first], entry)
    assert.equal(Object.keys(c.artifacts!).length, 1)
    // These two different strings have identical short lookup keys.
    const a = store.put('Aa'),
      b = store.put('BB')
    assert.notEqual(a, b)
    assert.equal(store.put('BB'), b)
    assert.equal(c.artifacts?.[a], 'Aa')
  })

  it('retains initial mounts, ordered edits, deletions and recreation across JSON export', () => {
    const c = emptyCase()
    const fs = new VirtualFS(
      { maxFiles: 10, maxBytes: 2048 },
      {
        'assets/help': { content: 'read me', readonly: true },
        'work/x': { content: 'old', readonly: false },
      },
    )
    const initial = fs.snapshot()
    const store = createTraceStore(c, initial)
    const changes = call([fs.patch('work/x', 'old', '新'), fs.write('__proto__', '新')])
    const remove = call([fs.delete('work/x')])
    const restore = call([fs.write('work/x', 'old')])
    for (const tc of [changes, remove, restore]) store.recordFiles(tc)
    c.turns.push(turn(1), turn(2, changes), turn(3, remove), turn(4, restore))
    c.vfs = fs.snapshot()
    const saved: HarnessCaseRun = JSON.parse(JSON.stringify(c))
    assert.deepEqual(replayFiles(saved, 1), initial)
    assert.equal(replayFiles(saved, 2)['work/x'].content, '新')
    assert.equal(replayFiles(saved, 3)['work/x'], undefined)
    assert.deepEqual(replayFiles(saved, 4), fs.snapshot())
    assert.equal(changes.vfsDeltas![0].afterSize, 3)
    assert.equal(changes.vfsDeltas![0].afterRef, changes.vfsDeltas![1].afterRef)
    assert.equal(saved.initialFiles?.['work/x'], restore.vfsDeltas![0].afterRef)
    assert.equal(Object.keys(saved.artifacts!).length, 3)
    assert.ok(
      saved.turns.every((t) =>
        t.toolCalls.every((tc) => tc.vfsDeltas?.every((d) => !('before' in d || 'after' in d))),
      ),
    )
    replayFiles(saved, 4)['work/x'].content = 'other'
    assert.equal(replayFiles(saved, 1)['work/x'].content, 'old')
  })

  it('keeps every intermediate change inside one QuickJS invocation', async () => {
    const c = emptyCase()
    const store = createTraceStore(c, {})
    const result = await createNodeSandbox()(
      {
        code: `fs.write('tmp','a'); fs.patch('tmp','a','b'); fs.delete('tmp'); fs.write('tmp','c');`,
        facts: [],
        memory: {},
        files: {},
        allowMemoryWrite: false,
        memoryLimits: { maxBytes: 128, maxKeys: 5 },
        timeoutMs: 2000,
        memoryBytes: 8 * 1024 * 1024,
        maxOutputBytes: 1024,
      },
      new AbortController().signal,
    )
    assert.equal(result.ok, true, result.error)
    const trace = call(result.vfsDeltas!)
    store.recordFiles(trace)
    c.turns.push(turn(1, trace))
    const edits = trace.vfsDeltas!
    assert.deepEqual(
      edits.map((d) => fileVersion(c, d.beforeRef)?.content),
      [undefined, 'a', 'b', undefined],
    )
    assert.deepEqual(
      edits.map((d) => fileVersion(c, d.afterRef)?.content),
      ['a', 'b', undefined, 'c'],
    )
    assert.deepEqual(replayFiles(c, 1), result.nextFiles)
  })

  it('never replays rejected changes and identifies missing versions without substituting a later file', () => {
    const c = emptyCase()
    c.vfs = { x: { content: 'final', readonly: false } }
    assert.deepEqual(replayFiles(c, 1), c.vfs)
    const store = createTraceStore(c, {})
    const rejected = {
      ...call([{ op: 'write', path: 'x', after: { content: 'rejected', readonly: false } }]),
      ok: false,
    }
    store.recordFiles(rejected)
    c.turns.push(turn(1, rejected))
    assert.deepEqual(replayFiles(c, 1), {})
    assert.deepEqual(c.artifacts, {})
    c.turns.push(turn(2, call([{ op: 'write', path: 'x', afterRef: 'missing' }])))
    assert.throws(() => replayFiles(c, 2), /找不到文件内容/)
    assert.deepEqual(replayFiles(c, 1), {})
  })

  it('replays a real repair before and after its patch and resolves the selected request', async () => {
    const task = getScenario('vfs-bugfix')!.cases[0]
    const c = await runHarnessCase(
      task,
      manifestForTier('L4'),
      {},
      {
        mode: 'demo',
        options: optionsSchema.parse({ model: 'demo' }),
        sandbox: createNodeSandbox(),
        signal: new AbortController().signal,
      },
    )
    const path = 'src/discount.js'
    const patch = c.turns.find((t) =>
      t.toolCalls.some((tc) => tc.vfsDeltas?.some((d) => d.path === path)),
    )
    assert.ok(patch, c.error)
    assert.ok(patch.index > 1)
    const before = replayFiles(c, patch.index - 1)[path].content
    const after = replayFiles(c, patch.index)[path].content
    assert.notEqual(before, after)
    assert.equal(after, c.vfs[path].content)
    const tool = patch.toolCalls.find((tc) => tc.vfsDeltas?.some((d) => d.path === path))!
    assert.ok(!JSON.stringify(tool.output).includes('beforeRef'))
    assert.ok(tool.vfsDeltas!.every((d) => !d.before && !d.after && d.beforeRef && d.afterRef))
    assert.ok(patch.context && patch.budgetBefore && patch.budgetAfter)
    const view = resolveContext(c, patch.context)
    assert.ok(view.tools.some((t) => t.name === 'fs_patch'))
    assert.ok(view.history.length)
    assert.ok(view.snapshot.includedTurns.every((index) => index < patch.index))
    assert.ok(view.protocol)
    assert.ok(patch.budgetBefore.remainingCalls > patch.budgetAfter.remainingCalls)
  })
})
