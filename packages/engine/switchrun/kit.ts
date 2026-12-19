import { readFileSync } from 'node:fs'
import type { Level } from './game.ts'
import { solverMap, type TestMode } from './publish.ts'

export const jsonFile = (value: unknown) => JSON.stringify(value, null, 2) + '\n'

// Both the CLI and the website package only these files. Never copy a working directory.
export function kitFiles(role: 'creator' | 'solver', map?: Level, mode: TestMode = 'hidden') {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
  const files: Record<string, string> = {
    'package.json': jsonFile({ private: true, type: 'module', engines: { node: '>=24' } }),
    'TASK.md': read('kit/' + role + '.md'),
    'RULES.md': read('kit/RULES.md'),
    'SDK.md': read('kit/SDK.md'),
    'submission/': '',
  }
  for (const file of ['game.ts', 'judge.ts', 'sdk.ts', 'check.ts'])
    files['sdk/' + file] = read(file)
  if (role === 'creator') files['examples/create.ts'] = read('kit/example.ts.txt')
  else {
    const condition =
      mode === 'public'
        ? '公开参考成绩。出题者的通关帧数见 `map.json` 的 `referenceFrames` 字段。'
        : '隐藏参考成绩。题包不提供出题者的通关帧数。'
    files['TASK.md'] += '\n## 测试模式\n\n' + condition + '\n'
    if (map) files['map.json'] = jsonFile(solverMap(map, mode))
  }
  return files
}
