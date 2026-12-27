import { parseArgs } from 'node:util'
import { readSolver, run } from 'switch/run/runner'

try {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { debug: { type: 'boolean' } },
  })
  if (!positionals[0] || positionals.length !== 1)
    throw Error('用法：node check.ts submission/solver.ts [--debug]')
  const sample = {
    version: '0.1.0',
    name: '离线接口检查',
    rows: [
      ...Array(7).fill('................'),
      '.S............G.',
      '################',
      '################',
    ],
  }
  const result = await run(readSolver(positionals[0]), sample, values.debug)
  const valid = result.status === 'ok' || result.status === 'unsolved'
  if (!valid) process.exitCode = 1
  const message = valid ? '接口检查通过，尚未验证通关。请用 node test.ts 试跑公开图。' : undefined
  console.log(JSON.stringify({ valid, message, ...result }))
} catch (error) {
  console.error(JSON.stringify({ valid: false, error: (error as Error).message }))
  process.exitCode = 1
}
