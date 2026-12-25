import { MemoryStore } from './memory.ts'
import type { JsExecRequest, JsExecResult, MemoryDelta } from './types.ts'

interface RawSandboxEnvelope {
  ok: boolean
  value?: unknown
  logs?: string[]
  error?: string
  memoOps?: Array<{ op: 'set'; key: string; value: unknown } | { op: 'delete'; key: string }>
}

/**
 * Build a self-contained JS wrapper to evaluate inside a brand-new stateless QuickJS VM.
 * - Exposes frozen FACTS and FILES (when L4 workspace is active)
 * - Exposes synchronous `memo` API bridged to L2 KV store (`get`/`set`/`delete`/`has`/`keys`/`all`)
 * - Captures `console.log`/`warn`/`error` with strict output length cap
 * - Returns a JSON envelope so host can validate and commit memo mutations atomically
 */
export function buildSandboxWrapper(req: JsExecRequest): string {
  const factsJson = JSON.stringify(
    req.facts.map((f) => ({ id: f.id, turn: f.turn, tool: f.tool, input: f.input, output: f.output })),
  )
  const memoryJson = JSON.stringify(req.memory)
  const filesMap: Record<string, string> = {}
  if (req.files) {
    for (const [path, file] of Object.entries(req.files)) filesMap[path] = file.content
  }
  const filesJson = JSON.stringify(filesMap)
  const codeLiteral = JSON.stringify(req.code)
  const maxOut = Math.max(256, Math.min(65536, req.maxOutputBytes))

  return `(function() {
  "use strict";
  const __logs = [];
  let __logBytes = 0;
  const __maxOut = ${maxOut};
  function __formatArg(a) {
    if (typeof a === 'string') return a;
    try { return JSON.stringify(a); } catch { return String(a); }
  }
  function __pushLog(args) {
    const line = args.map(__formatArg).join(' ');
    if (__logBytes >= __maxOut) return;
    const room = __maxOut - __logBytes;
    const slice = line.length > room ? line.slice(0, room) + '…' : line;
    __logs.push(slice);
    __logBytes += slice.length + 1;
  }
  const console = Object.freeze({
    log: (...a) => __pushLog(a),
    info: (...a) => __pushLog(a),
    warn: (...a) => __pushLog(a),
    error: (...a) => __pushLog(a),
  });
  function __deepFreeze(obj) {
    if (obj && typeof obj === 'object' && !Object.isFrozen(obj)) {
      Object.freeze(obj);
      for (const k of Object.keys(obj)) __deepFreeze(obj[k]);
    }
    return obj;
  }
  const FACTS = __deepFreeze(${factsJson});
  const FILES = __deepFreeze(${filesJson});
  const __allowWrite = ${req.allowMemoryWrite ? 'true' : 'false'};
  const __memLimits = { maxKeys: ${req.memoryLimits.maxKeys}, maxBytes: ${req.memoryLimits.maxBytes} };
  const __memData = ${memoryJson};
  const __memoOps = [];
  const __keyRe = /^[a-zA-Z0-9_.:/-]{1,64}$/;
  function __measureMem() {
    let total = 2;
    for (const k of Object.keys(__memData)) {
      total += k.length + (JSON.stringify(__memData[k]) || 'null').length + 4;
    }
    return total;
  }
  const memo = Object.freeze({
    get(key) {
      if (typeof key !== 'string' || !__keyRe.test(key)) throw new Error('无效的 memo 键名');
      if (!Object.prototype.hasOwnProperty.call(__memData, key)) return undefined;
      return JSON.parse(JSON.stringify(__memData[key]));
    },
    has(key) {
      if (typeof key !== 'string' || !__keyRe.test(key)) return false;
      return Object.prototype.hasOwnProperty.call(__memData, key);
    },
    keys() {
      return Object.keys(__memData).sort();
    },
    all() {
      return JSON.parse(JSON.stringify(__memData));
    },
    set(key, value) {
      if (!__allowWrite) throw new Error('当前能力级别未开启 L2 结构化记忆，无法写入 memo');
      if (typeof key !== 'string' || !__keyRe.test(key)) throw new Error('无效的 memo 键名');
      const raw = JSON.stringify(value);
      const norm = raw === undefined ? null : JSON.parse(raw);
      const existed = Object.prototype.hasOwnProperty.call(__memData, key);
      if (!existed && Object.keys(__memData).length >= __memLimits.maxKeys) {
        throw new Error('memo 键数量超出上限');
      }
      const prev = __memData[key];
      __memData[key] = norm;
      if (__measureMem() > __memLimits.maxBytes) {
        if (existed) __memData[key] = prev;
        else delete __memData[key];
        throw new Error('memo 体积超出上限');
      }
      __memoOps.push({ op: 'set', key, value: norm });
      return true;
    },
    delete(key) {
      if (!__allowWrite) throw new Error('当前能力级别未开启 L2 结构化记忆，无法删除 memo');
      if (typeof key !== 'string' || !__keyRe.test(key)) throw new Error('无效的 memo 键名');
      if (!Object.prototype.hasOwnProperty.call(__memData, key)) return false;
      delete __memData[key];
      __memoOps.push({ op: 'delete', key });
      return true;
    },
  });
  const __userCode = ${codeLiteral};
  let __value;
  try {
    let __fn;
    try {
      __fn = new Function('memo', 'FACTS', 'FILES', 'console', '"use strict"; return (' + __userCode + ');');
    } catch {
      __fn = new Function('memo', 'FACTS', 'FILES', 'console', '"use strict";\\n' + __userCode);
    }
    __value = __fn(memo, FACTS, FILES, console);
    let __safeVal = null;
    if (__value !== undefined) {
      const __s = JSON.stringify(__value);
      if (__s !== undefined) {
        if (__s.length > __maxOut) {
          __safeVal = __s.slice(0, __maxOut) + '…(truncated)';
        } else {
          __safeVal = JSON.parse(__s);
        }
      }
    }
    return JSON.stringify({ ok: true, value: __safeVal, logs: __logs, memoOps: __memoOps });
  } catch (err) {
    const msg = err && typeof err === 'object' && 'message' in err ? String(err.message) : String(err);
    return JSON.stringify({ ok: false, error: msg.slice(0, 500), logs: __logs, memoOps: [] });
  }
})();`
}

