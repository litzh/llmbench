import { existsSync, readFileSync } from 'node:fs'
import { evaluatePoker, evaluateSwitchRun } from '@llmbench/publishing/publish'
import { repositoryPaths } from '@llmbench/publishing/paths'
import { parsePoker, summarizePoker } from '@llmbench/poker'
import { inspectHtmlRuntime, type HtmlRuntimeReport } from './html.ts'
import { evaluateStrudel } from './strudel.ts'
import type { Session, Store } from './store.ts'

export type FormalEval = {
  id: string
  submissionSha256: string
  filesDigest?: string
  status: 'running' | 'completed' | 'failed' | 'skipped'
  startedAt: string
  finishedAt?: string
  summary?: string
  error?: string
  mapSet?: string
  dir: string
  resultsPath?: string
  replaysPath?: string
  replaysDir?: string
  seeds?: string[]
  developmentGames?: number
  runtimeReport?: HtmlRuntimeReport
}

type EvaluationContext = {
  db: Store
  session: Session
  submitted: { path: string; bytes: Buffer }
  record: FormalEval
  signal: AbortSignal
}

async function switchRun({ db, submitted, record, signal }: EvaluationContext) {
  const dir = record.dir
  const res = await evaluateSwitchRun({
    solverPath: submitted.path,
    name: 'candidate',
    outDir: dir,
    mode: db.mode,
    repoRoot: db.repo,
    signal,
  })
  record.mapSet = res.mapSet
  record.resultsPath = res.resultsPath
  record.replaysPath = existsSync(res.replaysPath) ? res.replaysPath : undefined
  const {
    public: [pub],
    private: [hidden],
  } = res.summary.standings
  record.summary = `正式复测完成（${res.mapSet}）· 公开图 ${pub.solved}/${pub.total} · 保密图 ${hidden.solved}/${hidden.total}`
}

async function poker({ db, session, submitted, record, signal }: EvaluationContext) {
  const dir = record.dir
  const res = await evaluatePoker({
    submissionZip: submitted.bytes,
    mode: db.mode,
    outDir: dir,
    workers: 2,
    captureReplays: true,
    repoRoot: db.repo,
    signal,
    onProgress(completed, total) {
      record.summary = `正式复测 ${completed}/${total}`
    },
  })
  const stats = summarizePoker(parsePoker(JSON.parse(readFileSync(res.resultsPath, 'utf8'))))
  record.resultsPath = res.resultsPath
  record.replaysDir = res.replaysDir
  record.seeds = res.seeds
  const quota = db.project('poker-rogue').status?.(db.context(session)) as
    { quota?: { used: number } } | undefined
  record.developmentGames = quota?.quota?.used
  record.summary = `正式复测完成 · 通关 ${stats.wins}/${stats.count} · 平均底注 ${stats.meanAnte?.toFixed(2) ?? '—'}`
}

async function strudel({ db, session, submitted, record, signal }: EvaluationContext) {
  const result = await evaluateStrudel(
    {
      ...db.context(session),
      signal,
      work: record.dir,
      progress(done, total) {
        signal.throwIfAborted()
        record.summary = `正在渲染评分 ${done}/${total}`
      },
    },
    submitted.bytes,
    repositoryPaths(db.repo),
  )
  record.resultsPath = result.resultsPath
  record.replaysDir = result.replaysDir
  const sc = result.summary
  record.summary = `${sc.tracksScored} 首 · 综合 ${sc.total} 分 · 音高 ${sc.pitch} · 节奏 ${sc.rhythm} · 音色 ${sc.timbre} · 平衡 ${sc.balance} · 试听 ${sc.totalRenders} 次`
}

async function html({ submitted, record }: EvaluationContext) {
  const report = await inspectHtmlRuntime(submitted.path, record.dir)
  record.runtimeReport = report
  if (report.status !== 'completed') {
    record.status = report.status
    record.summary = report.note
    if (report.status === 'failed') record.error = report.note
    return
  }
  record.summary = `运行态取证完成 · 截图 ${report.screenshots.length} 张 · 报错 ${report.consoleErrors.length + report.pageErrors.length} 条`
}

// HTML can be reviewed from its source alone when Chromium is unavailable.
export const evaluators = {
  switchrun: { run: switchRun, requiresResults: true },
  'poker-rogue': { run: poker, requiresResults: true },
  'strudel-ear': { run: strudel, requiresResults: true },
  html: { run: html, requiresResults: false },
}

export function isFormalProject(id: string): id is keyof typeof evaluators {
  return Object.hasOwn(evaluators, id)
}
