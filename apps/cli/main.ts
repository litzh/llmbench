import {
  existsSync,
  readFileSync,
  renameSync,
  mkdirSync,
  writeFileSync,
  unlinkSync,
  openSync,
  closeSync,
} from 'node:fs'
import { resolve, dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { repository } from '@llmbench/publishing/paths'
import { providerKey } from '@llmbench/publishing/credentials'
import { apiProtocolSchema, endpoint, optionsSchema } from '@llmbench/model'
import { ensure, slug } from '@llmbench/common'
import type { Experiment } from '@llmbench/engine/types'
import { createRun, runExperiment } from '@llmbench/engine/runner'
import { verify, score, usage } from '@llmbench/engine/score'
import { summarizeMaze } from '@llmbench/engine/switchmaze/score'

const string = { type: 'string' } as const,
  bool = { type: 'boolean' } as const
const {
  positionals: [cmd, target, other, ...rest],
  values: f,
} = parseArgs({
  allowPositionals: true,
  options: {
    api: string,
    model: string,
    'base-url': string,
    suite: string,
    case: string,
    tag: string,
    protocol: string,
    'reasoning-effort': string,
    thinking: string,
    'max-tokens': string,
    'max-completion-tokens': string,
    temperature: string,
    'max-retries': string,
    rpm: string,
    concurrency: string,
    'no-stream': bool,
    'no-stream-usage': bool,
    timeout: string,
    out: string,
    'dry-run': bool,
    id: string,
    'model-id': string,
    'input-price': string,
    'output-price': string,
    // Unified publish & scaffold options
    tool: string,
    effort: string,
    date: string,
    'register-model': bool,
    solver: string,
    submission: string,
    html: string,
    results: string,
    replays: string,
    review: string,
    strategy: string,
    'match-dir': string,
    'map-set': string,
    'skip-eval': bool,
    local: bool,
    overwrite: bool,
    workers: string,
    title: string,
    description: string,
    topic: string,
    category: string,
    kind: string,
    type: string,
  },
})
const num = (s?: string) => (s === undefined ? undefined : Number(s))
function atomic(file: string, value: unknown) {
  const tmp = file + '.' + crypto.randomUUID() + '.tmp'
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
  renameSync(tmp, file)
}
async function main() {
  if (!cmd || cmd === 'help') {
    console.log(
      [
        'npm run bench -- list | inspect <id> | generate',
        '  questions list | inspect <题号> | new --type static|blackbox|custom [--title <标题>]',
        '  questions import-structure <structure.json> [--id Q0109]',
        '  questions check | test [题号] | lock | regrade <结果包>',
        '  run <id> --model <model> | resume <file> | score <file> | compare <file> <file>',
        '  run mrbench --model <model> [--suite count-dsl] [--tag 短结构] [--case Q0109,Q0113] [--dry-run]',
        '  models | models add <id> <name>',
        '  new-benchmark <id> --title <标题> --kind html|exact|metrics [--topic agent] [--category formal|fun]',
        '  publish <benchmark> --model <模型> [--id <实验ID>] [--register-model] [--tool ...] [--effort ...]',
        '    [--solver solver.ts] [--submission dir/] [--html artifact.html] [--results results.json]',
        '    [--replays dir|json] [--review review.md] [--strategy strategy.md] [--skip-eval] [--local]',
        '  publish-run <file> --id <id> --model-id <id>',
      ].join('\n'),
    )
    return
  }
  if (cmd === 'questions') {
    const { questionCommand } = await import('./questions.ts')
    return questionCommand(repository.content, target, other, f)
  }
  // Keep specialist initializers and their console output out of question commands.
  const { build, bankFor, content, dataDir, read, root, yaml } =
    await import('@llmbench/publishing/build')
  const {
    evaluatePoker,
    evaluateSwitchRun,
    listRegisteredModels,
    publishRun,
    registerModel,
    scaffoldBenchmark,
    suggestRunId,
  } = await import('@llmbench/publishing/publish')
  const { readStrudelReport } = await import('@llmbench/publishing/strudel-ear')
  const { runId } = await import('@llmbench/publishing/run')
  if (cmd === 'models') {
    if (target === 'add') {
      ensure(other, '用法：npm run bench -- models add <id> <名称>')
      const name = [f.title, ...rest].filter(Boolean).join(' ').trim()
      const created = registerModel({ id: other, name: name || other })
      console.log(JSON.stringify(created, null, 2))
    } else {
      console.log(JSON.stringify(listRegisteredModels(), null, 2))
    }
    return
  }
  if (cmd === 'new-benchmark') {
    ensure(
      target && f.title,
      '用法：npm run bench -- new-benchmark <id> --title <标题> --kind html|exact|metrics',
    )
    const kind = (f.kind ?? 'metrics') as 'html' | 'exact' | 'metrics'
    ensure(['html', 'exact', 'metrics'].includes(kind), '--kind 仅支持 html、exact 或 metrics')
    const created = await scaffoldBenchmark({
      id: target,
      title: f.title,
      description: f.description,
      topic: f.topic,
      category: f.category as 'formal' | 'fun' | undefined,
      kind,
    })
    console.log(JSON.stringify(created, null, 2))
    return
  }
  if (cmd === 'publish') {
    ensure(target && f.model, '用法：npm run bench -- publish <benchmark> --model <模型> [选项]')
    const scope =
      target === 'strudel-ear' && f.results && !f.id
        ? readStrudelReport(resolve(f.results)).suite.id
        : undefined
    const id = runId.parse(
      f.id ?? suggestRunId({ model: f.model, effort: f.effort, tool: f.tool, scope }),
    )
    let resultsPath = f.results
    let replaysPath = f.replays
    let replaysDir = f.replays
    let matchDir = f['match-dir']
    if (target === 'switchrun' && f.solver && !f['skip-eval'] && !matchDir && !resultsPath) {
      const outDir = join(root, 'runs/switchrun', `formal-${id}-${Date.now()}`)
      const res = await evaluateSwitchRun({
        solverPath: f.solver,
        name: 'candidate',
        outDir,
        mode: f.local ? 'local' : 'docker',
        mapSet: f['map-set'],
      })
      matchDir = res.outDir
      resultsPath = res.resultsPath
      replaysPath = existsSync(res.replaysPath) ? res.replaysPath : undefined
    } else if (target === 'poker-rogue' && f.submission && !f['skip-eval'] && !resultsPath) {
      const outDir = join(root, 'runs/evaluations', `${id}-${Date.now()}`)
      const res = await evaluatePoker({
        submissionDir: f.submission,
        outDir,
        workers: num(f.workers),
        captureReplays: true,
        mode: f.local ? 'local' : 'docker',
      })
      resultsPath = res.resultsPath
      replaysDir = res.replaysDir
    }
    const review = f.review ? readFileSync(resolve(f.review), 'utf8') : undefined
    const strategy = f.strategy ? readFileSync(resolve(f.strategy), 'utf8') : undefined
    const res = await publishRun({
      benchmark: target,
      id,
      model: f.model,
      modelId: f['model-id'],
      registerModel: f['register-model'],
      date: f.date,
      tool: f.tool,
      effort: f.effort,
      htmlPath: f.html ? resolve(f.html) : undefined,
      resultsPath: resultsPath ? resolve(resultsPath) : undefined,
      replaysPath: replaysPath ? resolve(replaysPath) : undefined,
      replaysDir: replaysDir ? resolve(replaysDir) : undefined,
      matchDir: matchDir ? resolve(matchDir) : undefined,
      solverPath: f.solver ? resolve(f.solver) : undefined,
      mapSet: f['map-set'],
      review,
      strategy,
      overwrite: f.overwrite,
    })
    console.log(JSON.stringify(res, null, 2))
    return
  }
  const catalog = await build()
  if (cmd === 'generate' || cmd === 'list') return
  const selectedId = target === 'mrbench' ? 'mrbench-structures' : target
  const globalId = (id: string) => id.split('-')[0].toUpperCase()
  const get = (id: string) => {
    const b = catalog.benchmarks.find((b) => b.id === id)
    ensure(b && b.execution === 'browser', '请选择可执行的推理评测')
    ensure(b.scoring !== 'poker-challenge' || cmd === 'inspect', '请在浏览器中运行 Poker 直接闯关')
    ensure(b.scoring !== 'blackbox' || cmd === 'inspect', '请在浏览器中运行黑盒解谜')
    return b
  }
  async function load(path: string, complete = false) {
    const raw = read(path),
      b = get(raw.benchmark)
    return { raw, r: await verify(raw, b, complete), b, bank: bankFor(b) }
  }
  if (cmd === 'inspect') {
    const b = get(selectedId)
    const suites = b.suites.filter((s) => !f.suite || f.suite === s.id)
    console.log(
      JSON.stringify(
        {
          hash: b.hash,
          suites: b.structures ? suites.map((s) => ({ ...s, ids: s.ids.map(globalId) })) : suites,
          structures: b.structures?.map((q) => ({ ...q, id: globalId(q.id) })),
        },
        null,
        2,
      ),
    )
    return
  }
  if (cmd === 'score' || cmd === 'compare' || cmd === 'publish-run') {
    const { b, r, bank } = await load(target, cmd !== 'score')
    const scored = score(bank, r)
    if (cmd === 'score') {
      const result = {
        ...scored,
        usage: usage(r),
        total: r.ids.length,
        completed: r.predictions.length,
      }
      if (f.out) writeFileSync(f.out, JSON.stringify(result, null, 2), { flag: 'wx' })
      else console.log(JSON.stringify(result, null, 2))
    } else if (cmd === 'compare') {
      const second = (await load(other, true)).r
      ensure(
        second.benchmark === r.benchmark &&
          (b.structures
            ? second.suite.split('-')[0] === r.suite.split('-')[0]
            : second.hash === r.hash) &&
          second.config.protocol === r.config.protocol &&
          second.config.timeout === r.config.timeout,
        '请比较同一题库、问题、协议及时限',
      )
      const otherScores = score(bank, second)
      const pair = b.structures ? globalId : (id: string) => id
      const right = new Map(second.ids.map((id) => [pair(id), id]))
      const ids = r.ids.filter((id) => right.has(pair(id)))
      ensure(ids.length, '没有共同题目')
      const common = scored.maze ? bank.questions.filter((q) => ids.includes(q.id)) : []
      const counts = [0, 0, 0, 0]
      for (const id of ids)
        counts[
          (scored.results[id].correct ? 0 : 2) +
            (otherScores.results[right.get(pair(id))!].correct ? 0 : 1)
        ]++
      console.log(
        JSON.stringify({
          ids: ids.map(pair),
          both: counts[0],
          onlyFirst: counts[1],
          onlySecond: counts[2],
          neither: counts[3],
          ...(scored.maze
            ? {
                first: summarizeMaze(common, scored.results),
                second: summarizeMaze(common, otherScores.results),
              }
            : {}),
        }),
      )
    } else {
      const id = runId.parse(f.id),
        model = slug.parse(f['model-id'])
      ensure(!yaml(join(content, 'models', model + '.yaml')).example, '请指定公开模型')
      ensure(
        b.structures || r.suiteHash === b.suites.find((s) => s.id === r.suite)?.hash,
        '只能发布完整题组',
      )
      const { dir: dest } = await publishRun({
        benchmark: b.id,
        id,
        model,
        experimentPath: target,
        datasetHash: r.hash,
        date: new Date(r.created).toISOString().slice(0, 10),
      })
      console.log('已写入', dest, '请核对模型和回答再提交 Git')
    }
    return
  }
  ensure(cmd === 'run' || cmd === 'resume', '未知命令')
  const resume = cmd === 'resume'
  const old = resume ? await load(target) : null
  const b = old?.b ?? get(selectedId)
  ensure(
    resume || b.scoring !== 'mrbench' || b.id === 'mrbench-structures',
    '该题库已归档，请使用 mrbench-structures',
  )
  const api = old?.r.config.api ?? apiProtocolSchema.parse(f.api)
  const defaultBase =
    api === 'gemini'
      ? (process.env.GEMINI_BASE_URL ?? 'https://generativelanguage.googleapis.com/v1beta')
      : api === 'anthropic'
        ? (process.env.ANTHROPIC_BASE_URL ?? 'https://api.anthropic.com/v1')
        : (process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1')
  const base = f['base-url'] ?? defaultBase
  const suite = b.suites.find((s) => s.id === (f.suite ?? b.suites[0].id))
  ensure(suite, '未知题组')
  let selection = f.case ? f.case.split(',') : suite.ids
  if (b.id === 'mrbench-structures' && !resume) {
    const requested = f.case?.split(',').map((s) => s.trim().toLowerCase())
    selection = suite.ids.filter(
      (id) => !requested || requested.includes(id) || requested.includes(id.split('-')[0]),
    )
    ensure(!requested || selection.length === requested.length, '题号重复或当前问题不支持所选结构')
    if (f.tag)
      selection = selection.filter((id) =>
        b.structures?.find((q) => q.id === id.split('-')[0])?.tags?.includes(f.tag!),
      )
    ensure(selection.length, '未选择结构题')
  } else ensure(!f.tag, '标签筛选仅支持新建结构题测试')
  ensure(!f['max-tokens'] || !f['max-completion-tokens'], '输出上限选项不能同时指定')
  const r =
    old?.r ??
    (await createRun(
      b,
      suite.id,
      selection,
      optionsSchema.parse({
        api,
        model:
          f.model ??
          (api === 'gemini'
            ? process.env.GEMINI_MODEL
            : api === 'anthropic'
              ? process.env.ANTHROPIC_MODEL
              : process.env.OPENAI_MODEL),
        effort: f['reasoning-effort'],
        thinking: f.thinking,
        protocol: f.protocol,
        timeout: num(f.timeout),
        concurrency: num(f.concurrency),
        rpm: num(f.rpm),
        retries: num(f['max-retries']),
        stream: !f['no-stream'],
        streamUsage: !f['no-stream-usage'],
        temperature: num(f.temperature),
        maxTokens: num(f['max-completion-tokens'] ?? f['max-tokens']),
        tokenField: f['max-tokens'] ? 'max_tokens' : 'max_completion_tokens',
        inputPrice: num(f['input-price']),
        outputPrice: num(f['output-price']),
      }),
      base,
    ))
  const file = resume ? resolve(target) : resolve(f.out ?? join(root, 'runs', r.id + '.json'))
  ensure(resume || !existsSync(file), '文件已存在')
  console.log(endpoint(base, r.config.api, r.config.model), r.config, r.ids.length, '题', file)
  if (b.structures) console.log('本次题号', r.ids.map(globalId).join('、'))
  if (f['dry-run']) return
  const key = providerKey(r.config.api, base, process.env)
  ensure(!key || !JSON.stringify(r).includes(key), '实验参数不能包含密钥')
  mkdirSync(dirname(file), { recursive: true })
  const lock = file + '.lock'
  const fd = openSync(lock, 'wx')
  const controller = new AbortController()
  process.once('SIGINT', () => controller.abort())
  let last = -1
  try {
    if (old)
      ensure(JSON.stringify(read(file)) === JSON.stringify(old.raw), '实验已经变化，请重新读取')
    const result = await runExperiment(r, b, bankFor(b).questions, {
      base,
      key,
      signal: controller.signal,
      paused: () => false,
      image: async (q) => readFileSync(join(dataDir, b.id, q.image!)),
      save: async (record: Experiment) => {
        atomic(file, record)
        if (last !== record.predictions.length) {
          last = record.predictions.length
          console.log(last + '/' + r.ids.length, record.predictions.at(-1)?.error ?? '')
        }
      },
    })
    const scored = score(bankFor(b), result)
    console.log(
      result.state,
      '答对',
      Object.values(scored.results).filter((g) => g.correct).length,
      '题',
      usage(result),
    )
    if (scored.maze) console.log('Switch Maze', scored.maze)
    if (result.predictions.some((p) => p.status === 'api_error')) process.exitCode = 2
  } finally {
    closeSync(fd)
    unlinkSync(lock)
  }
}
main().catch((e) => {
  console.error(e instanceof Error ? e.message : '运行失败')
  process.exitCode = 1
})