export function finalizeSandboxResult(
  req: JsExecRequest,
  rawJson: string,
  durationMs: number,
): JsExecResult {
  let envelope: RawSandboxEnvelope
  try {
    envelope = JSON.parse(rawJson) as RawSandboxEnvelope
  } catch {
    return {
      ok: false,
      logs: [],
      error: '沙箱返回结果无法解析',
      durationMs,
      memoryDeltas: [],
      nextMemory: structuredClone(req.memory),
    }
  }
  if (!envelope.ok) {
    return {
      ok: false,
      logs: Array.isArray(envelope.logs) ? envelope.logs : [],
      error: envelope.error || '脚本执行出错',
      durationMs,
      memoryDeltas: [],
      nextMemory: structuredClone(req.memory),
    }
  }
  const store = new MemoryStore(req.memoryLimits, req.memory)
  const deltas: MemoryDelta[] = []
  if (req.allowMemoryWrite && Array.isArray(envelope.memoOps)) {
    try {
      for (const op of envelope.memoOps) {
        if (op.op === 'set') {
          deltas.push(store.set(op.key, op.value, 'js'))
        } else if (op.op === 'delete') {
          const d = store.delete(op.key, 'js')
          if (d) deltas.push(d)
        }
      }
    } catch (e) {
      return {
        ok: false,
        logs: Array.isArray(envelope.logs) ? envelope.logs : [],
        error: e instanceof Error ? e.message : 'L2 记忆提交失败',
        durationMs,
        memoryDeltas: [],
        nextMemory: structuredClone(req.memory),
      }
    }
  }
  return {
    ok: true,
    value: envelope.value,
    logs: Array.isArray(envelope.logs) ? envelope.logs : [],
    durationMs,
    memoryDeltas: deltas,
    nextMemory: store.snapshot(),
  }
}
