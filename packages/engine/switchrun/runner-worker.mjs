import { Console } from 'node:console'
import { registerHooks } from 'node:module'
import { text } from 'node:stream/consumers'

// These contract checks are for reviewed local code, not a security sandbox.
const allowed = process.argv[2]
const entry = new URL('./submission/solver.ts', import.meta.url).href
registerHooks({
  resolve(specifier, context, next) {
    if (
      (context.parentURL === import.meta.url && specifier === './submission/solver.ts') ||
      (context.parentURL === entry && specifier === allowed)
    )
      return next(specifier, context)
    throw new Error('求解器必须是独立单文件，不能在运行时导入模块')
  },
})
for (const key of ['fetch', 'WebSocket', 'EventSource'])
  Object.defineProperty(globalThis, key, { value: undefined })
Object.defineProperty(process, 'getBuiltinModule', { value: undefined })
globalThis.console = new Console(process.stderr)

// Keep the reply channel separate from logs. Direct stdout is a contract violation.
const send = process.stdout.write.bind(process.stdout)
let wroteStdout = false
process.stdout.write = (...args) => {
  wroteStdout = true
  return process.stderr.write(...args)
}
// Importing the submission (including top-level code) counts against the budget.
send('!')
const { map, budget } = JSON.parse(await text(process.stdin))
const { solve } = await import('./submission/solver.ts')
if (typeof solve !== 'function') throw new Error('solver.ts 需要导出 solve 函数')
const answer = await solve(map, budget)
let reply
try {
  reply = Array.isArray(answer) ? JSON.stringify(answer) : null
} catch {
  // Non-JSON return values are invalid submissions, not execution failures.
  reply = null
}
if (wroteStdout) {
  console.error('请通过 solve 返回按键，勿直接写入标准输出')
  reply = null
}
send((reply ?? 'null') + '\n', () => process.exit(0))
