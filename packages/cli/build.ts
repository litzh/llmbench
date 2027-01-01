import {
  existsSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  mkdirSync,
  renameSync,
  rmSync,
  cpSync,
  copyFileSync,
  mkdtempSync,
  lstatSync,
} from 'node:fs'
import { resolve, join, dirname } from 'node:path'
import { parse } from 'yaml'
import { zipSync } from 'fflate'
import { markdownToHast } from 'satteri'
import { z } from 'zod'
import { compilePrompts, parseRun, runId } from './run.ts'
import { compilePoker, compilePokerResults } from './poker.ts'
import { compileSwitchRun, compileSwitchRunSubmission } from './switchrun.ts'
import { compileStrudelEar, compileStrudelRun } from './strudel-ear.ts'
import { strudelSuite } from '../engine/strudel/results.ts'
import { rubricFor, validScores } from '../engine/local/rubrics.ts'
import { POKER_TASK_VERSION } from '../engine/poker.ts'
import { mazeBank, mazeSession } from './switchmaze.ts'
import { loadBlackbox } from './blackbox.ts'
import { generate } from '../generator/index.ts'
import {
  slug,
  sha,
  bankHash,
  digest,
  ENGINE,
  ensure,
  type Bank,
  type Dataset,
  type Experiment,
} from '../engine/types.ts'
import { verify, score, usage } from '../engine/score.ts'

export const root = resolve(import.meta.dirname, '../..')
export const dataDir = join(root, 'site/public/data')
export const content = join(root, 'content')
export const text = (file: string) => readFileSync(file, 'utf8').trim()
export const read = (file: string) => JSON.parse(text(file))
export const yaml = (file: string) => parse(readFileSync(file, 'utf8'))
export function write(file: string, obj: unknown) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(obj, null, 2) + '\n')
}
const existsText = (file: string) => (existsSync(file) ? text(file) : '')
const children = (path: string) =>
  existsSync(path)
    ? readdirSync(path)
        .filter((f) => !f.startsWith('.'))
        .sort()
    : []
