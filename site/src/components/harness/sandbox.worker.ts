import { QuickJS } from 'quickjs-wasi'
import url from 'quickjs-wasi/quickjs.wasm?url'
import {
  buildSandboxWrapper,
  finalizeSandboxResult,
} from '../../../../packages/engine/harness/sandbox.ts'
import type { JsExecRequest } from '../../../../packages/engine/harness/types.ts'

let wasmCache: Promise<ArrayBuffer> | null = null

function loadWasm() {
  if (!wasmCache) wasmCache = fetch(url).then((r) => r.arrayBuffer())
  return wasmCache
}

// Each run creates a brand-new stateless QuickJS VM and disposes it immediately.
self.onmessage = async ({ data }: MessageEvent<JsExecRequest>) => {
  const started = performance.now()
  try {
    const wasm = await loadWasm()
    const deadline = performance.now() + data.timeoutMs
    const vm = await QuickJS.create({
      wasm,
      memoryLimit: data.memoryBytes,
      interruptHandler: () => performance.now() > deadline,
    })
    try {
      const handle = vm.evalCode(buildSandboxWrapper(data))
      try {
        const raw = handle.toString()
        self.postMessage(finalizeSandboxResult(data, raw, Math.round(performance.now() - started)))
      } finally {
        handle.dispose()
      }
    } catch (e) {
      const timedOut = performance.now() > deadline
      self.postMessage({
        ok: false,
        logs: [],
        error: timedOut
          ? `脚本执行超时（上限 ${data.timeoutMs} ms）`
          : e instanceof Error
            ? e.message.slice(0, 400)
            : 'QuickJS 沙箱执行失败',
        durationMs: Math.round(performance.now() - started),
        memoryDeltas: [],
        nextMemory: data.memory,
      })
    } finally {
      vm.dispose()
    }
  } catch {
    self.postMessage({
      ok: false,
      logs: [],
      error: '无法加载浏览器 QuickJS 沙箱环境',
      durationMs: Math.round(performance.now() - started),
      memoryDeltas: [],
      nextMemory: data.memory,
    })
  }
}
