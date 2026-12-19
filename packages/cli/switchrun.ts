import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { ensure, type Bank } from '../engine/types.ts'
import { VERSION } from '../engine/switchrun/game.ts'
import { kitFiles } from '../engine/switchrun/kit.ts'
import { designerKitFiles } from '../engine/switchrun/designer-kit.ts'
import { developmentDeck, publicPrograms } from '../engine/switchrun/development.ts'
import { baselineIds } from '../engine/switchrun/arena.ts'
import { parseResults, standings, type Pool } from '../engine/switchrun/league.ts'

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
  writeFileSync(join(out, 'designer.zip'), archiveTask(designerKitFiles(folder)))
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

// A submission contains just one frozen solver. Never run it or read a private
// report when building the site. The public baseline snapshot is independent.
export function compileSwitchRunSubmission(folder: string, info: SwitchRunData['info']) {
  ensure(
    readdirSync(folder).every((file) =>
      ['run.yaml', 'results.json', 'review.md', '.DS_Store'].includes(file),
    ),
    'SwitchRun 提交目录仅允许 run.yaml、脱敏 results.json 和公开 review.md',
  )
  const results = parseResults(JSON.parse(readFileSync(join(folder, 'results.json'), 'utf8')))
  const [solver] = results.solvers
  ensure(
    results.solvers.length === 1 &&
      solver.pool === 'public' &&
      !baselineIds.some((id) => id === solver.id),
    '正式提交只能包含一个具名参评求解器',
  )
  const ids = new Set(info.examples.map((map) => map.id))
  ensure(
    results.maps.every((m) => m.pool === 'private' || ids.has(m.id)),
    '正式提交包含未登记的公开地图',
  )
  function summarize(pool: Pool) {
    const [row] = standings(results, pool)
    ensure(row, '正式提交需同时包含保密图和公开图成绩')
    return { solved: row.solved, total: row.total, score: row.score }
  }
  return { results, summary: { private: summarize('private'), public: summarize('public') } }
}

export type SwitchRunSummary = ReturnType<typeof compileSwitchRunSubmission>['summary']
