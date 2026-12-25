import type { QuickJS, QuickJSOptions } from 'quickjs-wasi'
import { byteLength, MemoryStore } from './memory.ts'
import { VirtualFS } from './vfs.ts'
import type { JsExecRequest, JsExecResult, MemoryDelta, VfsDelta } from './types.ts'

const encoder = new TextEncoder()

function timeoutError(req: JsExecRequest) {
  return `脚本执行超时（上限 ${req.timeoutMs} ms）`
}

function failed(
  req: JsExecRequest,
  error: string,
  durationMs: number,
  logs: string[] = [],
): JsExecResult {
  const budget = req.maxOutputBytes - byteLength({ logs, error: '' })
  const displayed = preview(error, budget - 3)
  return {
    ok: false,
    logs,
    error: displayed === error ? error : displayed + '…',
    durationMs,
    memoryDeltas: [],
    nextMemory: structuredClone(req.memory),
    ...(req.files ? { vfsDeltas: [], nextFiles: structuredClone(req.files) } : {}),
  }
}

/** Both hosts enforce a deadline covering Worker startup, WASM load and result delivery. */
export function runSandboxWorker(
  req: JsExecRequest,
  signal: AbortSignal,
  start: (finish: (result: JsExecResult) => void, fail: () => void) => () => void,
): Promise<JsExecResult> {
  return new Promise((resolve) => {
    const started = performance.now()
    let settled = false
    let terminate: (() => void) | undefined
    const finish = (result?: JsExecResult, error?: string) => {
      if (settled) return
      settled = true
      const elapsed = performance.now() - started
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      terminate?.()
      const ms = Math.round(elapsed)
      if (signal.aborted) resolve(failed(req, '沙箱执行已取消', ms))
      else if (elapsed >= req.timeoutMs) resolve(failed(req, timeoutError(req), ms))
      else if (!result) resolve(failed(req, error ?? 'QuickJS Worker 运行异常', ms))
      else resolve({ ...result, durationMs: ms })
    }
    const onAbort = () => finish()
    const timer = setTimeout(() => finish(undefined, timeoutError(req)), req.timeoutMs)
    if (signal.aborted || req.timeoutMs <= 0) return finish()
    signal.addEventListener('abort', onAbort, { once: true })
    try {
      terminate = start(
        (result) => finish(result),
        () => finish(),
      )
      if (settled) terminate()
    } catch {
      finish()
    }
  })
}

// Keep the bridge in a private closure. The guest receives only the enabled bindings,
// and crosses the VM boundary exclusively via JSON strings, never host objects.
function buildSandboxWrapper(req: JsExecRequest): string {
  return `(function () {
    "use strict";
    const host = globalThis.__bridge;
    delete globalThis.__bridge;
    const parse = JSON.parse, stringify = JSON.stringify;
    function jsonOnly(key, value) {
      if (['undefined', 'bigint', 'function', 'symbol'].includes(typeof value) ||
          (typeof value === 'number' && !Number.isFinite(value)) || value instanceof Promise) {
        throw new Error('记忆值必须可序列化为 JSON');
      }
      return value;
    }
    function call(op, ...args) {
      let payload;
      try { payload = stringify([op, ...args], op === 'memo.set' ? jsonOnly : undefined); }
      catch (error) { host('["invalid"]'); throw error; }
      const reply = parse(host(payload));
      if (reply.error) throw new Error(reply.error);
      return reply.value;
    }
    function freeze(value) {
      if (value && typeof value === 'object') {
        for (const child of Object.values(value)) freeze(child);
        Object.freeze(value);
      }
      return value;
    }
    function encode(key, value) {
      if (typeof value === 'bigint') return { $type: 'bigint', value: String(value) };
      if (typeof value === 'number' && !Number.isFinite(value)) {
        return { $type: 'number', value: String(value) };
      }
      if (typeof value === 'function' || typeof value === 'symbol' || value instanceof Promise) {
        throw new Error('脚本返回值必须可序列化为 JSON');
      }
      return value;
    }
    function format(value) {
      if (typeof value === 'string') return value;
      try { return stringify(value, encode) ?? String(value); }
      catch { return String(value); }
    }
    const log = (...args) => call('log', args.map(format).join(' '));
    const scope = { console: Object.freeze({ log, info: log, warn: log, error: log }) };
    const snapshots = freeze(call('snapshots'));
    if (snapshots.FACTS) scope.FACTS = snapshots.FACTS;
    if (snapshots.ASSETS) scope.ASSETS = snapshots.ASSETS;
    if (${req.allowMemory !== false}) {
      scope.memo = Object.freeze({
        get: key => call('memo.get', key),
        has: key => call('memo.has', key),
        keys: (prefix = '') => call('memo.keys', prefix),
        all: () => call('memo.all'),
        set: (key, value) => call('memo.set', key, value),
        delete: key => call('memo.delete', key),
      });
    }
    if (snapshots.FILES) {
      scope.FILES = snapshots.FILES;
      scope.fs = Object.freeze({
        list: (prefix = '') => call('fs.list', prefix),
        read: (path, startLine, endLine) => call('fs.read', path, startLine, endLine),
        write: (path, content) => call('fs.write', path, content),
        patch: (path, oldText, newText) => call('fs.patch', path, oldText, newText),
        delete: path => call('fs.delete', path),
      });
    }
    const code = ${JSON.stringify(req.code)};
    const names = Object.keys(scope);
    let fn;
    try { fn = new Function(...names, '"use strict"; return (' + code + ');'); }
    catch { fn = new Function(...names, '"use strict";\\n' + code); }
    const value = fn(...Object.values(scope));
    return stringify(value, encode) ?? 'null';
  })()`
}

