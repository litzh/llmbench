import { readFileSync } from 'node:fs'
import { QuickJS } from 'quickjs-wasi'
import { buildSandboxWrapper, finalizeSandboxResult } from './sandbox.ts'
import type { JsSandboxExecutor } from './types.ts'

/**
 * Stateless QuickJS sandbox executor for Node.js (CLI & unit tests).
 * Kept separate from browser-shared sandbox.ts so browser bundles never touch node:fs.
 */
export function createNodeSandbox(): JsSandboxExecutor {
  let cachedWasm: Uint8Array | null = null
  function loadWasm(): Uint8Array {
    if (!cachedWasm) {
      cachedWasm = readFileSync(new URL(import.meta.resolve('quickjs-wasi/quickjs.wasm')))
    }
    return cachedWasm
  }

  return async (req, signal) => {
    signal.throwIfAborted()
    const started = performance.now()
    const wasm = loadWasm()
    const deadline = performance.now() + req.timeoutMs
    const vm = await QuickJS.create({
      wasm,
      memoryLimit: req.memoryBytes,
      interruptHandler: () => signal.aborted || performance.now() > deadline,
    })
    try {
      const handle = vm.evalCode(buildSandboxWrapper(req))
      try {
        const raw = handle.toString()
        return finalizeSandboxResult(req, raw, Math.round(performance.now() - started))
      } finally {
        handle.dispose()
      }
    } catch (e) {
      const timedOut = performance.now() > deadline
      return {
        ok: false,
        logs: [],
        error: signal.aborted
          ? '沙箱执行已取消'
          : timedOut
            ? `脚本执行超时（上限 ${req.timeoutMs} ms）`
            : e instanceof Error
              ? e.message.slice(0, 400)
              : 'QuickJS 沙箱执行失败',
        durationMs: Math.round(performance.now() - started),
        memoryDeltas: [],
        nextMemory: structuredClone(req.memory),
      }
    } finally {
      vm.dispose()
    }
  }
}
