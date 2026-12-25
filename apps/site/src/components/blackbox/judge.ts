import type { Example } from '@llmbench/blackbox/puzzles'
import { correct, type Check } from '@llmbench/blackbox/protocol'

export function checkCode(hidden: Example[], solution: string, signal: AbortSignal) {
  return new Promise<Check>((resolve) => {
    let worker: Worker
    try {
      worker = new Worker(new URL('./judge.worker.ts', import.meta.url), { type: 'module' })
    } catch {
      resolve({ passed: 0, error: '无法启动复测线程' })
      return
    }
    function finish(check: Check) {
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
      worker.terminate()
      resolve(check)
    }
    const stop = () => finish({ passed: 0, error: '复测已停止' })
    const timer = setTimeout(() => finish({ passed: 0, error: '复测超时' }), 8000)
    if (signal.aborted) return stop()
    signal.addEventListener('abort', stop, { once: true })
    worker.onerror = () => finish({ passed: 0, error: '复测线程异常' })
    worker.onmessage = ({ data }) => {
      if (data.error) return finish({ passed: 0, error: data.error })
      const passed = hidden.filter((t, i) => {
        try {
          return correct(JSON.parse(data.outputs[i]), t.output)
        } catch {
          return false
        }
      }).length
      finish({ passed })
    }
    worker.postMessage({ solution, inputs: hidden.map((t) => t.input) })
  })
}
