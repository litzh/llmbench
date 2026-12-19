import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { ensure, slug, type Bank } from '../engine/types.ts'
import { VERSION } from '../engine/switchrun/game.ts'
import { readInput } from '../engine/switchrun/check.ts'
import { certify } from '../engine/switchrun/publish.ts'
import { kitFiles, jsonFile } from '../engine/switchrun/kit.ts'

function archive(files: Record<string, string>) {
  return zipSync(Object.fromEntries(Object.entries(files).map(([key, text]) => [key, strToU8(text)])), {
    level: 6,
    mtime: new Date(2000, 0, 1),
  })
}

export function compileSwitchRun(folder: string, out: string) {
  const source = join(folder, 'examples')
  const bank: Bank = { questions: [], keys: {} }
  const template = kitFiles('solver')
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, 'creator.zip'), archive(kitFiles('creator')))
  writeFileSync(join(out, 'solver-template.json'), jsonFile(template))
  for (const file of ['SDK.md', 'RULES.md']) writeFileSync(join(out, file), template[file])
  const examples = readdirSync(source)
    .filter((f) => !f.startsWith('.'))
    .sort()
    .map((key) => {
      const id = slug.parse(key)
      const path = join(source, id)
      const dest = join(out, 'examples', id)
      const {
        map,
        proof,
        id: mapId,
      } = certify(readInput(join(path, 'map.json')), readInput(join(path, 'author.json')))
      const solver = certify(map, readInput(join(path, 'solver.json')))
      const review = readFileSync(join(path, 'review.md'), 'utf8').trim()
      const code = join(path, 'solver.ts.txt')
      mkdirSync(dest, { recursive: true })
      writeFileSync(join(dest, 'map.json'), jsonFile(map))
      writeFileSync(join(dest, 'author.json'), jsonFile(proof))
      writeFileSync(join(dest, 'solver.json'), jsonFile(solver.proof))
      writeFileSync(join(dest, 'solver.zip'), archive(kitFiles('solver', map)))
      writeFileSync(
        join(dest, 'review.json'),
        jsonFile({ review, code: existsSync(code) ? readFileSync(code, 'utf8') : undefined }),
      )
      bank.questions.push({
        id,
        title: map.name,
        type: 'json',
        prompt: template['TASK.md'] + '\n' + jsonFile(map),
      })
      bank.keys[id] = { answer: '' }
      return { id, name: map.name, mapId }
    })
  ensure(examples.length, 'SwitchRun 需要至少一张可复验的示例地图')
  return { bank, info: { version: VERSION, examples } }
}
