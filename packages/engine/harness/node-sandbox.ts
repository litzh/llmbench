import { readFile } from 'node:fs/promises'
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads'
import { executeQuickJS, runSandboxWorker } from './sandbox.ts'
import type { JsExecRequest, JsSandboxExecutor } from './types.ts'

// Run the VM off the event loop so cancellation can interrupt a CPU-bound script.
if (!isMainThread && parentPort && workerData?.harnessQuickJS === true) {
  const { QuickJS } = await import('quickjs-wasi')
  const req: JsExecRequest = workerData.request
  parentPort.postMessage(
    await executeQuickJS(req, QuickJS, () =>
      readFile(new URL(import.meta.resolve('quickjs-wasi/quickjs.wasm'))),
    ),
  )
}

export function createNodeSandbox(): JsSandboxExecutor {
  return (req, signal) =>
    runSandboxWorker(req, signal, (finish, fail) => {
      const worker = new Worker(new URL(import.meta.url), {
        workerData: { harnessQuickJS: true, request: req },
        execArgv: [],
      })
      worker.once('message', finish)
      worker.once('messageerror', fail)
      worker.once('error', fail)
      worker.once('exit', fail)
      return () => {
        void worker.terminate()
      }
    })
}
