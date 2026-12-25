import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { MemoryStore } from '../packages/engine/harness/memory.ts'
import { VirtualFS } from '../packages/engine/harness/vfs.ts'
import { createNodeSandbox } from '../packages/engine/harness/node-sandbox.ts'
import { runSandboxWorker } from '../packages/engine/harness/sandbox.ts'
import type { JsExecRequest } from '../packages/engine/harness/types.ts'

const sandbox = createNodeSandbox()
const request: JsExecRequest = {
  code: '1 + 2',
  facts: [{ id: 1, turn: 1, callId: 'c1', tool: 'probe', input: null, output: { n: 3 }, atMs: 0 }],
  memory: { keep: null },
  memoryLimits: { maxKeys: 10, maxBytes: 128 },
  allowMemoryWrite: true,
  files: {
    'assets/data': { content: '甲乙', readonly: true },
    'work/note': { content: 'line 1\nline 2', readonly: false },
  },
  readonlyPrefixes: ['assets/'],
  vfsLimits: { maxFiles: 6, maxBytes: 128 },
  timeoutMs: 1500,
  memoryBytes: 8 * 1024 * 1024,
  maxOutputBytes: 4096,
}

function run(code: string, options: Partial<JsExecRequest> = {}) {
  return sandbox({ ...request, ...options, code }, new AbortController().signal)
}

describe('MemoryStore / VirtualFS snapshots', () => {
  it('measures serialized UTF-8 bytes exactly and retains counters and literal keys', () => {
    const initial = { ['__proto__']: 0, 'x.a': '甲', 'x.b': '🐈' }
    const bytes = Buffer.byteLength(JSON.stringify(initial))
    const memory = new MemoryStore({ maxBytes: bytes, maxKeys: 4 }, initial, 7)
    assert.equal(memory.stats().bytes, bytes)
    assert.deepEqual(memory.snapshot(), initial)
    assert.deepEqual(
      memory.summary(30, 'x.').map((entry) => entry.key),
      ['x.a', 'x.b'],
    )
    assert.throws(() => memory.set('x.a', '🐈'), /超出上限/)
    assert.equal(memory.operations, 7)
    memory.set('x.a', '乙')
    assert.equal(memory.operations, 8)

    const fs = new VirtualFS({ maxFiles: 4, maxBytes: 4 }, {}, 5)
    fs.write('__proto__', '🐈')
    assert.equal(fs.stats().bytes, 4)
    assert.throws(() => fs.write('overflow', 'a'), /超出上限/)
    assert.deepEqual(fs.snapshot(), { ['__proto__']: { content: '🐈', readonly: false } })
    assert.equal(fs.operations, 6)
  })

  it('protects the entire mount, including normalized paths and newly created files', () => {
    const fs = new VirtualFS(
      { maxFiles: 6, maxBytes: 128 },
      { 'assets/f': { content: 'abc', readonly: false } },
      0,
      ['assets/'],
    )
    assert.equal(fs.read('assets/f').readonly, true)
    assert.throws(() => fs.patch('assets/f', 'a', 'b'), /只读/)
    assert.throws(() => fs.delete('assets/f'), /只读/)
    for (const path of ['assets', 'assets/new', './assets/f', 'assets\\nested\\f']) {
      assert.throws(() => fs.write(path, 'x'), /只读/)
    }
    for (const path of ['C:\\windows\\file', 'a/../f', '../f', '/assets/f']) {
      assert.throws(() => fs.write(path, 'x'), /非法路径/)
    }
    fs.write('assets2/data', 'yes')
    assert.deepEqual(fs.paths(), ['assets/f', 'assets2/data'])
  })
})