/** Keep a whole UTF-8 prefix and account for escaping in the surrounding JSON. */
function preview(text: string, maxBytes: number) {
  const buffer = new Uint8Array(Math.max(0, maxBytes))
  const { read } = encoder.encodeInto(text, buffer)
  let prefix = text.slice(0, read)
  while (prefix && byteLength(prefix) - 2 > maxBytes) {
    const end = Math.floor(prefix.length / 2)
    prefix = prefix.slice(0, /[\ud800-\udbff]/.test(prefix.charAt(end - 1)) ? end - 1 : end)
  }
  return prefix
}

function readResult(raw: string, maxBytes: number) {
  const value: unknown = JSON.parse(raw)
  const totalBytes = encoder.encode(raw).length
  if (totalBytes <= maxBytes) return value
  const info = { truncated: true, totalBytes, returnedBytes: 0, preview: '' }
  const room = maxBytes - byteLength(info) - String(totalBytes).length
  if (room < 0) throw new Error(`脚本返回值超限（${totalBytes} 字节）`)
  info.preview = preview(typeof value === 'string' ? value : raw, room)
  info.returnedBytes = encoder.encode(info.preview).length
  return info
}

/** A single VM invocation owns disposable staging stores and a bounded change log. */
function stage(req: JsExecRequest, logs: string[]) {
  const memory =
    req.allowMemory !== false ? new MemoryStore(req.memoryLimits, req.memory) : undefined
  const fs = req.files
    ? new VirtualFS(
        req.vfsLimits ?? { maxFiles: 40, maxBytes: 1024 * 1024 },
        req.files,
        0,
        req.readonlyPrefixes,
      )
    : undefined
  const memoryDeltas: MemoryDelta[] = []
  const vfsDeltas: VfsDelta[] = []
  let mutationError: string | undefined
  let changeBytes = 0
  let logBytes = 0
  let truncatedLogs = false

  function log(line: string) {
    if (truncatedLogs || typeof line !== 'string') return
    const room = Math.floor(req.maxOutputBytes / 2) - logBytes
    const bytes = byteLength(line) + 1
    if (bytes <= room - 8) {
      logs.push(line)
      logBytes += bytes
    } else {
      logs.push(preview(line, room - 6) + '…')
      truncatedLogs = true
    }
  }

  function record(delta: MemoryDelta | VfsDelta | null) {
    if (!delta) return false
    // Repeated overwrites must not allow an unbounded host-side history.
    if ('path' in delta) {
      // Include every staged version, including intermediate edits of the same path.
      const { before, after, ...metadata } = delta
      changeBytes += byteLength(metadata) + (delta.beforeSize ?? 0) + (delta.afterSize ?? 0)
    } else {
      changeBytes += byteLength(delta)
    }
    if (changeBytes > req.memoryBytes) throw new Error('脚本变更记录超出内存上限')
    if ('key' in delta) memoryDeltas.push(delta)
    else vfsDeltas.push(delta)
    return true
  }

  function dispatch(op: string, args: unknown[]) {
    const [key, value, end] = args
    if (op === 'invalid') {
      mutationError ??= '脚本调用参数必须可序列化为 JSON'
      return
    }
    if (op === 'log' && typeof key === 'string') return log(key)
    if (op === 'snapshots') {
      return {
        ...(req.allowFacts !== false ? { FACTS: req.facts } : {}),
        ...(req.assets ? { ASSETS: req.assets } : {}),
        ...(fs
          ? {
              FILES: Object.fromEntries(
                Object.entries(fs.snapshot()).map(([k, v]) => [k, v.content]),
              ),
            }
          : {}),
      }
    }
    if (memory && op === 'memo.all') return memory.snapshot()
    if (typeof key !== 'string') throw new Error('键名或路径必须为字符串')
    if (memory) {
      if (op === 'memo.keys') return memory.keys(key)
      if (op === 'memo.has') return memory.get(key).found
      if (op === 'memo.get') {
        const entry = memory.get(key)
        return entry.found ? entry.value : undefined
      }
      if (op === 'memo.set' || op === 'memo.delete') {
        if (!req.allowMemoryWrite) throw new Error('记忆只读，禁止写入')
        return record(op === 'memo.set' ? memory.set(key, value, 'js') : memory.delete(key, 'js'))
      }
    }
    if (fs) {
      if (op === 'fs.list') return fs.list(key)
      if (op === 'fs.read') {
        if (
          (value != null && typeof value !== 'number') ||
          (end != null && typeof end !== 'number')
        ) {
          throw new Error('行号必须为正整数')
        }
        return fs.read(key, value ?? undefined, end ?? undefined).content
      }
      if (op === 'fs.delete') return record(fs.delete(key))
      if (op === 'fs.write' || op === 'fs.patch') {
        if (typeof value !== 'string') throw new Error('文件内容必须为字符串')
        if (op === 'fs.write') return record(fs.write(key, value))
        if (typeof end !== 'string') throw new Error('newText 必须为字符串')
        return record(fs.patch(key, value, end))
      }
    }
    throw new Error('当前环境不允许该操作')
  }

  return {
    handle(payload: string) {
      let op: string | undefined
      try {
        const [name, ...args] = JSON.parse(payload)
        if (typeof name !== 'string') throw new Error('无效的沙箱调用')
        op = name
        return JSON.stringify({ value: dispatch(name, args) })
      } catch (e) {
        const error = e instanceof Error ? e.message : '沙箱调用失败'
        // A failed mutation invalidates the entire transaction even if guest code catches it.
        if (op && /^(?:memo\.(?:set|delete)|fs\.(?:write|patch|delete))$/.test(op))
          mutationError ??= error
        return JSON.stringify({ error })
      }
    },
    result(raw: string) {
      if (mutationError) throw new Error(mutationError)
      const value = readResult(raw, req.maxOutputBytes - byteLength({ logs, value: null }) + 4)
      return {
        value,
        memoryDeltas,
        nextMemory: memory?.snapshot() ?? structuredClone(req.memory),
        ...(fs ? { vfsDeltas, nextFiles: fs.snapshot() } : {}),
      }
    },
  }
}

