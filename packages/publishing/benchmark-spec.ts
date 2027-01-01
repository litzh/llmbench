import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { slug, digest, ensure } from '@llmbench/common'
import { POKER_TASK_VERSION } from '@llmbench/poker/suite'
import { yaml } from './files.ts'

export const desc = z.string().trim().min(1)
const metricColumn = z.strictObject({
  key: slug,
  label: desc,
  unit: z.string().trim().max(20).optional(),
  format: z.enum(['number', 'percent', 'duration']).default('number'),
})
const metricsSpec = z
  .strictObject({
    primary: slug,
    order: z.enum(['desc', 'asc']).default('desc'),
    columns: z.array(metricColumn).min(1),
  })
  .refine(
    (m) => m.columns.some((c) => c.key === m.primary),
    'metrics.primary 必须包含在 columns 中',
  )
export type MetricsSpec = z.infer<typeof metricsSpec>
export const metricsResult = z.strictObject({
  metrics: z.record(z.string().min(1), z.number().finite()),
  items: z
    .array(
      z.strictObject({
        id: desc,
        title: desc.optional(),
        status: desc.optional(),
        score: z.number().finite().optional(),
        note: z.string().optional(),
      }),
    )
    .optional(),
})
export type MetricsResult = z.infer<typeof metricsResult>

const config = z.strictObject({
  id: slug,
  title: desc,
  description: z.string().default(''),
  topic: slug,
  category: z.enum(['formal', 'fun']),
  version: z.number().int().positive().default(1),
  execution: z.enum(['browser', 'external']),
  scoring: z.enum([
    'manual',
    'exact',
    'mrbench',
    'switchmaze',
    'poker-rogue',
    'poker-challenge',
    'switchrun',
    'blackbox',
    'strudel-ear',
    'metrics',
  ]),
  output: z.enum(['html', 'text', 'json']).default('text'),
  metrics: metricsSpec.optional(),
  images: z
    .array(
      z.strictObject({
        file: z.string().regex(/^[a-z0-9-]+\.png$/),
        title: desc,
      }),
    )
    .min(1)
    .optional(),
  sources: z.array(z.strictObject({ title: desc, url: z.url({ protocol: /^https$/ }) })).optional(),
  dataset: z.strictObject({ id: slug, hash: digest.optional() }).optional(),
  suites: z
    .record(
      slug,
      z.strictObject({
        title: desc,
        ability: z.array(slug).optional(),
        variant: slug.optional(),
        ids: z.array(slug).optional(),
        tag: slug.optional(),
        modality: z.enum(['png', 'dsl', 'both']).optional(),
      }),
    )
    .optional(),
})
export type Spec = z.infer<typeof config>

export function readBenchmarkSpec(folder: string, id: string): Spec {
  const spec = config.parse(yaml(join(folder, 'benchmark.yaml')))
  ensure(id === spec.id, '目录应与评测 ID 一致')
  if (spec.scoring === 'poker-rogue')
    ensure(spec.version === POKER_TASK_VERSION, '任务包与评测目录版本不一致')
  ensure(
    spec.scoring === 'poker-rogue' ||
      spec.scoring === 'switchrun' ||
      spec.scoring === 'strudel-ear' ||
      spec.scoring === 'metrics'
      ? spec.execution === 'external' && spec.output === 'json'
      : spec.scoring === 'manual'
        ? spec.execution === 'external' && spec.output === 'html'
        : spec.execution === 'browser' &&
          spec.output ===
            (spec.scoring === 'blackbox' || spec.scoring === 'poker-challenge' ? 'json' : 'text'),
    '执行方式与输出类型不符',
  )
  ensure(
    spec.scoring === 'metrics' ? !!spec.metrics : !spec.metrics,
    'metrics 配置仅用于通用指标评测',
  )
  if (spec.scoring === 'switchmaze')
    ensure(id === 'switchmaze' && spec.dataset && spec.suites?.all, '缺少 Switch Maze 题库或题组')
  else ensure(spec.scoring === 'mrbench' || (!spec.dataset && !spec.suites), '手写题自动生成 all 题组')
  return spec
}

// The administrative catalog remains usable while a different benchmark is being
// edited. Publication still calls readBenchmarkSpec directly and fails on any error.
export function readBenchmarkDirectory(folder: string) {
  const benchmarks: Spec[] = []
  const issues: string[] = []
  if (existsSync(folder)) {
    for (const id of readdirSync(folder).sort()) {
      if (id.startsWith('.') || !existsSync(join(folder, id, 'benchmark.yaml'))) continue
      try {
        benchmarks.push(readBenchmarkSpec(join(folder, id), id))
      } catch {
        issues.push(id + '/benchmark.yaml 无法读取或配置无效')
      }
    }
  }
  return { benchmarks, issues }
}
export const htmlOptions = (benchmarks: Spec[]) =>
  benchmarks
    .filter((b) => b.scoring === 'manual' && b.output === 'html')
    .map(({ id, title }) => ({ id, title }))
