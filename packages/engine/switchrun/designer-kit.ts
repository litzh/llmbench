import { readFileSync } from 'node:fs'
import { baselineIds, layoutKey } from './arena.ts'
import { developmentDeck } from './development.ts'
import { jsonFile } from './kit.ts'

// The creator may use the simulator and the three built-in baselines. Never
// copy a workspace, public submissions, reference solutions or the private pool.
export function designerKitFiles(folder?: string): Record<string, string> {
  const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
  const guide = (file: string) =>
    read('designer/' + file).replaceAll('](../kit/RULES.md)', '](RULES.md)')
  const files: Record<string, string> = {
    'package.json': jsonFile({ private: true, type: 'module', engines: { node: '>=24' } }),
    'TASK.md': guide('TASK.md'),
    'SDK.md': guide('SDK.md'),
    'RULES.md': read('kit/RULES.md'),
    'public-layouts.json': jsonFile(
      developmentDeck(folder).map(({ id, map }) => [id, layoutKey(map)]),
    ),
    'submission/': '',
  }
  for (const file of [
    'sdk.ts',
    'game.ts',
    'judge.ts',
    'check.ts',
    'publish.ts',
    'arena.ts',
    'runner.ts',
    'runner-worker.mjs',
    'kit/execute.ts',
    'kit/types.ts',
    ...baselineIds.map((id) => 'benchmarks/' + id + '.ts'),
  ])
    files[file] = read(file)
  // Place the designer tools beside sdk.ts in the extracted package.
  for (const file of ['example.ts', 'calibrate.ts', 'folders.ts'])
    files[file] = read('designer/' + file).replaceAll("from '../", "from './")
  return files
}
