import type {
  JsExecRequest,
  JsExecResult,
  JsSandboxExecutor,
} from '../../../../packages/engine/harness/types.ts'

/**
 * Browser QuickJS executor running each invocation in an isolated Web Worker
 * with a hard host-side termination guard in addition to QuickJS's interruptHandler.
 */
export function createBrowserSandbox(): JsSandboxExecutor {
  return (req: JsExecRequest, signal: AbortSignal) =>
    new Promise<JsExecResult>((resolve) => {
      if (signal.aborted) {
        resolve({
          ok: false,
          logs: [],
          error: '沙箱执行已取消',
          durationMs: 0,
          memoryDeltas: [],
          nextMemory: structuredClone(req.memory),
        })
        return
      }
      const started = performance.now()
      const worker = new Worker(new URL('./sandbox.worker.ts', import.meta.url), {
        type: 'module',
      })
      let settled = false
      const finish = (res: JsExecResult) => {
        if (settled) return
        settled = true
        clearTimeout(hardTimer)
        signal.removeEventListener('abort', onAbort)
        worker.terminate()
        resolve(res)
      }
      const onAbort = () =>
        finish({
          ok: false,
          logs: [],
          error: '沙箱执行已取消',
          durationMs: Math.round(performance.now() - started),
          memoryDeltas: [],
          nextMemory: structuredClone(req.memory),
        })
      signal.addEventListener('abort', onAbort, { once: true })
      const hardTimer = setTimeout(
        () =>
          finish({
            ok: false,
            logs: [],
            error: `沙箱执行强制超时（上限 ${req.timeoutMs} ms）`,
            durationMs: Math.round(performance.now() - started),
            memoryDeltas: [],
            nextMemory: structuredClone(req.memory),
          }),
        Math.max(req.timeoutMs + 2500, 4000),
      )
      worker.onmessage = ({ data }: MessageEvent<JsExecResult>) => finish(data)
      worker.onerror = () =>
        finish({
          ok: false,
          logs: [],
          error: 'QuickJS Worker 运行异常',
          durationMs: Math.round(performance.now() - started),
          memoryDeltas: [],
          nextMemory: structuredClone(req.memory),
        })
      worker.postMessage(req)
    })
}
