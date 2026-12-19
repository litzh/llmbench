import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { ensure, type Bank } from '../engine/types.ts'
import { VERSION } from '../engine/switchrun/game.ts'
import { kitFiles } from '../engine/switchrun/kit.ts'
import { developmentDeck, publicPrograms } from '../engine/switchrun/development.ts'
import { parseResults } from '../engine/switchrun/league.ts'

export function archiveTask(files = kitFiles()) {
  return zipSync(
    Object.fromEntries(Object.entries(files).map(([key, text]) => [key, strToU8(text)])),
    { level: 6, mtime: new Date(2000, 0, 1) },
  )
}

export function compileSwitchRun(folder: string, out: string) {
  const files = kitFiles()
  const bank: Bank = { questions: [], keys: {} }
  mkdirSync(join(out, 'maps'), { recursive: true })
  writeFileSync(join(out, 'task.zip'), archiveTask(files))
  for (const file of ['TASK.md', 'RULES.md', 'API.md']) writeFileSync(join(out, file), files[file])
  const solvers = Object.keys(publicPrograms(folder))
  const examples = developmentDeck(folder).map(({ id, map, author }) => {
    const body = JSON.stringify(map, null, 2) + '\n'
    writeFileSync(join(out, 'maps', id + '.json'), body)
    bank.questions.push({
      id,
      title: map.name,
      type: 'json',
      prompt: files['TASK.md'] + '\n' + body,
    })
    bank.keys[id] = { answer: '' }
    return {
      id,
      name: map.name,
      mapId: author.mapId,
      width: map.rows[0].length,
      height: map.rows.length,
    }
  })
  // Publishing a snapshot must never execute submitted programs or copy the private report.
  const snapshot = join(folder, 'results.json')
  const published = existsSync(snapshot)
  if (published) {
    const report = parseResults(JSON.parse(readFileSync(snapshot, 'utf8')))
    ensure(
      report.maps.every((m) => m.pool === 'public' && examples.some((e) => e.id === m.id)) &&
        report.solvers.every((s) => s.pool === 'public' && solvers.includes(s.id)),
      '网站演示只接受已登记的公开地图和公开求解器',
    )
    writeFileSync(join(out, 'results.json'), JSON.stringify(report, null, 2) + '\n')
  }
  return { bank, info: { version: VERSION, examples, solvers, published } }
}

export type SwitchRunData = ReturnType<typeof compileSwitchRun>
