import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { validateFigure } from 'rotation/geometry'
import { grade } from 'rotation/grading'
import { generate } from 'rotation/generator'
import { generateProjections } from 'rotation/diagnostic'
import { ensure, sha, slug } from '@llmbench/common'
import type { Bank, Key } from '@llmbench/engine/types'
import type { Spec } from './benchmark-spec.ts'
import { compileStructures, structureProject } from './structures.ts'
import { repository } from './paths.ts'
import { read, text, write, yaml } from './files.ts'

const authored = z.strictObject({
  code: z.string().regex(/^M[0-9]{2,}$/),
  title: z.string().trim().min(1),
  level: z.int().min(1).max(5),
  ability: z.enum(['count', 'rotation', 'discrimination', 'reconstruct']),
  variant: slug,
  tags: z.array(slug).optional(),
  prompt: z.string().min(1),
  answer: z.string().min(1),
  points: z
    .array(z.tuple([z.int(), z.int(), z.int()]))
    .min(1)
    .optional(),
})

// Keep the exact PNG and wording used during calibration. Only scoring.json gets the key.
async function fixedBank(dir: string, items: z.infer<typeof authored>[], out: string) {
  const bank: Bank = { questions: [], keys: {} }
  const seen = new Set<string>()
  for (const { code, title, level, ability, variant, tags, prompt, answer, points } of items) {
    ensure(!seen.has(code), '题号重复 ' + code)
    seen.add(code)
    const type =
      ability === 'rotation' ? 'binary' : ability === 'reconstruct' ? 'reconstruct' : 'choice'
    ensure(!!points === (type === 'reconstruct'), '重建题与坐标不匹配 ' + code)
    if (points) validateFigure({ points })
    const key: Key = points
      ? { answer, points }
      : { answer, labels: type === 'binary' ? ['YES', 'NO'] : ['A', 'B', 'C', 'D'] }
    ensure(grade(key, answer).correct, '参考答案不能通过评分 ' + code)
    const png = readFileSync(join(dir, code + '.png'))
    const rows = ability === 'rotation' ? 2 : ability === 'discrimination' ? 5 : 1
    ensure(
      png.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' &&
        png.length >= 24 &&
        png.readUInt32BE(16) === 542 &&
        png.readUInt32BE(20) === 10 + rows * 296,
      '题图布局不匹配 ' + code,
    )
    const imageHash = await sha(png)
    const id = (await sha({ prompt, imageHash })).slice(0, 20)
    ensure(!bank.keys[id], '重复题目 ' + code)
    const image = 'images/' + id + '.png'
    writeFileSync(join(out, image), png)
    bank.questions.push({
      id,
      title: code + ' ' + title,
      difficulty: 'Lv.' + level,
      type,
      ability,
      variant,
      ...(tags && { tags }),
      modality: 'png',
      image,
      imageHash,
      prompt,
    })
    bank.keys[id] = key
  }
  return bank
}

export async function compileMRBench(folder: string, spec: Spec, out: string, generated: string) {
  ensure(spec.dataset && spec.suites, '缺少题库或题组')
  if (spec.id === structureProject) return compileStructures(join(folder, '..', '..'), out)
  const dir = join(folder, 'datasets', spec.dataset.id)
  const cfg = z
    .union([
      z.strictObject({
        seed: z.number().int().min(0).max(4294967295),
        groups: z.number().int().min(1).max(100),
        format: z.enum(['legacy', 'projection']).default('legacy'),
      }),
      z.strictObject({ format: z.literal('fixed'), items: z.array(authored).min(1) }),
    ])
    .parse(yaml(join(dir, 'config.yaml')))
  const wanted = spec.dataset.hash
  mkdirSync(join(out, 'images'), { recursive: true })
  if (cfg.format === 'fixed') {
    const bank = await fixedBank(dir, cfg.items, out)
    const actual = await sha(bank)
    ensure(!wanted || wanted === actual, '题库内容发生变化，请新建题库版本。实际摘要 ' + actual)
    return bank
  }
  // The lockfile pins the generator, its rasterizer and compression library.
  const inputs = [
    'packages/publishing/mrbench.ts',
    'packages/publishing/files.ts',
    'packages/common/index.ts',
    'package-lock.json',
  ]
  const cache = join(
    generated,
    'datasets/ts',
    await sha([cfg, ...inputs.map((f) => text(join(repository.root, f)))]),
  )
  async function valid(bank: Bank) {
    if (!wanted || (await sha(bank)) !== wanted) return false
    for (const q of bank.questions) {
      if (q.modality === 'dsl' && !q.image && !q.imageHash) continue
      if (
        q.image !== 'images/' + q.id + '.png' ||
        !slug.safeParse(q.id).success ||
        (await sha(readFileSync(join(cache, q.image)))) !== q.imageHash
      )
        return false
    }
    return true
  }
  if (existsSync(join(cache, 'bank.json'))) {
    try {
      const bank: Bank = read(join(cache, 'bank.json'))
      if (await valid(bank)) {
        for (const q of bank.questions)
          if (q.image) copyFileSync(join(cache, q.image), join(out, q.image))
        return bank
      }
    } catch {
      /* Regenerate an incomplete or corrupt cache. */
    }
  }
  const create = cfg.format === 'projection' ? generateProjections : generate
  const bank = await create(cfg.seed, cfg.groups, (name, bytes) =>
    writeFileSync(join(out, name), bytes),
  )
  const actual = await sha(bank)
  ensure(!wanted || wanted === actual, '题库内容发生变化，请新建题库版本。实际摘要 ' + actual)
  console.log(spec.dataset.id, 'bank hash', actual)
  cpSync(join(out, 'images'), join(cache, 'images'), { recursive: true })
  write(join(cache, 'bank.json'), bank)
  return bank
}
