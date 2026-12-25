import { runSandboxWorker } from './sandbox.ts'
import type { JsSandboxExecutor } from './types.ts'

export function createBrowserSandbox(): JsSandboxExecutor {
  return (req, signal) =>
    runSandboxWorker(req, signal, (finish, fail) => {
      const worker = new Worker(new URL('./sandbox.worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = ({ data }) => finish(data)
      worker.onmessageerror = fail
      worker.onerror = fail
      try {
        worker.postMessage(req)
      } catch {
        fail()
      }
      return () => worker.terminate()
    })
}