const desc = z.string().trim().min(1)
const model = z.strictObject({ name: desc, example: z.boolean().default(false) })
function modelRegistry(content: string) {
  const folder = join(content, 'models')
  const models = new Map<string, z.infer<typeof model> & { id: string }>()
  for (const file of children(folder).filter((file) => file.endsWith('.yaml'))) {
    const id = slug.parse(file.slice(0, -5))
    const entry = { id, ...model.parse(yaml(join(folder, file))) }
    // Runs can quote the full versioned name. Only registered IDs become file identifiers.
    for (const key of new Set([id, entry.name])) {
      ensure(!models.has(key), '模型 ID 或名称重复 ' + key)
      models.set(key, entry)
    }
  }
  return models
}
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
const metricsResult = z.strictObject({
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
      }),
    )
    .optional(),
})
type Spec = z.infer<typeof config>
async function prepareImages(folder: string, out: string, images: NonNullable<Spec['images']>) {
  const files: Record<string, Uint8Array> = {}
  const result = []
  mkdirSync(join(out, 'images'), { recursive: true })
  for (const { file, title } of images) {
    ensure(!files[file], '重复的参考图 ' + file)
    const bytes = readFileSync(join(folder, 'images', file))
    ensure(bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a', '请提供 PNG 参考图')
    files[file] = bytes
    writeFileSync(join(out, 'images', file), bytes)
    result.push({ file, title, hash: await sha(bytes) })
  }
  // Only the declared images belong in the model input. Keep source material separate.
  writeFileSync(join(out, 'images.zip'), zipSync(files, { level: 0, mtime: new Date(2000, 0, 1) }))
  return result
}
function plain(folder: string, spec: Spec) {
  const cases = join(folder, 'cases'),
    single = join(folder, 'prompt.md'),
    files = children(cases)
      .filter((f) => f.endsWith('.md'))
      .map((f) => join(cases, f))
  ensure(!!files.length !== existsSync(single), '请提供 prompt.md 或 cases/*.md，二选一')
  const bank: Bank = { questions: [], keys: {} }
  for (const file of files.length ? files : [single]) {
    const raw = text(file).replaceAll('\r\n', '\n'),
      header = raw.match(/^---\n([\s\S]+?)\n---\n/)
    ensure(!raw.startsWith('---\n') || header, '题目头部不完整')
    const meta = z
      .strictObject({
        id: slug,
        title: desc,
        answer: desc.optional(),
        difficulty: z.string().optional(),
      })
      .parse(
        header
          ? parse(header[1])
          : {
              id: file === single ? 'default' : file.slice(cases.length + 1, -3),
              title: file === single ? spec.title : file.slice(cases.length + 1, -3),
            },
      )
    const { answer, ...q } = meta
    ensure(!bank.keys[q.id] && (spec.execution === 'external' || answer), '题号重复或缺少答案')
    bank.questions.push({
      ...q,
      type: spec.output,
      prompt: desc.parse(raw.slice(header?.[0].length ?? 0)),
    })
    bank.keys[q.id] = { answer: answer ?? '' }
  }
  return bank
}
async function diagnostic(folder: string, spec: Spec, out: string) {
  ensure(spec.dataset && spec.suites, '缺少题库或题组')
  const cfg = z
    .strictObject({
      seed: z.number().int().min(0).max(4294967295),
      groups: z.number().int().min(1).max(100),
    })
    .parse(yaml(join(folder, 'datasets', spec.dataset.id, 'config.yaml')))
  const inputs = [
    'packages/generator/index.ts',
    'packages/generator/render.ts',
    'packages/engine/geometry.ts',
    'packages/engine/types.ts',
    'package-lock.json',
  ]
  const cache = join(
    root,
    '.generated/datasets/ts',
    await sha([cfg, ...inputs.map((f) => text(join(root, f)))]),
  )
  const wanted = spec.dataset.hash
  mkdirSync(join(out, 'images'), { recursive: true })
  async function valid(bank: Bank) {
    if (!wanted || (await sha(bank)) !== wanted) return false
    for (const q of bank.questions) {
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
        for (const q of bank.questions) copyFileSync(join(cache, q.image!), join(out, q.image!))
        return bank
      }
    } catch {
      /* Regenerate an incomplete or corrupt cache. */
    }
  }
  const bank = await generate(cfg.seed, cfg.groups, (name, bytes) =>
    writeFileSync(join(out, name), bytes),
  )
  const actual = await sha(bank)
  ensure(!wanted || wanted === actual, '题库内容发生变化，请新建题库版本。实际摘要 ' + actual)
  console.log(spec.dataset.id, 'bank hash', actual)
  cpSync(join(out, 'images'), join(cache, 'images'), { recursive: true })
  write(join(cache, 'bank.json'), bank)
  return bank
}
export function metadata(r: Experiment, bank: Bank) {
  const scores = score(bank, r),
    values = Object.values(scores.results)
  return {
    ...(scores.maze ? { maze: scores.maze } : {}),
    correct: values.filter((g) => g.correct).length,
    valid: values.filter((g) => g.valid).length,
    total: values.length,
    suite: r.suite,
    protocol: r.config.protocol,
    timeout_seconds: r.config.timeout,
    usage: usage(r),
    config: r.config,
  }
}
async function compile(
  id: string,
  staging: string,
  models: ReturnType<typeof modelRegistry>,
  content: string,
) {
  const folder = join(content, 'benchmarks', slug.parse(id)),
    out = join(staging, id)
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
          spec.output === (spec.scoring === 'blackbox' ? 'json' : 'text'),
    '执行方式与输出类型不符',
  )
  ensure(
    spec.scoring === 'metrics' ? !!spec.metrics : !spec.metrics,
    'metrics 配置仅用于通用指标评测',
  )
  const maze = spec.scoring === 'switchmaze'
  if (maze)
    ensure(id === 'switchmaze' && spec.dataset && spec.suites?.all, '缺少 Switch Maze 题库或题组')
  ensure(
    spec.scoring === 'mrbench' || maze || (!spec.dataset && !spec.suites),
    '手写题自动生成 all 题组',
  )
  const topic = z
    .strictObject({ name: desc })
    .parse(yaml(join(content, 'topics', spec.topic + '.yaml'))).name
  const trial = spec.scoring === 'switchrun' ? compileSwitchRun(folder, out) : undefined
  const strudel = spec.scoring === 'strudel-ear' ? compileStrudelEar(folder, out) : undefined
  const dataset = spec.dataset?.id ?? 'v' + (trial?.info.version ?? spec.version)
  const box = spec.scoring === 'blackbox' ? await loadBlackbox(join(folder, 'puzzles')) : undefined
  const bank =
    trial?.bank ??
    strudel?.bank ??
    box?.bank ??
    (maze ? mazeBank(read(join(folder, 'maps.json'))) : undefined) ??
    (spec.scoring === 'mrbench' ? await diagnostic(folder, spec, out) : plain(folder, spec))
  if (spec.images) {
    ensure(spec.execution === 'external', '参考图附件仅适用于外部执行的评测')
    const images = await prepareImages(folder, out, spec.images)
    for (const q of bank.questions) q.images = images
  }
  const hash = await bankHash(id, dataset, bank)
  if (maze && spec.dataset?.hash)
    ensure(hash === spec.dataset.hash, 'Switch Maze 题库摘要不符，请核对版本')
  const suites = []
  for (const [key, filter] of Object.entries(spec.suites ?? { all: { title: '全部' } })) {
    const ids = bank.questions
      .filter(
        (q) =>
          (!filter.ids || filter.ids.includes(q.id)) &&
          (!filter.ability || filter.ability.includes(q.ability!)) &&
          (!filter.variant || q.variant === filter.variant),
      )
      .map((q) => q.id)
    ensure(ids.length, '空题组 ' + key)
    if (filter.ids) ensure(ids.length === filter.ids.length, '未知、重复或不符合筛选的题号 ' + key)
    const title = strudel ? strudelSuite(ids).title : filter.title
    suites.push({ id: key, title, ids, hash: await sha(ids) })
  }
  ensure(suites.length, '请至少定义一个题组')
  write(join(out, 'questions.json'), bank.questions)
  write(join(out, 'scoring.json'), bank.keys)
  const poker = spec.scoring === 'poker-rogue' ? compilePoker(folder, out) : undefined
  const runs = []
  for (const key of children(join(folder, 'runs'))) {
    const path = join(folder, 'runs', runId.parse(key))
    ensure(spec.scoring !== 'blackbox', '黑盒例题目前仅支持浏览器本地实验')
    const submission = trial && compileSwitchRunSubmission(path, trial.info)
    const { additional_prompts, ...info } = parseRun(
      submission?.metadata ?? yaml(join(path, 'run.yaml')),
      spec.execution === 'external',
    )
    const m = models.get(info.model)
    ensure(m, '请在 content/models 中注册模型 ' + info.model + '（' + id + '/' + key + '）')
    ensure(
      info.example === m.example && (!info.dataset_hash || info.dataset_hash === hash),
      '模型示例标记或题库摘要不符',
    )
    const meta = { ...info, id: key, model: m.id, name: m.name }
    const review = existsText(join(path, 'review.md'))
    if (info.judge) {
      const project = spec.scoring === 'manual' ? 'html' : spec.scoring
      ensure(
        review &&
          info.judge.rubric === rubricFor(project).version &&
          validScores(project, info.judge.scores),
        '盲评缺少评语或评分维度与细则不一致 ' + key,
      )
      if (poker) ensure(existsText(join(path, 'strategy.md')), '扑克盲评缺少策略说明')
    }
    const reviewTree = review ? markdownToHast(review, { position: false }) : undefined
    const dest = join(out, 'runs', key + '.json')
    if (maze && existsSync(join(path, 'answers.json'))) {
      ensure(
        !existsSync(join(path, 'experiment.json')) && info.dataset_hash === hash,
        '独立会话需绑定题库摘要且不能混用 API 实验',
      )
      const session = mazeSession(read(join(path, 'answers.json')), bank)
      write(dest, { ...session.detail, review, reviewTree })
      runs.push({ ...meta, ...session.summary })
    } else if (submission) {
      ensure(!info.example && !info.reference, 'SwitchRun 内置基准与正式提交分开收录')
      const { results, summary, replays } = submission
      for (const { id, proof } of replays)
        write(join(out, 'runs', key, 'replays', id + '.json'), proof)
      write(dest, { results, review, reviewTree })
      runs.push({ ...meta, suite: 'all', protocol: 'external', switchrun: summary })
    } else if (strudel) {
      const detail = compileStrudelRun(path, out, key)
      const suite = strudelSuite(detail.tracks.map((t) => t.id))
      if (!suites.some((s) => s.id === suite.id))
        suites.push({ ...suite, hash: await sha(suite.ids) })
      write(dest, {
        ...detail,
        review,
        reviewTree,
        additional_prompts: additional_prompts?.length
          ? compilePrompts(path, additional_prompts)
          : undefined,
      })
      runs.push({ ...meta, suite: suite.id, protocol: 'external', strudelEar: detail.summary })
    } else if (poker) {
      const stats = compilePokerResults(path, out, key)
      const strategy = existsText(join(path, 'strategy.md'))
      write(dest, {
        review,
        reviewTree,
        strategy,
        strategyTree: strategy ? markdownToHast(strategy, { position: false }) : undefined,
        additional_prompts: additional_prompts?.length
          ? compilePrompts(path, additional_prompts)
          : undefined,
      })
      runs.push({ ...meta, suite: 'all', protocol: 'external', poker: stats })
    } else if (spec.scoring === 'metrics') {
      const parsed = metricsResult.parse(read(join(path, 'results.json')))
      for (const col of spec.metrics!.columns)
        ensure(Object.hasOwn(parsed.metrics, col.key), '缺少指标字段 ' + col.key)
      write(dest, {
        ...parsed,
        review,
        reviewTree,
        additional_prompts: additional_prompts?.length
          ? compilePrompts(path, additional_prompts)
          : undefined,
      })
      runs.push({ ...meta, suite: 'all', protocol: 'external', metrics: parsed.metrics })
    } else if (spec.scoring === 'manual') {
      ensure(!info.reference || (!info.example && review), '请为参考实现单独说明生成条件')
      const results: Record<string, { html: string }> = {}
      for (const q of bank.questions) {
        const html = readFileSync(
          join(path, bank.questions.length === 1 ? 'artifact.html' : 'artifacts/' + q.id + '.html'),
          'utf8',
        )
        ensure(html.trim() && Buffer.byteLength(html) <= 3145728, '作品应为 3 MiB 以内的 HTML')
        results[q.id] = { html }
      }
      write(dest, {
        results,
        review,
        reviewTree,
        additional_prompts: additional_prompts?.length
          ? compilePrompts(path, additional_prompts)
          : undefined,
      })
      runs.push({ ...meta, suite: 'all', protocol: 'external' })
    } else {
      const r = await verify(read(join(path, 'experiment.json')), { id, hash, suites }, true)
      ensure(r.suiteHash === suites.find((s) => s.id === r.suite)?.hash, '公开实验必须完成整个题组')
      write(dest, { ...score(bank, r), review, reviewTree })
      runs.push({ ...meta, ...metadata(r, bank) })
    }
  }
  if (strudel) suites.sort((a, b) => b.ids.length - a.ids.length || a.id.localeCompare(b.id))
  const cover = existsSync(join(folder, 'cover.svg'))
  if (cover) copyFileSync(join(folder, 'cover.svg'), join(out, 'cover.svg'))
  console.log(
    id,
    bank.questions.length,
    '题',
    runs.filter((r) => !r.reference).length,
    '项公开结果',
    hash.slice(0, 12),
  )
  return {
    id,
    title: spec.title,
    description: spec.description,
    sources: spec.sources,
    execution: spec.execution,
    scoring: spec.scoring,
    switchrun: trial?.info,
    strudelEar: strudel?.info,
    puzzleHashes: box?.puzzleHashes,
    poker,
    metrics: spec.metrics,
    topic,
    category: spec.category,
    dataset,
    hash,
    suites,
    runs,
    count: bank.questions.length,
    cover,
    method: existsText(join(folder, 'README.md')),
  }
}
// Keep standalone generation and publication from observing each other's partial writes.
export async function withBuildLock<T>(
  repoRoot: string,
  operation: (rebuild: () => ReturnType<typeof buildData>) => Promise<T>,
) {
  const dir = join(repoRoot, '.generated')
  mkdirSync(dir, { recursive: true })
  const lock = join(dir, 'content.lock')
  try {
    writeFileSync(lock, String(process.pid), { flag: 'wx' })
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST')
      throw Error('已有构建或收录正在进行，请稍后重试。若进程已中断，请核实后清理 ' + lock)
    throw e
  }
  try {
    return await operation(() => buildData(repoRoot))
  } finally {
    rmSync(lock, { force: true })
  }
}

