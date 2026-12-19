import { Console } from 'node:console'
import { registerHooks } from 'node:module'
import { text } from 'node:stream/consumers'

// These contract checks are for reviewed local code, not a security sandbox.
const allowed = process.argv[2]
registerHooks({
  resolve(specifier, context, next) {
    if (
      (context.parentURL === import.meta.url && specifier === './submission/solver.ts') ||
      specifier === allowed
    )
      return next(specifier, context)
    throw new Error('求解器必须是独立单文件，不能在运行时导入模块')
  },
})
for (const key of ['fetch', 'WebSocket', 'EventSource'])
  Object.defineProperty(globalThis, key, { value: undefined })
Object.defineProperty(process, 'getBuiltinModule', { value: undefined })
globalThis.console = new Console(process.stderr)

// Importing the submission (including top-level code) counts against the budget.
process.stdout.write('!')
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
process.stdout.write((reply ?? 'null') + '\n', () => process.exit(0))
