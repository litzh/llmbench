import { readFileSync } from 'node:fs'
import { getSolverFiles } from 'switch/run/resources'

export const jsonFile = (value: unknown) => JSON.stringify(value, null, 2) + '\n'
export const manifest = jsonFile({ private: true, type: 'module', engines: { node: '>=24' } })

// Both the site and the local service ship this same allowlist. No simulator,
// examples with solutions, workspace files or credentials may reach a solver.
export function kitFiles(): Record<string, string> {
  const read = (name: string) => readFileSync(new URL('kit/' + name, import.meta.url), 'utf8')
  const files: Record<string, string> = {
    'package.json': manifest,
    'TASK.md': read('TASK.md'),
    'API.md': read('API.md'),
    'submission/': '',
  }
  const resources = getSolverFiles()
  for (const name of [
    'RULES.md',
    'types.ts',
    'examples/solver.ts',
    'execute.ts',
    'client.ts',
    'runner-worker.mjs',
  ]) {
    if (!resources[name]) throw new Error('Switch 求解器分发资源缺失 ' + name)
    files[name] = resources[name]
  }
  for (const name of ['check.ts', 'test.ts']) {
    files[name] = read(name)
      .replace(/^(import type .*) from 'switch\/run\/runner'$/gm, "$1 from './types.ts'")
      .replaceAll("from 'switch/run/runner'", "from './client.ts'")
  }
  return files
}
