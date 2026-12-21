import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { parse } from 'yaml'
import { z } from 'zod'
import { ensure, slug, type Bank } from '../engine/types.ts'
import { VERSION } from '../engine/switchrun/game.ts'
import { kitFiles } from '../engine/switchrun/kit.ts'
import { designerKitFiles } from '../engine/switchrun/designer-kit.ts'
import { developmentDeck, publicPrograms } from '../engine/switchrun/development.ts'
import { baselineIds, pace } from '../engine/switchrun/arena.ts'
import { parseResults, standings, type Pool, type Results } from '../engine/switchrun/league.ts'
import { certify } from '../engine/switchrun/publish.ts'
import type { Replay } from '../engine/switchrun/judge.ts'

export function archiveTask(files = kitFiles()) {
  // fflate writes local calendar fields to DOS timestamps. Pin local midnight in every TZ.
  return zipSync(
    Object.fromEntries(Object.entries(files).map(([key, text]) => [key, strToU8(text)])),
    { level: 6, mtime: new Date(2000, 0, 1) },
  )
}

// A frozen set is independent of later additions to the development deck.
// Only the count of private maps can be checked from the published results.
const mapSetsSchema = z.record(
  slug,
  z.strictObject({
    public: z
      .record(z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/), z.string().regex(/^[a-f0-9]{16}$/))
      .refine((maps) => Object.keys(maps).length > 0, '评测集需包含公开地图'),
    privateCount: z.int().positive(),
  }),
)

function checkMapSet(results: Results, sets: z.infer<typeof mapSetsSchema>, version: string) {
  ensure(Object.hasOwn(sets, version), '未登记的 SwitchRun 评测集 ' + version)
  const expected = sets[version]
  const ids = new Set(results.maps.filter((m) => m.pool === 'public').map((m) => m.id))
  const required = Object.keys(expected.public)
  ensure(
    ids.size === required.length && required.every((id) => ids.has(id)),
    '公开地图必须与评测集 ' + version + ' 完全一致',
  )
  ensure(
    results.maps.length - ids.size === expected.privateCount,
    '保密地图数量应为 ' + expected.privateCount + '（评测集 ' + version + '）',
  )
  return expected
}

export function compileSwitchRun(folder: string, out: string) {
  const manifest = join(folder, 'map-sets.json')
  ensure(lstatSync(manifest).isFile(), '评测集清单需为普通文件')
  const mapSets = mapSetsSchema.parse(JSON.parse(readFileSync(manifest, 'utf8')))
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
  const stat = lstatSync(snapshot, { throwIfNoEntry: false })
  let baselineMapSet: string | undefined
  if (stat) {
    ensure(stat.isFile(), '基准成绩 results.json 需为普通文件')
    const report = parseResults(JSON.parse(readFileSync(snapshot, 'utf8')))
    const config = join(folder, 'baselines.yaml')
    const metadata = lstatSync(config, { throwIfNoEntry: false })
    if (metadata) {
      ensure(metadata.isFile(), '内置基准 baselines.yaml 需为普通文件')
      baselineMapSet = z
        .strictObject({ map_set: slug })
        .parse(parse(readFileSync(config, 'utf8'))).map_set
      const expected = checkMapSet(report, mapSets, baselineMapSet)
      ensure(
        Object.entries(expected.public).every(([id, mapId]) =>
          examples.some((m) => m.id === id && m.mapId === mapId),
        ),
        '内置基准的公开地图已更新或下线',
      )
      ensure(
        report.solvers.length === baselineIds.length &&
          baselineIds.every((id) => report.solvers.some((s) => s.pool === 'public' && s.id === id)),
        '内置基准只能包含三个内置求解器',
      )
    } else {
      ensure(
        report.maps.every((m) => m.pool === 'public' && examples.some((e) => e.id === m.id)) &&
          report.solvers.every((s) => s.pool === 'public' && solvers.includes(s.id)),
        '未指定评测集时只接受已登记的公开地图和公开求解器',
      )
    }
    writeFileSync(join(out, 'results.json'), JSON.stringify(report, null, 2) + '\n')
  }
  return {
    bank,
    info: { version: VERSION, examples, solvers, published: !!stat, mapSets, baselineMapSet },
  }
}

export type SwitchRunData = ReturnType<typeof compileSwitchRun>

function compileReplays(folder: string, results: Results, expected: Record<string, string>) {
  const file = join(folder, 'replays.json')
  if (!lstatSync(file, { throwIfNoEntry: false })) return []
  const entries = z.record(z.string(), z.unknown()).parse(JSON.parse(readFileSync(file, 'utf8')))
  const deck = developmentDeck(join(folder, '../..'))
  const duration = (proof: Replay) => proof.moves.reduce((sum, [frames]) => sum + frames, 0)
  return Object.entries(entries).map(([id, input]) => {
    const game = results.maps.find((m) => m.pool === 'public' && m.id === id)?.games[0]
    ensure(game?.status === 'ok', '只能收录已通关公开图的回放')
    const card = deck.find((c) => c.id === id)
    ensure(card && card.author.mapId === expected[id], '回放地图已更新或下线 ' + id)
    // Require a versioned proof, not a bare move list. Re-simulate and publish only canonical moves.
    ensure(input && typeof input === 'object' && !Array.isArray(input), '回放需绑定地图和版本')
    const { proof } = certify(card.map, input)
    const frames = duration(proof)
    ensure(pace(duration(card.author), frames) === game.points, '回放与速度分不符 ' + id)
    return { id, frames, proof }
  })
}

// A submission contains just one frozen solver. Never run it or read a private
// report when building the site. The public baseline snapshot is independent.
export function compileSwitchRunSubmission(folder: string, info: SwitchRunData['info']) {
  ensure(
    lstatSync(folder).isDirectory() &&
      readdirSync(folder, { withFileTypes: true }).every(
        (file) =>
          file.isFile() &&
          ['run.yaml', 'results.json', 'replays.json', 'review.md', '.DS_Store'].includes(file.name),
      ),
    'SwitchRun 提交目录仅允许 run.yaml、脱敏 results.json、公开 replays.json 和 review.md 普通文件',
  )
  const { map_set: mapSet, ...metadata } = z
    .object({ map_set: slug })
    .passthrough()
    .parse(parse(readFileSync(join(folder, 'run.yaml'), 'utf8')))
  const results = parseResults(JSON.parse(readFileSync(join(folder, 'results.json'), 'utf8')))
  const [solver] = results.solvers
  ensure(
    results.solvers.length === 1 &&
      solver.pool === 'public' &&
      !baselineIds.some((id) => id === solver.id),
    '正式提交只能包含一个具名参评求解器',
  )
  const expected = checkMapSet(results, info.mapSets, mapSet)
  function summarize(pool: Pool) {
    const [row] = standings(results, pool)
    ensure(row, '正式提交需同时包含保密图和公开图成绩')
    return { solved: row.solved, total: row.total, score: row.score }
  }
  const replays = compileReplays(folder, results, expected.public)
  return {
    metadata,
    results,
    replays,
    summary: {
      mapSet,
      private: summarize('private'),
      public: summarize('public'),
      ...(replays.length && { replays: replays.map(({ id, frames }) => ({ id, frames })) }),
    },
  }
}

export type SwitchRunSummary = ReturnType<typeof compileSwitchRunSubmission>['summary']
