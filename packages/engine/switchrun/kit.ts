import { readFileSync } from 'node:fs'
import type { Level } from './game.ts'

export const jsonFile = (value: unknown) => JSON.stringify(value, null, 2) + '\n'

// Both the CLI and the website package only these files. Never copy a working directory.
export function kitFiles(role: 'creator' | 'solver', map?: Level) {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
  const files: Record<string, string> = {
    'package.json': jsonFile({ private: true, type: 'module', engines: { node: '>=24' } }),
    'TASK.md': read('kit/' + role + '.md'),
    'RULES.md': read('kit/RULES.md'),
    'SDK.md': read('kit/SDK.md'),
    'submission/': '',
  }
  for (const file of ['game.ts', 'judge.ts', 'sdk.ts', 'check.ts']) files['sdk/' + file] = read(file)
  if (role === 'creator') files['examples/create.ts'] = read('kit/example.ts.txt')
  else if (map) files['map.json'] = jsonFile(map)
  return files
}