export function build(repoRoot = root) {
  return withBuildLock(repoRoot, (rebuild) => rebuild())
}

async function buildData(repoRoot: string) {
  const content = join(repoRoot, 'content')
  const dataDir = join(repoRoot, 'site/public/data')
  mkdirSync(dirname(dataDir), { recursive: true })
  for (const name of readdirSync(content, { recursive: true, encoding: 'utf8' }))
    ensure(!lstatSync(join(content, name)).isSymbolicLink(), '内容目录禁止符号链接')
  const tmp = mkdtempSync(join(dirname(dataDir), '.build-')),
    next = join(tmp, 'data')
  try {
    const benchmarks = []
    const models = modelRegistry(content)
    for (const name of children(join(content, 'benchmarks')))
      benchmarks.push(await compile(name, next, models, content))
    ensure(benchmarks.length, '没有评测')
    benchmarks.sort(
      (a, b) => Number(a.execution === 'external') - Number(b.execution === 'external'),
    )
    const modelNames = Object.fromEntries([...models.values()].map(({ id, name }) => [id, name]))
    const catalog = { version: 1, scorer: ENGINE, modelNames, benchmarks }
    write(join(next, 'catalog.json'), catalog)
    if (existsSync(dataDir)) {
      ensure(existsSync(join(dataDir, 'catalog.json')), '拒绝覆盖非生成目录')
      renameSync(dataDir, join(tmp, 'old'))
    }
    try {
      renameSync(next, dataDir)
    } catch (e) {
      if (existsSync(join(tmp, 'old'))) renameSync(join(tmp, 'old'), dataDir)
      throw e
    }
    return catalog
  } finally {
    if (existsSync(dataDir) || !existsSync(join(tmp, 'old'))) {
      try {
        rmSync(tmp, { recursive: true, force: true })
      } catch (err) {
        console.warn('请清理构建临时目录', tmp, err)
      }
    }
  }
}
export function bankFor(b: Dataset): Bank {
  const dir = join(dataDir, slug.parse(b.id))
  return { questions: read(join(dir, 'questions.json')), keys: read(join(dir, 'scoring.json')) }
}
