import { readFileSync } from 'node:fs'

export const jsonFile = (value: unknown) => JSON.stringify(value, null, 2) + '\n'

// CLI and downloadable package share one allowlist. Never copy a workspace or credentials.
export function kitFiles(): Record<string, string> {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
  const files: Record<string, string> = {
    'package.json': jsonFile({ private: true, type: 'module', engines: { node: '>=24' } }),
    'runner-worker.mjs': read('runner-worker.mjs'),
    'submission/': '',
  }
  for (const file of [
    'TASK.md',
    'RULES.md',
    'API.md',
    'types.ts',
    'examples/solver.ts',
    'execute.ts',
    'client.ts',
    'check.ts',
    'test.ts',
  ]) {
    files[file] = read('kit/' + file)
  }
  return files
}
