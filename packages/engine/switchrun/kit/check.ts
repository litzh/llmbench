import { readSolver, run } from './client.ts'

try {
  const [path, ...extra] = process.argv.slice(2)
  if (!path || extra.length) throw Error('用法：node check.ts submission/solver.ts')
  const sample = {
    version: '0.2.1',
    name: '离线接口检查',
    rows: [
      ...Array(7).fill('................'),
      '.S............G.',
      '################',
      '################',
    ],
  }
  const result = await run(readSolver(path), sample)
  const valid = result.status === 'ok' || result.status === 'unsolved'
  if (!valid) process.exitCode = 1
  console.log(JSON.stringify({ valid, ...result }))
} catch (error) {
  console.error(JSON.stringify({ valid: false, error: (error as Error).message }))
  process.exitCode = 1
}
