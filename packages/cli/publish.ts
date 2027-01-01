import {
  copyFileSync,
  lstatSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { parse, stringify } from 'yaml'
import { withBuildLock, root as defaultRoot } from './build.ts'
import { parseRun, runId, type Execution, type JudgeMeta, type RecordedUsage } from './run.ts'
import { readStrudelReport } from './strudel-ear.ts'
import { archiveSolver } from './switchrun-archive.ts'
import { ensure, slug } from '../engine/types.ts'
export { evaluatePoker, pickPokerHighlightSeeds } from '../engine/local/poker-formal.ts'
import { match as runSwitchRunMatch } from '../engine/switchrun/tournament.ts'

export interface ModelEntry {
  id: string
  name: string
}

export function listRegisteredModels(repoRoot = defaultRoot): ModelEntry[] {
  const folder = join(repoRoot, 'content/models')
  if (!existsSync(folder)) return []
  return readdirSync(folder)
    .filter((f) => f.endsWith('.yaml') && !f.startsWith('.'))
    .sort()
    .map((file) => {
      const id = file.slice(0, -5)
      const data = parse(readFileSync(join(folder, file), 'utf8')) as { name: string }
      return { id, name: data.name }
    })
}

export function slugify(input: string) {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/, '')
}

export function registerModel(
  opts: { id?: string; name: string },
  repoRoot = defaultRoot,
): ModelEntry {
  const name = opts.name.trim()
  ensure(name.length > 0, '模型名称不能为空')
  const id = slug.parse((opts.id?.trim() || slugify(name)).toLowerCase())
  const existing = listRegisteredModels(repoRoot)
  const hit = existing.find((m) => m.id === id || m.name === name || m.id === name || m.name === id)
  if (hit) {
    ensure(hit.id === id && hit.name === name, `模型 ID 或名称冲突：${hit.id} (${hit.name})`)
    return hit
  }
  const file = join(repoRoot, 'content/models', id + '.yaml')
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, stringify({ name }), { flag: 'wx' })
  return { id, name }
}

export function resolveModel(
  modelRef: string,
  opts: { register?: boolean; modelId?: string } = {},
  repoRoot = defaultRoot,
): ModelEntry {
  const value = modelRef.trim()
  ensure(value.length > 0, '请指定模型名称或 ID')
  const existing = listRegisteredModels(repoRoot)
  const hit = existing.find((m) => m.id === value || m.name === value)
  if (hit) return hit
  if (opts.register) return registerModel({ id: opts.modelId, name: value }, repoRoot)
  throw new Error(`未在 content/models/ 中找到模型 ${value}（可传 --register-model 自动注册）`)
}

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

export function latestSwitchRunMapSet(repoRoot = defaultRoot) {
  const manifest = join(repoRoot, 'content/benchmarks/switchrun/map-sets.json')
  const sets = JSON.parse(readFileSync(manifest, 'utf8')) as Record<string, unknown>
  const keys = Object.keys(sets)
  ensure(keys.length > 0, 'switchrun/map-sets.json 中没有评测集')
  return keys.at(-1)!
}

export async function evaluateSwitchRun(opts: {
  solverPath: string
  signal?: AbortSignal
  name: string
  outDir: string
  mode?: 'docker' | 'local'
  mapSet?: string
  repoRoot?: string
}) {
  const repoRoot = opts.repoRoot ?? defaultRoot
  const mapSet = slug.parse(opts.mapSet ?? latestSwitchRunMapSet(repoRoot))
  const privateRoot = join(repoRoot, 'archive/switchrun/private', mapSet)
  ensure(existsSync(privateRoot), '找不到保密地图归档 ' + privateRoot)
  const args = [
    '--root',
    privateRoot,
    '--maps',
    'all',
    '--solver',
    resolve(opts.solverPath),
    '--name',
    opts.name,
    '--out',
    resolve(opts.outDir),
  ]
  if ((opts.mode ?? 'docker') === 'docker') args.push('--docker')
  const summary = await runSwitchRunMatch(args, opts.signal)
  return {
    mapSet,
    outDir: resolve(opts.outDir),
    resultsPath: join(resolve(opts.outDir), 'results.json'),
    replaysPath: join(resolve(opts.outDir), 'replays.json'),
    reportPath: join(resolve(opts.outDir), 'report.json'),
    summary,
  }
}

export interface PublishOptions {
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
  strategy?: string
  // Source payloads by benchmark type
  htmlPath?: string
  htmlContent?: string
  resultsPath?: string
  resultsData?: unknown
  replaysPath?: string
  replaysDir?: string
  // SwitchRun specific
  mapSet?: string
  solverPath?: string
  matchDir?: string
  // MRBench specific
  experimentPath?: string
  datasetHash?: string
  // Behavior
  overwrite?: boolean
  repoRoot?: string
}

