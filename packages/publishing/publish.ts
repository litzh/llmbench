import {
  lstatSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { parse, stringify } from 'yaml'
import { repository, repositoryPaths } from './paths.ts'
import { listRegisteredModels, resolveModel } from './models.ts'
import { withBuildLock } from './lock.ts'
import { parseRun, runId, type Execution, type JudgeMeta, type RecordedUsage } from './run.ts'
import { stageRunArtifacts, type RunArtifacts } from './run-artifacts.ts'
import { latestSwitchRunMapSet } from './switchrun-formal.ts'
import { archiveSolver } from './switchrun-archive.ts'
import { ensure, slug } from '@llmbench/common'
export { evaluatePoker, pickPokerHighlightSeeds } from './poker-formal.ts'
export { evaluateSwitchRun, latestSwitchRunMapSet } from './switchrun-formal.ts'

export {
  listRegisteredModels,
  registerModel,
  resolveModel,
  slugify,
  type ModelEntry,
} from './models.ts'
const defaultRoot = repository.root

export function suggestRunId(opts: {
  model: string
  effort?: string
  tool?: string
  scope?: string
}) {
  return runId.parse(
    [opts.model, opts.effort, opts.tool, opts.scope]
      .filter(Boolean)
      .join('-')
      .toLowerCase()
      .replace(/[^a-z0-9.]+/g, '-')
      .replace(/[.-]{2,}/g, '-')
      .replace(/^[.-]+/, '')
      .slice(0, 100)
      .replace(/[.-]+$/, ''),
  )
}

export interface PublishOptions extends RunArtifacts {
  benchmark: string
  id: string
  model: string
  registerModel?: boolean
  modelId?: string
  date?: string
  tool?: string
  effort?: string
  usage?: Partial<RecordedUsage>
  execution?: Partial<Execution>
  judge?: JudgeMeta
  additionalPrompts?: (string | { title?: string; text?: string; file?: string })[]
  review?: string
  // Behavior
  overwrite?: boolean
  repoRoot?: string
}

export async function publishRun(opts: PublishOptions) {
  const repoRoot = resolve(opts.repoRoot ?? defaultRoot)
  return withBuildLock(repoRoot, async (rebuild) => {
    const contentDir = repositoryPaths(repoRoot).content
    const benchId = slug.parse(opts.benchmark)
    const id = runId.parse(opts.id)
    const benchDir = join(contentDir, 'benchmarks', benchId)
    ensure(existsSync(join(benchDir, 'benchmark.yaml')), '找不到评测项目 ' + benchId)
    const spec = parse(readFileSync(join(benchDir, 'benchmark.yaml'), 'utf8')) as {
      execution: 'browser' | 'external'
      scoring: string
    }
    const ref = opts.model.trim()
    const registered = listRegisteredModels(repoRoot).find((m) => m.id === ref || m.name === ref)
    const date = opts.date ?? new Date().toISOString().slice(0, 10)
    const dest = join(benchDir, 'runs', id)
    const old = lstatSync(dest, { throwIfNoEntry: false })
    if (old) ensure(old.isDirectory() && opts.overwrite === true, '实验 ID 已存在：' + dest)
    const parent = dirname(dest)
    const nonce = crypto.randomUUID()
    const stage = join(parent, '.stage-' + nonce)
    const backup = join(parent, '.backup-' + nonce)
    let newModelFile: string | undefined
    let newArchive: string | undefined
    let archived: ReturnType<typeof archiveSolver> | undefined
    let installed = false
    try {
      const model =
        registered ??
        resolveModel(ref, { register: opts.registerModel, modelId: opts.modelId }, repoRoot)
      if (!registered) newModelFile = join(contentDir, 'models', model.id + '.yaml')
      const runMeta: Record<string, unknown> = {
        model: model.name,
        date,
      }
      if (opts.datasetHash) runMeta.dataset_hash = opts.datasetHash
      if (opts.tool) runMeta.tool = opts.tool
      if (opts.effort) runMeta.effort = opts.effort
      if (opts.usage && Object.values(opts.usage).some((v) => v !== undefined))
        runMeta.usage = opts.usage
      if (opts.execution && Object.values(opts.execution).some((v) => v !== undefined))
        runMeta.execution = opts.execution
      if (opts.judge) runMeta.judge = opts.judge
      if (opts.additionalPrompts?.length) runMeta.additional_prompts = opts.additionalPrompts

      // Validate run.yaml shape early (strip switchrun-only map_set before parseRun)
      parseRun(runMeta, spec.execution === 'external')

      if (spec.scoring === 'switchrun') {
        runMeta.map_set = opts.mapSet ?? latestSwitchRunMapSet(repoRoot)
      }

      mkdirSync(stage, { recursive: true })
      writeFileSync(join(stage, 'run.yaml'), stringify(runMeta))

      stageRunArtifacts(spec.scoring, stage, id, opts)

      if (opts.review?.trim()) {
        writeFileSync(join(stage, 'review.md'), opts.review.trim() + '\n')
      }

      if (old) renameSync(dest, backup)
      renameSync(stage, dest)
      installed = true

      if (spec.scoring === 'switchrun') {
        ensure(opts.matchDir && opts.solverPath, 'Switch · Run 需提供正式复测目录和冻结求解器')
        ensure(id !== 'private', '实验 ID 不可使用 private')
        const existing = existsSync(join(repositoryPaths(repoRoot).archive, 'switchrun', id))
        archived = archiveSolver(
          ['--from', opts.matchDir, '--solver', opts.solverPath, '--id', id],
          repoRoot,
          existing,
        )
        if (!existing) newArchive = archived.dir
      }
      await rebuild()
      // The generated catalog is committed. A cleanup failure must not roll back just the inputs.
      if (old) {
        try {
          rmSync(backup, { recursive: true, force: true })
        } catch (err) {
          console.warn('请清理已替换的实验备份', backup, err)
        }
      }
      return { benchmark: benchId, id, model, dir: dest, archived }
    } catch (err) {
      if (installed) renameSync(dest, stage)
      if (existsSync(backup)) renameSync(backup, dest)
      if (newModelFile) rmSync(newModelFile, { force: true })
      if (newArchive) rmSync(newArchive, { recursive: true, force: true })
      rmSync(stage, { recursive: true, force: true })
      throw err
    }
  })
}

export async function scaffoldBenchmark(opts: {
  id: string
  title: string
  description?: string
  topic?: string
  category?: 'formal' | 'fun'
  kind: 'html' | 'exact' | 'metrics'
  repoRoot?: string
}) {
  const repoRoot = resolve(opts.repoRoot ?? defaultRoot)
  return withBuildLock(repoRoot, async (rebuild) => {
    ensure(['html', 'metrics', 'exact'].includes(opts.kind), '无效的评测类型')
    const id = slug.parse(opts.id)
    const topic = slug.parse(opts.topic ?? 'agent')
    const category = opts.category ?? (opts.kind === 'html' ? 'fun' : 'formal')
    const folder = join(repositoryPaths(repoRoot).content, 'benchmarks', id)
    ensure(!existsSync(folder), '评测目录已存在：' + folder)
    ensure(
      existsSync(join(repositoryPaths(repoRoot).content, 'topics', topic + '.yaml')),
      '未知主题 ' + topic + '（请先检查 content/topics/）',
    )

    const spec: Record<string, unknown> = {
      id,
      title: opts.title.trim(),
      description: (opts.description ?? `${opts.title.trim()}评测。`).trim(),
      topic,
      category,
      execution: opts.kind === 'exact' ? 'browser' : 'external',
      scoring: opts.kind === 'html' ? 'manual' : opts.kind === 'metrics' ? 'metrics' : 'exact',
      output: opts.kind === 'html' ? 'html' : opts.kind === 'metrics' ? 'json' : 'text',
    }
    if (opts.kind === 'metrics') {
      spec.metrics = {
        primary: 'score',
        order: 'desc',
        columns: [
          { key: 'score', label: '综合得分', unit: '分', format: 'number' },
          { key: 'pass-rate', label: '通过率', format: 'percent' },
        ],
      }
    }

    mkdirSync(folder, { recursive: true })
    try {
      writeFileSync(join(folder, 'benchmark.yaml'), stringify(spec))
      writeFileSync(
        join(folder, 'README.md'),
        `## 评测目标\n\n${spec.description}\n\n## 评分口径\n\n按统一标准记录结果与评语。\n`,
      )
      if (opts.kind === 'exact') {
        writeFileSync(
          join(folder, 'prompt.md'),
          `---\nid: sample-1\ntitle: 示例题\nanswer: "42"\n---\n请输出数字 42。\n`,
        )
      } else {
        writeFileSync(
          join(folder, 'prompt.md'),
          `# ${opts.title.trim()}\n\n请按要求独立完成本任务。\n`,
        )
      }
      writeFileSync(
        join(folder, 'cover.svg'),
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180">
  <rect width="320" height="180" rx="16" fill="#121826"/>
  <circle cx="256" cy="48" r="72" fill="#1f3b5c" opacity="0.45"/>
  <circle cx="72" cy="148" r="64" fill="#2c6e63" opacity="0.35"/>
  <text x="24" y="102" fill="#f3f6fb" font-family="system-ui, sans-serif" font-size="22" font-weight="700">${opts.title.trim().replace(/[<>&]/g, '')}</text>
  <text x="24" y="130" fill="#8ea3bf" font-family="monospace" font-size="13">${id}</text>
</svg>\n`,
      )

      await rebuild()
      return { id, folder, spec }
    } catch (err) {
      rmSync(folder, { recursive: true, force: true })
      throw err
    }
  })
}
