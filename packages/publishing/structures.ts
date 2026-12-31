import { existsSync, lstatSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { stringify } from 'yaml'
import { compileFamily, createPaperRenderer, modes, tasks, type Task } from 'rotation/family'
import { shape } from 'rotation/geometry'
import { grade } from 'rotation/grading'
import { ensure, sha } from '@llmbench/common'
import type { Bank } from '@llmbench/engine/types'
import { questionId } from '@llmbench/questions'
import { questionSourceSchema } from '@llmbench/catalog'
import { write, read } from './files.ts'

export const structureProject = 'mrbench-structures'
const dataset = 'structures-v1'
const names = { original: '双视图', png: '投影线稿', dsl: '投影坐标', both: '线稿 + 坐标' }

// Cache by the complete source bytes. Preserve block order for seeded markings and VoxLang.
function prepare(text: string) {
  const family = compileFamily(JSON.parse(text))
  const render = createPaperRenderer(family.source.cameras)
  return { family, render, text, geometry: shape(Object.values(family.source.blocks)) }
}
const cache = new Map<string, ReturnType<typeof prepare>>()
export function structureSource(text: string) {
  ensure(text.length <= 1_000_000, '结构文件过大')
  let prepared = cache.get(text)
  if (!prepared) {
    prepared = prepare(text)
    if (cache.size >= 32) cache.delete(cache.keys().next().value!)
    cache.set(text, prepared)
  }
  return prepared
}

export function structureIds(content: string) {
  const dir = join(content, 'questions')
  if (!existsSync(dir)) return []
  ensure(!lstatSync(dir).isSymbolicLink(), '题库不允许符号链接')
  return readdirSync(dir)
    .filter((id) => existsSync(join(dir, id, 'structure.json')))
    .map((id) => questionId.parse(id))
    .sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)))
}

export function registerStructure(seen: Map<string, string>, geometry: string, id: string) {
  ensure(!seen.has(geometry), id + ' 与 ' + seen.get(geometry) + ' 是相同结构，请在原题上编辑')
  seen.set(geometry, id)
}
export function readStructure(content: string, id: string) {
  const dir = join(content, 'questions', questionId.parse(id))
  const path = join(dir, 'structure.json')
  ensure(
    !lstatSync(dir).isSymbolicLink() && !lstatSync(path).isSymbolicLink(),
    '题库不允许符号链接',
  )
  ensure(!existsSync(join(dir, 'question.yaml')), '同一题号不能有两份来源')
  return structureSource(readFileSync(path, 'utf8'))
}

// The generic Harness consumes the same combined paper as the model test page.
// Materialize its static interface in memory so answers and PNGs cannot drift.
export function structureFiles(id: string, prepared: ReturnType<typeof structureSource>) {
  const {
    family: { source: f, papers },
    render,
  } = prepared
  const { prompt, png } = render(papers[0], 'original')
  const expected = papers[0].key.fields!
  const image = 'assets/structure.png'
  const spec = {
    id,
    version: f.revision,
    title: f.title,
    type: 'static',
    tags: [...new Set(['MRBench', ...f.tags])],
    difficulty: f.difficulty,
    source: [structureProject, dataset, id.toLowerCase()].join('/'),
    prompt: 'prompt.md',
    assets: [{ path: image, type: 'image', delivery: 'model' }],
    answer: {
      type: 'object',
      properties: {
        count: { type: 'integer' },
        bends: { type: 'integer' },
        match: { type: 'choice', options: ['A', 'B', 'C', 'D'] },
      },
    },
    grading: { type: 'composite' },
  }
  return {
    structure: prepared.text,
    geometry: prepared.geometry,
    definition: questionSourceSchema.parse(spec),
    source: stringify(spec),
    prompt,
    grading: stringify({ expected }),
    fixtures: stringify({
      cases: [
        { answer: expected, score: 3 },
        { answer: { ...expected, count: -1 }, score: 2 },
        { answer: {}, valid: false },
      ],
    }),
    read: (path: string) => {
      ensure(path === image, '结构题附件不存在')
      return Buffer.from(png!)
    },
  }
}

export async function compileStructures(content: string, out: string) {
  const bank: Bank = { questions: [], keys: {} }
  const seen = new Map<string, string>()
  mkdirSync(join(out, 'images'), { recursive: true })
  for (const id of structureIds(content)) {
    const {
      family: { source, papers, choices },
      render,
      geometry,
    } = readStructure(content, id)
    registerStructure(seen, geometry, id)
    const pairId = id.toLowerCase()
    write(join(out, 'review', pairId + '.json'), {
      source,
      choices: choices.map(({ label, edits, pose }) => ({ label, edits, pose })),
    })
    for (const paper of papers) {
      ensure(grade(paper.key, paper.key.answer).correct, id + ' 参考答案不能通过评分')
      for (const mode of modes) {
        const variant = paper.task + '-' + mode
        const internal = variant === 'combined-original' ? pairId : pairId + '-' + variant
        const { prompt, png } = render(paper, mode)
        const image = 'images/' + internal + '.png'
        if (png) writeFileSync(join(out, image), png)
        bank.questions.push({
          id: internal,
          pairId,
          title: id + ' ' + source.title,
          difficulty: 'Lv.' + source.difficulty,
          tags: source.tags,
          type:
            paper.task === 'reconstruct'
              ? 'reconstruct'
              : paper.key.labels
                ? paper.key.labels.length === 2
                  ? 'binary'
                  : 'choice'
                : paper.key.fields
                  ? 'composite'
                  : 'text',
          ability: paper.task,
          variant,
          modality: mode === 'original' ? 'png' : mode,
          prompt,
          ...(png && { image, imageHash: await sha(png) }),
        })
        bank.keys[internal] = paper.key
      }
    }
  }
  const archive = join(content, 'benchmarks', structureProject, 'archive.json')
  if (existsSync(archive)) write(join(out, 'archive.json'), read(archive))
  return bank
}

// A suite identifies a delivery condition. It never allocates another global question number.
export async function structureSuites(bank: Bank) {
  const suites = []
  for (const [task, title] of Object.entries(tasks) as [Task, string][])
    for (const mode of modes) {
      const id = task + '-' + mode
      if (id === 'combined-original') continue
      const ids = bank.questions.filter((q) => q.variant === id).map((q) => q.id)
      if (ids.length)
        suites.push({
          id,
          title: title + ' · ' + names[mode],
          ids,
          hash: await sha(ids),
          modality: mode === 'original' ? ('png' as const) : mode,
        })
    }
  return suites
}
