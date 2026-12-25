import { readFileSync } from 'node:fs'
import { json } from 'node:stream/consumers'
import { QuickJS } from 'quickjs-wasi'

// Match the browser judge. Only the submitted function and one input at a time
// enter QuickJS. No expected values or API credentials are sent to this process.
const { solution, inputs } = await json(process.stdin)
const wasm = readFileSync(new URL(import.meta.resolve('quickjs-wasi/quickjs.wasm')))
const deadline = performance.now() + 1000
const vm = await QuickJS.create({
  wasm,
  memoryLimit: 8 * 1024 * 1024,
  interruptHandler: () => performance.now() > deadline,
})
try {
  const outputs = []
  vm.evalCode(solution).dispose()
  for (const x of inputs) {
    const handle = vm.evalCode('JSON.stringify(solve(' + JSON.stringify(x) + '))')
    try {
      const value = handle.toString()
      if (value.length > 2048 || performance.now() > deadline) throw Error()
      outputs.push(value)
    } finally {
      handle.dispose()
    }
  }
  process.stdout.write(JSON.stringify({ outputs }))
} catch {
  // Thrown messages and stack traces can include the hidden input.
  process.stdout.write(
    JSON.stringify({ error: performance.now() > deadline ? 'timeout' : 'invalid' }),
  )
} finally {
  vm.dispose()
}
