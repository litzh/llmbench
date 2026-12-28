import { createHash, randomUUID } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { Session, Store } from './store.ts'
import { Problem } from '@llmbench/engine/project'
import { evaluators, isFormalProject, type FormalEval } from './formal-evaluators.ts'

export type { FormalEval } from './formal-evaluators.ts'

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
    isFormalProject(session.meta.project) &&
    evaluators[session.meta.project].requiresResults &&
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
  if (!isFormalProject(project)) throw new Problem('该项目无需额外正式复测')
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
        await evaluators[project].run({ db, session: s, record, signal, submitted })
        if (record.status !== 'running') return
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
