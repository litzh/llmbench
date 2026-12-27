import { readFileSync } from 'node:fs'
import { getDesignerFiles } from 'switch/run/resources'
import { layoutKey } from './arena.ts'
import { developmentDeck } from './development.ts'
import { jsonFile, manifest } from './kit.ts'

// Switch supplies the standalone SDK. Only LLMBench's own policy modules need
// their imports redirected from the public package to the offline equivalents.
export function designerKitFiles(folder?: string): Record<string, string> {
  const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
  const files: Record<string, string> = {
    ...getDesignerFiles(),
    'package.json': manifest,
    'TASK.md': read('designer/TASK.md'),
    'public-layouts.json': jsonFile(
      developmentDeck(folder).map(({ id, map }) => [id, layoutKey(map)]),
    ),
    'submission/': '',
  }
  for (const name of ['arena.ts', 'designer/calibrate.ts', 'designer/folders.ts']) {
    files[name.replace('designer/', '')] = read(name)
      .replaceAll("from '../arena.ts'", "from './arena.ts'")
      .replaceAll(/from 'switch\/run\/([a-z]+)'/g, "from './$1.ts'")
  }
  return files
}
