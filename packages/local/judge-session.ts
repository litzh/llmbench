import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { prepareEvidence, evidenceEntries, identityOf } from './evidence.ts'
import { benchmarkForSession, frozenPayload } from './evaluation.ts'
import { validateVerdict } from './judge.ts'
import { rubricFor } from '@llmbench/publishing/rubrics'
import type { Session, Store } from './store.ts'
import { Problem } from '@llmbench/engine/project'

export function createJudgeSession(
  db: Store,
  target: Session,
  opts: { name?: string; model?: string; tool?: string; effort?: string },
) {
  if (target.meta.project === 'judge') throw new Problem('裁判会话不能再次发起盲评')
  if (!target.meta.model) throw new Problem('请先保存参评模型，供证据脱敏使用')
  if (!opts.model?.trim()) throw new Problem('请填写裁判模型')
  const benchmark = benchmarkForSession(target)
  const evidence = prepareEvidence(db, target, benchmark)
  const name = opts.name?.trim() || ('盲评 · ' + benchmark + ' · ' + opts.model.trim()).slice(0, 80)
  const judge = db.create(name, 'judge', '', {
    model: opts.model,
    tool: opts.tool,
    effort: opts.effort,
    benchmark,
    targetSessionId: target.meta.id,
    binding: evidence.binding,
  })
  const dir = join(db.root, judge.meta.id)
  try {
    evidence.write(dir)
    return judge
  } catch (err) {
    db.sessions.splice(db.sessions.indexOf(judge), 1)
    rmSync(dir, { recursive: true, force: true })
    throw err
  }
}

export function staleJudge(judge: Session, target: Session) {
  const { binding, targetSessionId, project, benchmark } = judge.meta
  return (
    project !== 'judge' ||
    !binding ||
    targetSessionId !== target.meta.id ||
    benchmark !== benchmarkForSession(target) ||
    binding.submissionSha256 !== target.final?.sha256 ||
    binding.evaluationId !== (target.meta.evaluation?.id ?? 'static') ||
    binding.identity !== identityOf(target) ||
    binding.rubricVersion !== rubricFor(target.meta.project).version
  )
}

export function assertCurrentJudge(
  db: Store,
  judge: Session,
  target = db.sessions.find((s) => s.meta.id === judge.meta.targetSessionId),
) {
  if (!target || staleJudge(judge, target))
    throw new Problem('裁判不属于该提交或证据已过期，请重新创建盲评', 409)
  evidenceEntries(join(db.root, judge.meta.id), judge.meta.binding!.evidenceSha256)
}

export function judgeVerdict(db: Store, judge: Session) {
  if (judge.meta.project !== 'judge' || !judge.final) return undefined
  const target = db.sessions.find((s) => s.meta.id === judge.meta.targetSessionId)
  if (!target) return undefined
  return validateVerdict(frozenPayload(db, judge).bytes, target.meta.project)
}