describe('QuickJS capabilities and transactional state', () => {
  it('omits disabled bindings and exposes no host bridge', async () => {
    const result = await run(
      `[typeof memo, typeof FACTS, typeof ASSETS, typeof FILES, typeof fs,
        typeof __bridge, typeof fetch, typeof process, typeof query, typeof submit]`,
      { allowMemory: false, allowFacts: false, files: undefined },
    )
    assert.equal(result.ok, true, result.error)
    assert.deepEqual(result.value, Array(10).fill('undefined'))
    assert.deepEqual(result.nextMemory, request.memory)
    assert.equal(result.nextFiles, undefined)
  })

  it('reads staged changes and frozen snapshots, retaining public fact metadata', async () => {
    const result = await run(
      `
      const ok = Object.isFrozen(FACTS[0].output) && Object.isFrozen(ASSETS) && Object.isFrozen(FILES);
      memo.set('x.n', { n: FACTS[0].output.n });
      memo.get('x.n').n = 8;
      memo.set('x.m', 1);
      memo.delete('x.m');
      fs.patch('work/note', 'line 2', ASSETS.text);
      fs.write('work/new', String(memo.get('x.n').n));
      fs.write('work/temp', 'now');
      fs.delete('work/temp');
      return {
        ok, call: FACTS[0].callId, keys: memo.keys('x.'), missing: memo.get('missing') === undefined,
        has: memo.has('keep'), keep: memo.get('keep'), snapshot: FILES['work/note'],
        staged: fs.read('work/note', 2, 2), files: fs.list('work/').map(f => f.path)
      };
    `,
      { assets: { text: '替换' } },
    )
    assert.equal(result.ok, true, result.error)
    assert.deepEqual(result.value, {
      ok: true,
      call: 'c1',
      keys: ['x.n'],
      missing: true,
      has: true,
      keep: null,
      snapshot: 'line 1\nline 2',
      staged: '替换',
      files: ['work/new', 'work/note'],
    })
    assert.deepEqual(result.nextMemory, { keep: null, 'x.n': { n: 3 } })
    assert.deepEqual(
      result.memoryDeltas.map((d) => d.op),
      ['set', 'set', 'delete'],
    )
    assert.deepEqual(
      result.vfsDeltas?.map((d) => d.op),
      ['patch', 'write', 'write', 'delete'],
    )
    assert.equal(result.nextFiles?.['work/new'].content, '3')
    assert.equal(request.files?.['work/note'].content, 'line 1\nline 2')
  })

  it('rolls back both stores on exceptions, rejected writes and invalid results', async () => {
    for (const statement of [
      'throw new Error("oops")',
      'try { memo.set("n", "甲".repeat(40)) } catch {}',
      'try { memo.set("n", { bad: 99n }) } catch {}',
      'try { fs.write("work/o", "🐈".repeat(30)) } catch {}',
      'fs.write("assets/new", "oops")',
      'const item = {}; item.self = item; return item',
      'return () => 42',
    ]) {
      const result = await run(`memo.set('t', 1); fs.write('work/test', 'x'); ${statement}`)
      assert.equal(result.ok, false, statement)
      assert.ok(result.error)
      assert.deepEqual(result.nextMemory, request.memory)
      assert.deepEqual(result.nextFiles, request.files)
      assert.deepEqual(result.memoryDeltas, [])
      assert.deepEqual(result.vfsDeltas, [])
    }
    const readonly = await run('fs.delete("work/note"); memo.delete("keep")', {
      allowMemoryWrite: false,
    })
    assert.equal(readonly.ok, false)
    assert.deepEqual(readonly.nextFiles, request.files)
  })

  it('tags special numbers and bounds the combined UTF-8 log and result size', async () => {
    const numbers = await run('[123n, NaN, -Infinity]')
    assert.deepEqual(numbers.value, [
      { $type: 'bigint', value: '123' },
      { $type: 'number', value: 'NaN' },
      { $type: 'number', value: '-Infinity' },
    ])
    const { ok, logs, value } = await run(
      'console.log("猫🐈".repeat(1000)); return "猫🐈".repeat(1000);',
      { maxOutputBytes: 256 },
    )
    assert.equal(ok, true)
    assert.ok(Buffer.byteLength(JSON.stringify({ logs, value })) <= 256)
    assert.match(logs[0], /…$/)
    const clipped = value as {
      truncated: boolean
      totalBytes: number
      returnedBytes: number
      preview: string
    }
    assert.equal(clipped.truncated, true)
    assert.equal(clipped.totalBytes, 7002)
    assert.equal(clipped.returnedBytes, Buffer.byteLength(clipped.preview))
    assert.ok('猫🐈'.repeat(1000).startsWith(clipped.preview))
    assert.doesNotMatch(JSON.stringify({ logs, value }), /\\u[dD][89a-fA-F]..|�/)
    const failed = await run('console.warn("猫".repeat(400)); throw new Error("🐈".repeat(400))', {
      maxOutputBytes: 256,
    })
    assert.equal(failed.ok, false)
    assert.ok(Buffer.byteLength(JSON.stringify({ error: failed.error, logs: failed.logs })) <= 256)
  })
})

describe('QuickJS worker timing', () => {
  it('cancels a busy isolate and rejects already cancelled jobs', async () => {
    const controller = new AbortController()
    const running = sandbox(
      {
        ...request,
        code: 'memo.set("x", 1); fs.delete("work/note"); while (true) {}',
      },
      controller.signal,
    )
    setTimeout(() => controller.abort(), 100)
    for (const result of [await running, await sandbox(request, controller.signal)]) {
      assert.equal(result.ok, false)
      assert.match(result.error ?? '', /取消/)
      assert.deepEqual(result.nextMemory, request.memory)
      assert.deepEqual(result.nextFiles, request.files)
    }
  })

  it('discards late success before the queued timer fires and terminates exactly once', async (t) => {
    let now = 0
    let stopped = 0
    t.mock.method(performance, 'now', () => now)
    const result = await runSandboxWorker(request, new AbortController().signal, (finish) => {
      now = request.timeoutMs
      finish({ ok: true, logs: [], nextMemory: { leaked: 1 }, memoryDeltas: [], durationMs: 0 })
      return () => {
        stopped++
      }
    })
    assert.equal(result.ok, false)
    assert.match(result.error ?? '', /超时/)
    assert.deepEqual(result.nextMemory, request.memory)
    assert.deepEqual(result.nextFiles, request.files)
    assert.equal(stopped, 1)
  })
})
