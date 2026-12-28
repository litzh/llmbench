import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { generate } from 'rotation/generator'
import { generateProjections } from 'rotation/diagnostic'
import { ensure, sha, slug } from '@llmbench/common'
import type { Bank } from '@llmbench/engine/types'
import type { Spec } from './benchmark-spec.ts'
import { repository } from './paths.ts'
import { read, text, write, yaml } from './files.ts'

export async function compileMRBench(folder: string, spec: Spec, out: string, generated: string) {
  ensure(spec.dataset && spec.suites, '缺少题库或题组')
  const cfg = z
    .strictObject({
      seed: z.number().int().min(0).max(4294967295),
      groups: z.number().int().min(1).max(100),
      format: z.enum(['legacy', 'projection']).default('legacy'),
    })
    .parse(yaml(join(folder, 'datasets', spec.dataset.id, 'config.yaml')))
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
  const wanted = spec.dataset.hash
  mkdirSync(join(out, 'images'), { recursive: true })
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
