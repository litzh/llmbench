import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../..')
const read = (file: string) =>
  readFileSync(join(root, 'content/benchmarks/blackbox', file), 'utf8').trim()

// Keep the attachment self-contained. Only the guide and example templates are included.
const guide = read('AUTHORING.md').replace(
  /^运行 `npm run blackbox:kit`.*$/m,
  '文末附有数字和通用 JSON 两份可运行模板。',
)
const template = (title: string, file: string) =>
  ['## ' + title, '', '```ts', read('templates/' + file), '```'].join('\n')
const output = join(root, '.generated', 'BlackBox-Authoring.md')
mkdirSync(join(root, '.generated'), { recursive: true })
writeFileSync(
  output,
  [guide, template('数字模板', 'puzzle.ts'), template('通用 JSON 模板', 'json.ts')].join('\n\n') + '\n',
)
console.log(output)
