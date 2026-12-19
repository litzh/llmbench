import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { parse } from 'yaml'
import { z } from 'zod'
import { recordedUsage } from './run.ts'
import { ensure, slug, type Bank } from '../engine/types.ts'
import { compile, VERSION, type Level } from '../engine/switchrun/game.ts'
import { judge } from '../engine/switchrun/judge.ts'
import { readInput } from '../engine/switchrun/check.ts'
import { certify, solverMap } from '../engine/switchrun/publish.ts'
import { kitFiles, jsonFile } from '../engine/switchrun/kit.ts'

const creatorSchema = z.strictObject({
  name: z.string().trim().min(1),
  date: z.iso.date(),
  usage: recordedUsage,
})

function archive(files: Record<string, string>) {
  return zipSync(
    Object.fromEntries(Object.entries(files).map(([key, text]) => [key, strToU8(text)])),
    {
      level: 6,
      mtime: new Date(2000, 0, 1),
    },
  )
}

export function compileSwitchRun(folder: string, out: string) {
  const source = join(folder, 'examples')
  const bank: Bank = { questions: [], keys: {} }
  const maps = new Map<string, Level>()
  const template = kitFiles('solver')
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, 'creator.zip'), archive(kitFiles('creator')))
  writeFileSync(join(out, 'solver-template.json'), jsonFile(template))
  writeFileSync(
    join(out, 'solver-public-template.json'),
    jsonFile(kitFiles('solver', undefined, 'public')),
  )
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
      const creatorFile = join(path, 'creator.yaml')
      const creator = existsSync(creatorFile)
        ? creatorSchema.parse(parse(readFileSync(creatorFile, 'utf8')))
        : undefined
      const solverFile = join(path, 'solver.json')
      const solver = existsSync(solverFile) ? certify(map, readInput(solverFile)) : undefined
      ensure(!maps.has(mapId), '重复的 SwitchRun 地图 ' + mapId)
      maps.set(mapId, map)
      const review = readFileSync(join(path, 'review.md'), 'utf8').trim()
      const code = join(path, 'solver.ts.txt')
      ensure(solver || (creator && !existsSync(code)), id + ' 缺少示例解题者的解法')
      mkdirSync(dest, { recursive: true })
      const hidden = solverMap(map)
      writeFileSync(join(dest, 'map.json'), jsonFile(hidden))
      writeFileSync(join(dest, 'map-public.json'), jsonFile(map))
      writeFileSync(join(dest, 'author.json'), jsonFile(proof))
      if (solver) writeFileSync(join(dest, 'solver.json'), jsonFile(solver.proof))
      writeFileSync(join(dest, 'solver.zip'), archive(kitFiles('solver', map)))
      writeFileSync(join(dest, 'solver-public.zip'), archive(kitFiles('solver', map, 'public')))
      writeFileSync(
        join(dest, 'review.json'),
        jsonFile({ review, code: existsSync(code) ? readFileSync(code, 'utf8') : undefined }),
      )
      bank.questions.push({
        id,
        title: map.name,
        type: 'json',
        prompt: template['TASK.md'] + '\n' + jsonFile(hidden),
      })
      bank.keys[id] = { answer: '' }
      return { id, name: map.name, mapId, creator, solverFrames: solver?.map.referenceFrames }
    })
  ensure(examples.length, 'SwitchRun 需要至少一张可复验的示例地图')
  function scoreSubmission(input: unknown) {
    ensure(
      input && typeof input === 'object' && 'mapId' in input && typeof input.mapId === 'string',
      '公开提交需要绑定地图的 solution.json',
    )
    const map = maps.get(input.mapId)
    ensure(map, '找不到提交对应的 SwitchRun 地图 ' + input.mapId)
    const report = judge(compile(map), input)
    ensure(report.valid && report.finished, 'SwitchRun 解法无效：' + report.error)
    const { frames, jumps, switchActivations } = report
    return { mapId: input.mapId, frames, jumps, switchActivations }
  }
  return { bank, info: { version: VERSION, examples }, scoreSubmission }
}

export type SwitchRunData = ReturnType<typeof compileSwitchRun>