/** Shared worker implementation. QuickJS and the platform-specific WASM loader stay in the worker. */
export async function executeQuickJS(
  req: JsExecRequest,
  VM: typeof QuickJS,
  loadWasm: () => Promise<QuickJSOptions['wasm']>,
): Promise<JsExecResult> {
  const started = performance.now()
  const elapsed = () => Math.round(performance.now() - started)
  const expired = () => performance.now() - started >= req.timeoutMs
  const logs: string[] = []
  try {
    const wasm = await loadWasm()
    if (expired()) return failed(req, timeoutError(req), elapsed())
    const transaction = stage(req, logs)
    const vm = await VM.create({ wasm, memoryLimit: req.memoryBytes, interruptHandler: expired })
    try {
      const bridge = vm.newFunction('__bridge', (payload) =>
        vm.newString(transaction.handle(payload.toString())),
      )
      try {
        vm.setProp(vm.global, '__bridge', bridge)
      } finally {
        bridge.dispose()
      }
      const handle = vm.evalCode(buildSandboxWrapper(req))
      try {
        const result = transaction.result(handle.toString())
        if (expired()) return failed(req, timeoutError(req), elapsed(), logs)
        return { ok: true, logs, durationMs: elapsed(), ...result }
      } finally {
        handle.dispose()
      }
    } finally {
      vm.dispose()
    }
  } catch (e) {
    const error = e instanceof Error ? e.message : 'QuickJS 沙箱执行失败'
    return failed(req, expired() ? timeoutError(req) : error, elapsed(), logs)
  }
}