export async function publishRun(opts: PublishOptions) {
  const repoRoot = resolve(opts.repoRoot ?? defaultRoot)
  return withBuildLock(repoRoot, async (rebuild) => {
    const contentDir = join(repoRoot, 'content')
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

      if (spec.scoring === 'switchrun') {
        const resultsSrc =
          opts.resultsPath ?? (opts.matchDir && join(opts.matchDir, 'results.json'))
        ensure(resultsSrc && existsSync(resultsSrc), 'SwitchRun 收录需要正式复测 results.json')
        copyFileSync(resultsSrc, join(stage, 'results.json'))
        const replaysSrc =
          opts.replaysPath ?? (opts.matchDir && join(opts.matchDir, 'replays.json'))
        if (opts.replaysPath)
          ensure(existsSync(opts.replaysPath), '找不到指定的 SwitchRun 回放文件')
        if (replaysSrc && existsSync(replaysSrc)) {
          copyFileSync(replaysSrc, join(stage, 'replays.json'))
        }
      } else if (spec.scoring === 'poker-rogue') {
        ensure(
          opts.resultsPath && existsSync(opts.resultsPath),
          'Poker Rogue 收录需要正式 results.json',
        )
        const result = JSON.parse(readFileSync(opts.resultsPath, 'utf8'))
        result.strategy = id
        writeFileSync(join(stage, 'results.json'), JSON.stringify(result) + '\n')
        if (opts.replaysDir) {
          ensure(existsSync(opts.replaysDir), '找不到指定的 Poker 回放目录')
          const files = readdirSync(opts.replaysDir).filter((f) => f.endsWith('.json'))
          ensure(files.length, '指定的 Poker 回放目录中没有 JSON 文件')
          mkdirSync(join(stage, 'replays'), { recursive: true })
          for (const f of files) {
            const replay = JSON.parse(readFileSync(join(opts.replaysDir, f), 'utf8'))
            const players = replay.traces.filter(
              (t: { strategy: string }) => t.strategy !== 'greedy',
            )
            ensure(players.length === 1, '回放缺少唯一参赛策略 ' + f)
            players[0].strategy = id
            writeFileSync(join(stage, 'replays', f), JSON.stringify(replay) + '\n')
          }
        }
        if (opts.strategy?.trim()) {
          writeFileSync(join(stage, 'strategy.md'), opts.strategy.trim() + '\n')
        }
      } else if (spec.scoring === 'manual') {
        const html =
          opts.htmlContent ?? (opts.htmlPath ? readFileSync(opts.htmlPath, 'utf8') : undefined)
        ensure(html && html.trim().length > 0, 'HTML 作品收录需要提供非空 artifact.html')
        ensure(Buffer.byteLength(html) <= 3145728, 'HTML 作品不能超过 3 MiB')
        writeFileSync(join(stage, 'artifact.html'), html)
      } else if (spec.scoring === 'metrics') {
        const raw =
          opts.resultsData !== undefined
            ? JSON.stringify(opts.resultsData, null, 2) + '\n'
            : opts.resultsPath
              ? readFileSync(opts.resultsPath, 'utf8')
              : undefined
        ensure(raw, '通用指标评测收录需要提供 results.json')
        writeFileSync(join(stage, 'results.json'), raw)
      } else if (spec.scoring === 'strudel-ear') {
        ensure(
          opts.resultsPath && existsSync(opts.resultsPath),
          '听音复现收录需要提供正式评分文件 scores.json',
        )
        copyFileSync(opts.resultsPath, join(stage, 'results.json'))
        const audio = opts.replaysDir ?? join(dirname(opts.resultsPath), 'audio')
        ensure(
          existsSync(audio),
          '听音复现需要评分文件同级的 audio 目录，或通过 --replays 指定目录',
        )
        const { suite } = readStrudelReport(join(stage, 'results.json'))
        mkdirSync(join(stage, 'audio'), { recursive: true })
        for (const id of suite.ids) {
          const name = id + '.wav'
          const path = join(audio, name)
          ensure(existsSync(path) && lstatSync(path).isFile(), '听音复现缺少正式渲染的音频 ' + name)
          copyFileSync(path, join(stage, 'audio', name))
        }
      } else if (spec.scoring === 'mrbench' || spec.scoring === 'exact' || spec.scoring === 'switchmaze') {
        ensure(
          opts.experimentPath && existsSync(opts.experimentPath),
          '需要提供完整 experiment.json',
        )
        copyFileSync(opts.experimentPath, join(stage, 'experiment.json'))
      } else {
        throw new Error('暂不支持自动收录该评测类型：' + spec.scoring)
      }

      if (opts.review?.trim()) {
        writeFileSync(join(stage, 'review.md'), opts.review.trim() + '\n')
      }

      if (old) renameSync(dest, backup)
      renameSync(stage, dest)
      installed = true

      if (spec.scoring === 'switchrun') {
        ensure(opts.matchDir && opts.solverPath, 'SwitchRun 需提供正式复测目录和冻结求解器')
        ensure(id !== 'private', '实验 ID 不可使用 private')
        const existing = existsSync(join(repoRoot, 'archive/switchrun', id))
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
    const folder = join(repoRoot, 'content/benchmarks', id)
    ensure(!existsSync(folder), '评测目录已存在：' + folder)
    ensure(
      existsSync(join(repoRoot, 'content/topics', topic + '.yaml')),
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
