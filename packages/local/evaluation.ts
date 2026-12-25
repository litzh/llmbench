import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { evaluatePoker, evaluateSwitchRun } from '@llmbench/publishing/publish'
import { parsePoker, summarizePoker } from '@llmbench/engine/poker'
import { inspectHtmlRuntime } from './html.ts'
import { repositoryPaths } from '@llmbench/publishing/paths'
import { evaluateStrudel } from './strudel.ts'
import type { Session, Store } from './store.ts'
import { Problem } from '@llmbench/engine/project'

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
  runtimeReport?: Awaited<ReturnType<typeof inspectHtmlRuntime>>
}

export function benchmarkForSession({ meta }: Session) {
  return meta.benchmark || (meta.project === 'html' ? meta.option : meta.project)
}

export function frozenPayload(db: Store, session: Session) {
  if (!session.final) throw new Problem('请先冻结提交', 409)
  const report = db.report(session, session.final.testId)
  const path = join(db.root, session.meta.id, 'final', report.filename)
  const bytes = readFileSync(path)
  if (createHash('sha256').update(bytes).digest('hex') !== session.final.sha256)
    throw new Problem('冻结提交摘要不符', 409)
  return { path, bytes, filename: report.filename, sha256: session.final.sha256 }
}

export function replayFiles(record: FormalEval) {
  if (!record.replaysDir) return []
  const dir = record.replaysDir
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json') || f.endsWith('.wav'))
    .sort()
    .map((f) => join(dir, f))
}

// Cover precisely the formal outputs used for adjudication and publication.
function resultDigest(record: FormalEval) {
  const files = [record.resultsPath, record.replaysPath, ...replayFiles(record)]
  if (record.runtimeReport) {
    files.push(join(record.dir, 'runtime-report.json'))
    for (const shot of record.runtimeReport.screenshots) files.push(join(record.dir, shot))
  }
  const hash = createHash('sha256')
  for (const file of files)
    if (file)
      hash.update(basename(file)).update(createHash('sha256').update(readFileSync(file)).digest())
  return hash.digest('hex')
}

export function verifiedEvaluation(session: Session) {
  const ev = session.meta.evaluation
  if (ev?.status === 'running') throw new Problem('请等待本次复测或取证完成', 409)
  if (
    ['switchrun', 'poker-rogue', 'strudel-ear'].includes(session.meta.project) &&
    (ev?.status !== 'completed' || !ev.resultsPath)
  )
    throw new Problem('请先完成正式复测，再创建盲评或收录', 409)
  if (ev?.status !== 'completed') return undefined
  if (ev.submissionSha256 !== session.final?.sha256 || ev.filesDigest !== resultDigest(ev))
    throw new Problem('正式复测与当前提交或文件摘要不符，请重新复测', 409)
  return ev
}

export function startEvaluation(db: Store, s: Session) {
  if (!s.final) throw new Problem('请先冻结提交后再执行正式复测或取证', 409)
  if (s.meta.evaluation?.status === 'running' || s.publishing)
    throw new Problem('复测或收录正在进行中', 409)
  const project = s.meta.project
  if (!['switchrun', 'poker-rogue', 'html', 'strudel-ear'].includes(project))
    throw new Problem('该项目无需额外正式复测')
  const id = randomUUID()
  const sessionDir = join(db.root, s.meta.id)
  const dir = join(sessionDir, 'formal-' + id)
  const record: FormalEval = {
    id,
    dir,
    status: 'running',
    startedAt: new Date().toISOString(),
    submissionSha256: s.final.sha256,
  }
  s.meta.evaluation = record
  const controller = new AbortController()
  s.busy = controller
  db.saveMeta(s)
  db.queue = db.queue
    .then(async () => {
      try {
        const { signal } = controller
        signal.throwIfAborted()
        const submitted = frozenPayload(db, s)
        if (project === 'switchrun') {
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
        } else if (project === 'poker-rogue') {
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
          const stats = summarizePoker(
            parsePoker(JSON.parse(readFileSync(res.resultsPath, 'utf8'))),
          )
          record.resultsPath = res.resultsPath
          record.replaysDir = res.replaysDir
          record.seeds = res.seeds
          const quota = db.project(project).status?.(db.context(s)) as
            { quota?: { used: number } } | undefined
          record.developmentGames = quota?.quota?.used
          record.summary = `正式复测完成 · 通关 ${stats.wins}/${stats.count} · 平均底注 ${stats.meanAnte?.toFixed(2) ?? '—'}`
        } else if (project === 'strudel-ear') {
          const result = await evaluateStrudel(
            {
              ...db.context(s),
              signal,
              work: dir,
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
        } else {
          const report = await inspectHtmlRuntime(submitted.path, dir)
          record.runtimeReport = report
          if (report.status !== 'completed') {
            record.status = report.status
            record.summary = report.note
            if (report.status === 'failed') record.error = report.note
            return
          }
          record.summary = `运行态取证完成 · 截图 ${report.screenshots.length} 张 · 报错 ${report.consoleErrors.length + report.pageErrors.length} 条`
        }
        signal.throwIfAborted()
        frozenPayload(db, s)
        record.filesDigest = resultDigest(record)
        record.status = 'completed'
      } catch (error) {
        record.status = 'failed'
        record.error = error instanceof Error ? error.message : String(error)
      } finally {
        s.busy = undefined
        record.finishedAt = new Date().toISOString()
        db.saveMeta(s)
      }
    })
    .catch((e) => console.error('无法保存正式复测', e))
  return record
}
