import { QuickJS } from 'quickjs-wasi'
import url from 'quickjs-wasi/quickjs.wasm?url'
import type { Value } from '../../../../packages/engine/blackbox/puzzles.ts'

// Only the program and individual inputs enter QuickJS. No host functions, answers or page state.
self.onmessage = async ({ data }: { data: { solution: string; inputs: Value[] } }) => {
  try {
    const wasm = await (await fetch(url)).arrayBuffer()
    const deadline = performance.now() + 1000
    const vm = await QuickJS.create({
      wasm,
      memoryLimit: 8 * 1024 * 1024,
      interruptHandler: () => performance.now() > deadline,
    })
    try {
      vm.evalCode(data.solution).dispose()
      const outputs: string[] = []
      for (const x of data.inputs) {
        const handle = vm.evalCode('JSON.stringify(solve(' + JSON.stringify(x) + '))')
        try {
          const json = handle.toString()
          if (json.length > 2048) throw new Error()
          outputs.push(json)
        } finally {
          handle.dispose()
        }
      }
      self.postMessage({ outputs })
    } catch {
      self.postMessage({
        error:
          performance.now() > deadline
            ? '程序执行超时'
            : '程序执行失败，请检查语法、solve 函数与返回值',
      })
    } finally {
      vm.dispose()
    }
  } catch {
    self.postMessage({ error: '无法加载 QuickJS 运行环境' })
  }
}
