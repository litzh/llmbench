import { publishRun, suggestRunId } from '../../cli/publish.ts'
import type { JudgeMeta, RecordedUsage } from '../../cli/run.ts'
import { benchmarkForSession, frozenPayload, verifiedEvaluation } from './evaluation.ts'
import { assertCurrentJudge, judgeVerdict } from './judge-session.ts'
import { validateVerdict } from './judge.ts'
import type { PublishSessionOptions, PublishedRecord, Session, Store } from './store.ts'
import { Problem } from './types.ts'

function reviewFor(db: Store, s: Session, opts: PublishSessionOptions) {
  if (!opts.judgeSessionId) return { review: opts.review, strategy: opts.strategy }
  const judge = db.sessions.find((j) => j.meta.id === opts.judgeSessionId)
  if (!judge?.final || judge.meta.project !== 'judge' || !judge.meta.model)
    throw new Problem('请选择已冻结的裁判结论', 409)
  assertCurrentJudge(db, judge, s)
  if (
    (opts.model?.trim() || s.meta.model) !== s.meta.model ||
    (opts.tool?.trim() || s.meta.tool) !== s.meta.tool ||
    (opts.effort?.trim() || s.meta.effort) !== s.meta.effort
  )
    throw new Problem('参测信息已变化，请先保存并重新发起盲评', 409)
  const original = judgeVerdict(db, judge)!
  const { review, strategy } = validateVerdict(
    Buffer.from(
      JSON.stringify({
        ...original,
        review: opts.review ?? original.review,
        strategy: opts.strategy ?? original.strategy,
      }),
    ),
    s.meta.project,
  )
  const metadata: JudgeMeta = {
    model: judge.meta.model,
    tool: judge.meta.tool,
    effort: judge.meta.effort,
    date: judge.final.submittedAt.slice(0, 10),
    blind: true,
    rubric: judge.meta.binding!.rubricVersion,
    evidence_sha256: judge.meta.binding!.evidenceSha256,
    edited: review !== original.review || strategy !== original.strategy,
    scores: original.scores,
    flags: original.flags,
  }
  return { review, strategy, judge: metadata }
}

export async function publishSession(db: Store, s: Session, opts: PublishSessionOptions) {
  if (!s.final) throw new Problem('请先冻结提交后再收录', 409)
  const project = s.meta.project
  if (!['switchrun', 'poker-rogue', 'html', 'strudel-ear'].includes(project))
    throw new Problem('暂不支持从控制台直接收录项目：' + project)
  const benchmark = benchmarkForSession(s)
  if (opts.benchmark && opts.benchmark !== benchmark)
    throw new Problem('收录目标必须与原任务一致', 409)
  const submission = frozenPayload(db, s)
  const ev = project === 'strudel-ear' ? undefined : verifiedEvaluation(s)
  const strudelWork =
    project === 'strudel-ear' ? db.dir(s, db.report(s, s.final.testId)) : undefined
  const model = (opts.model || s.meta.model || '').trim()
  if (!model) throw new Problem('请填写参评模型名称或 ID')
  const tool = opts.tool?.trim() || s.meta.tool
  const effort = opts.effort?.trim() || s.meta.effort
  const id = opts.id?.trim() || suggestRunId({ model, tool, effort })
  const usage: Partial<RecordedUsage> = { ...s.meta.usage, ...opts.usage }
  if (
    usage.elapsed_seconds === undefined &&
    usage.model_seconds === undefined &&
    project !== 'html'
  )
    usage.elapsed_seconds = Math.max(
      0,
      Math.round((Date.parse(s.final.submittedAt) - Date.parse(s.meta.createdAt)) / 1000),
    )
  if (project === 'poker-rogue' && ev?.developmentGames !== undefined)
    usage.development_games = ev.developmentGames
  const published = await publishRun({
    repoRoot: db.repo,
    benchmark,
    id,
    model,
    tool,
    effort,
    registerModel: opts.registerModel ?? true,
    date: opts.date || s.final.submittedAt.slice(0, 10),
    usage,
    execution: { ...s.meta.execution, ...opts.execution },
    additionalPrompts: opts.additionalPrompts,
    ...reviewFor(db, s, opts),
    resultsPath: strudelWork ? strudelWork + '/results.json' : ev?.resultsPath,
    replaysPath: ev?.replaysPath,
    replaysDir: strudelWork ? strudelWork + '/audio' : ev?.replaysDir,
    matchDir: project === 'switchrun' ? ev!.dir : undefined,
    solverPath: project === 'switchrun' ? submission.path : undefined,
    mapSet: ev?.mapSet,
    htmlContent: project === 'html' ? submission.bytes.toString('utf8') : undefined,
    overwrite: opts.overwrite,
  })
  const record: PublishedRecord = {
    benchmark,
    id,
    dir: published.dir,
    publishedAt: new Date().toISOString(),
    judgeSessionId: opts.judgeSessionId || undefined,
  }
  s.meta.published = record
  db.saveMeta(s)
  return { ...published, record }
}
