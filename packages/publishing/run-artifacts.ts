import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { ensure } from '@llmbench/common'
import { readStrudelReport } from './strudel-ear.ts'

export interface RunArtifacts {
  // Source payloads by benchmark type
  htmlPath?: string
  htmlContent?: string
  resultsPath?: string
  resultsData?: unknown
  replaysPath?: string
  replaysDir?: string
  strategy?: string
  // Switch · Run specific
  mapSet?: string
  solverPath?: string
  matchDir?: string
  // MRBench specific
  experimentPath?: string
  datasetHash?: string
}

function switchRun(stage: string, opts: RunArtifacts) {
  const resultsSrc = opts.resultsPath ?? (opts.matchDir && join(opts.matchDir, 'results.json'))
  ensure(resultsSrc && existsSync(resultsSrc), 'Switch · Run 收录需要正式复测 results.json')
  copyFileSync(resultsSrc, join(stage, 'results.json'))
  const replaysSrc = opts.replaysPath ?? (opts.matchDir && join(opts.matchDir, 'replays.json'))
  if (opts.replaysPath) ensure(existsSync(opts.replaysPath), '找不到指定的 Switch · Run 回放文件')
  if (replaysSrc && existsSync(replaysSrc)) {
    copyFileSync(replaysSrc, join(stage, 'replays.json'))
  }
}

function poker(stage: string, opts: RunArtifacts, id: string) {
  ensure(opts.resultsPath && existsSync(opts.resultsPath), 'Poker Rogue 收录需要正式 results.json')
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
      const players = replay.traces.filter((t: { strategy: string }) => t.strategy !== 'greedy')
      ensure(players.length === 1, '回放缺少唯一参赛策略 ' + f)
      players[0].strategy = id
      writeFileSync(join(stage, 'replays', f), JSON.stringify(replay) + '\n')
    }
  }
  if (opts.strategy?.trim()) {
    writeFileSync(join(stage, 'strategy.md'), opts.strategy.trim() + '\n')
  }
}

function html(stage: string, opts: RunArtifacts) {
  const html = opts.htmlContent ?? (opts.htmlPath ? readFileSync(opts.htmlPath, 'utf8') : undefined)
  ensure(html && html.trim().length > 0, 'HTML 作品收录需要提供非空 artifact.html')
  ensure(Buffer.byteLength(html) <= 3145728, 'HTML 作品不能超过 3 MiB')
  writeFileSync(join(stage, 'artifact.html'), html)
}

function metrics(stage: string, opts: RunArtifacts) {
  const raw =
    opts.resultsData !== undefined
      ? JSON.stringify(opts.resultsData, null, 2) + '\n'
      : opts.resultsPath
        ? readFileSync(opts.resultsPath, 'utf8')
        : undefined
  ensure(raw, '通用指标评测收录需要提供 results.json')
  writeFileSync(join(stage, 'results.json'), raw)
}

function strudel(stage: string, opts: RunArtifacts) {
  ensure(
    opts.resultsPath && existsSync(opts.resultsPath),
    '听音复现收录需要提供正式评分文件 scores.json',
  )
  copyFileSync(opts.resultsPath, join(stage, 'results.json'))
  const audio = opts.replaysDir ?? join(dirname(opts.resultsPath), 'audio')
  ensure(existsSync(audio), '听音复现需要评分文件同级的 audio 目录，或通过 --replays 指定目录')
  const { report } = readStrudelReport(join(stage, 'results.json'))
  mkdirSync(join(stage, 'audio'), { recursive: true })
  const files = report.tracks.flatMap(({ id, versions }) => [
    id + '.wav',
    ...(versions?.map((_, i) => id + '-' + (i + 1) + '.wav') ?? []),
  ])
  for (const name of files) {
    const path = join(audio, name)
    ensure(existsSync(path) && lstatSync(path).isFile(), '听音复现缺少正式渲染的音频 ' + name)
    copyFileSync(path, join(stage, 'audio', name))
  }
}

function experiment(stage: string, opts: RunArtifacts) {
  ensure(opts.experimentPath && existsSync(opts.experimentPath), '需要提供完整 experiment.json')
  copyFileSync(opts.experimentPath, join(stage, 'experiment.json'))
}

// Only populate the staging directory. Publishing owns the lock, install and rollback.
export function stageRunArtifacts(scoring: string, stage: string, id: string, opts: RunArtifacts) {
  switch (scoring) {
    case 'switchrun':
      return switchRun(stage, opts)
    case 'poker-rogue':
      return poker(stage, opts, id)
    case 'manual':
      return html(stage, opts)
    case 'metrics':
      return metrics(stage, opts)
    case 'strudel-ear':
      return strudel(stage, opts)
    case 'mrbench':
    case 'switchmaze':
    case 'exact':
      return experiment(stage, opts)
    default:
      throw new Error('暂不支持自动收录该评测类型：' + scoring)
  }
}
