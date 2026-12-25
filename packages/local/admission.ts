import { lstatSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { stringify } from 'yaml'
import { z } from 'zod'
import { modelRegistry } from '@llmbench/publishing/models'
import { withBuildLock } from '@llmbench/publishing/lock'
import { readQuestions } from '@llmbench/publishing/questions'
import {
  manifestSchema,
  publicArtifact,
  publicAttempt,
  publicEvaluation,
  publicProfile,
  readPublications,
  submissionPath,
  type Manifest,
  type PublicArtifact,
  type PublicAttempt,
  type PublicEvaluation,
  type PublicProfile,
} from '@llmbench/publishing/question-results'
import {
  attemptDigest,
  executionIdentity,
  outcome,
  profileIdentity,
  submittedProgram,
  withoutProgram,
  currentEvaluation,
  sameQuestion,
  type AttemptRecord,
  type Evaluation,
  type TestRun,
} from '@llmbench/experiments'
import { gradeRecord, createQuestionTask, graderVersion, type Question } from '@llmbench/catalog'
import { createNodeSandbox } from '@llmbench/harness/node'
import { questionConfigErrors } from '@llmbench/questions'
import { canonical, ensure, sha, slug } from '@llmbench/common'
import type { Workspace } from './workspace.ts'

const selection = z.strictObject({
  items: z
    .array(z.strictObject({ id: z.uuid(), modelId: slug }))
    .min(1)
    .max(500),
  confirmSource: z.boolean().default(false),
  verifyPrograms: z.boolean().default(false),
  answers: z.boolean().default(true),
  prompts: z.boolean().default(false),
  replies: z.boolean().default(false),
  tools: z.boolean().default(false),
  programs: z.boolean().default(false),
})
type Selection = z.infer<typeof selection>
type Review = {
  manifest: Manifest
  profiles: PublicProfile[]
  attempts: PublicAttempt[]
  evaluations: PublicEvaluation[]
  artifacts: Record<string, PublicArtifact>
}

function registry(content: string) {
  const models = new Map<string, string>()
  for (const m of modelRegistry(content).values()) if (!m.example) models.set(m.id, m.name)
  return models
}

async function verifyFrozen(record: AttemptRecord, run: TestRun, q: Question) {
  const { attempt: a, snapshot, frozen } = record
  const ref = run.questions.find((item) => item.id === a.questionId)
  ensure(ref && sameQuestion(q, ref), '题目版本已变化或不在批次中')
  ensure(
    run.profile.mode === 'live' &&
      run.profile.id === a.profileId &&
      (await profileIdentity(run.profile)) === a.profileId,
    '模型配置不匹配',
  )
  ensure((await executionIdentity(a.profileId, q)) === a.executionId, '执行配置摘要不匹配')
  ensure(
    a.status === outcome(a.termination, a.answerSource) &&
      (a.status === 'submitted' || a.status === 'zero'),
    '尚未完成可评分作答',
  )
  ensure((await attemptDigest(record)) === a.digest, '冻结作答摘要不匹配')
  ensure(!questionConfigErrors(q, run.profile.config).length, '作答配置不符合题目要求')
  ensure(
    snapshot &&
      (await sha(snapshot)) === a.snapshotHash &&
      canonical(snapshot) ===
        canonical(createQuestionTask(q).createSession(run.profile.config.capabilities).input),
    '缺少可核对的题面快照或题面不一致',
  )
  if (a.programHash) {
    ensure(q.type === 'blackbox', '普通题不接受程序成绩')
    const code = submittedProgram(frozen.answer)
    if (code !== undefined) ensure((await sha(code)) === a.programHash, '提交程序摘要不匹配')
  }
  if (run.profile.systemPrompt !== undefined)
    ensure((await sha(run.profile.systemPrompt)) === run.profile.promptHash, '系统提示词摘要不匹配')
}

function optionalData(request: Selection, run: TestRun, record: AttemptRecord) {
  const { trace, attempt: a } = record
  const data: Record<string, unknown> = {}
  if (request.prompts && run.profile.systemPrompt) data.systemPrompt = run.profile.systemPrompt
  if (request.programs && a.programHash) {
    const code = submittedProgram(record.frozen.answer)
    ensure(code !== undefined && request.verifyPrograms, '公开程序需提供并复测源码')
    data.program = code
  }
  if (request.replies) {
    ensure(trace, '缺少可公开的回复记录')
    ensure(!a.programHash || data.program, '程序可能出现在回复中，请先授权复测并公开源码')
    // No protocol envelopes, request headers, frozen evidence, hidden tests, VFS,
    // raw errors, memory or context snapshots can cross this boundary.
    data.turns = trace.turns.map((t) => ({
      index: t.index,
      content: t.content,
      reasoning: t.reasoning,
      durationMs: t.durationMs,
      tools: request.tools
        ? t.toolCalls.map((c) => ({
            name: c.name,
            arguments: c.arguments,
            ok: c.ok,
            output: c.output,
            durationMs: c.durationMs,
          }))
        : undefined,
    }))
  }
  return Object.keys(data).length ? publicArtifact.parse(data) : undefined
}

// Only install new paths. Independent repetitions have distinct attempt IDs.
async function install(
  content: string,
  review: Review,
  known: Map<string, PublicProfile>,
  rebuild: () => Promise<unknown>,
) {
  const root = join(content, 'question-results')
  const stage = join(root, '.stage-' + crypto.randomUUID())
  const folder = join(root, submissionPath(review.manifest))
  const added: string[] = []
  let installed = false
  function make(path: string) {
    const prev = lstatSync(path, { throwIfNoEntry: false })
    if (prev) ensure(prev.isDirectory(), '收录目录包含符号链接或无效路径')
    else mkdirSync(path)
  }
  make(root)
  make(join(root, 'profiles'))
  make(join(root, 'submissions'))
  make(dirname(dirname(folder)))
  make(dirname(folder))
  ensure(!lstatSync(folder, { throwIfNoEntry: false }), '收录编号已存在')
  mkdirSync(stage)
  const save = (name: string, text: string) =>
    writeFileSync(join(stage, name), text, { flag: 'wx' })
  try {
    const lines = (rows: unknown[]) => rows.map((r) => JSON.stringify(r)).join('\n') + '\n'
    save('manifest.yaml', stringify(review.manifest))
    save('attempts.jsonl', lines(review.attempts))
    save('evaluations.jsonl', lines(review.evaluations))
    if (Object.keys(review.artifacts).length) {
      mkdirSync(join(stage, 'artifacts'))
      for (const [hash, value] of Object.entries(review.artifacts))
        save('artifacts/' + hash + '.json', JSON.stringify(value) + '\n')
    }
    for (const profile of review.profiles) {
      if (known.has(profile.id)) continue
      const path = join(root, 'profiles', profile.id + '.json')
      const tmp = join(stage, profile.id + '.json')
      writeFileSync(tmp, JSON.stringify(profile, null, 2) + '\n', { flag: 'wx' })
      ensure(!lstatSync(path, { throwIfNoEntry: false }), '公开配置已存在')
      renameSync(tmp, path)
      added.push(path)
    }
    renameSync(stage, folder)
    installed = true
    await rebuild()
  } catch (e) {
    rmSync(installed ? folder : stage, { recursive: true, force: true })
    for (const path of added) rmSync(path, { force: true })
    throw e
  }
}

export class Admission {
  private db: Workspace
  private content: string
  private pending = new Map<string, { review: Review; grades: Evaluation[] }>()
  constructor(db: Workspace) {
    this.db = db
    this.content = join(db.repo, 'content')
  }
  private async state(fresh = false) {
    const { catalog, questions } = fresh
      ? await readQuestions(this.content)
      : await this.db.questions()
    const models = registry(this.content)
    const history = await readPublications(this.content, new Set(models.keys()), catalog)
    const byId = new Map(questions.filter((q) => q.status === 'active').map((q) => [q.id, q]))
    const { runs, rows } = this.db.library()
    const byRun = new Map(runs.map((r) => [r.id, r]))
    return { byId, byRun, rows, models, ...history }
  }
  private async list() {
    const { byId, byRun, rows, models, records, profiles, publications } = await this.state()
    const items = rows.map((a) => {
      const run = byRun.get(a.runId)!
      const q = byId.get(a.questionId)
      const ref = run.questions.find((r) => r.id === a.questionId)
      const source = this.db.source(a.id)
      const published = records.get(a.id)
      const reason = published
        ? published.digest === a.digest
          ? '已收录'
          : '作答编号冲突'
        : run.profile.mode !== 'live' || source === 'demo' || source === 'manual'
          ? '演示与手动作答仅供调试'
          : a.status !== 'zero' && a.status !== 'submitted'
            ? '无可评分作答'
            : !ref || !q || !sameQuestion(q, ref)
              ? '题目已停用或版本不同'
              : ''
      const modelId =
        profiles.get(a.profileId)?.modelId ??
        this.db.get<string>('modelMapping', run.id) ??
        [...models].find(
          ([id, name]) => id === run.profile.model || name === run.profile.model,
        )?.[0]
      return {
        id: a.id,
        runId: run.id,
        source,
        reason,
        model: run.profile.model,
        modelId,
        mapped: profiles.has(a.profileId),
        startedAt: a.startedAt,
        title: run.title,
        questionId: a.questionId,
        version: ref?.version,
        profileId: a.profileId,
        retryOf: a.retryOf,
        program: !!a.programHash,
        score: a.evaluation?.grade?.score,
        maxScore: a.evaluation?.grade?.maxScore,
      }
    })
    return {
      items,
      models: [...models].map(([id, name]) => ({ id, name })),
      publications: publications.map(({ id, count, created }) => ({ id, count, created })),
    }
  }

  private async preview(request: Selection) {
    ensure(
      new Set(request.items.map((x) => x.id)).size === request.items.length,
      '请勿重复选择作答',
    )
    ensure(!request.tools || request.replies, '公开工具轨迹时需一并公开回复')
    ensure(request.answers || !request.replies, '隐藏答案时不可公开回复或工具轨迹')
    const state = await this.state(true)
    const profiles = new Map<string, PublicProfile>()
    const attempts: PublicAttempt[] = []
    const evaluations: PublicEvaluation[] = []
    const artifacts: Review['artifacts'] = {}
    const grades: Evaluation[] = []
    const warnings: string[] = []
    for (const { id, modelId } of request.items) {
      const record = this.db.load(id, request.replies)
      const { attempt: a, frozen } = record
      const source = this.db.source(id)
      const run = state.byRun.get(a.runId)
      const q = state.byId.get(a.questionId)
      const existing = state.records.get(id)
      ensure(!existing, existing?.digest === a.digest ? '该作答已收录' : '作答编号冲突')
      ensure(q && run, '批次不存在或题目已停用')
      ensure(
        source !== 'manual' && source !== 'demo' && run.profile.mode === 'live',
        '手动或演示作答不可收录',
      )
      ensure(source === 'managed' || request.confirmSource, '请先确认导入或外部作答的来源')
      ensure(state.models.has(modelId), '请先映射到正式登记的模型')
      await verifyFrozen(record, run, q)
      const p = publicProfile(run.profile, modelId)
      const old = profiles.get(p.id) ?? state.profiles.get(p.id)
      ensure(!old || canonical(old) === canonical(p), '相同配置对应不同模型，请检查映射')
      profiles.set(p.id, p)
      const check = await gradeRecord(q, record, createNodeSandbox(), !request.verifyPrograms)
      const g = check.grade
      ensure(g, check.error || '本地复判失败')
      check.source = 'verified'
      grades.push(check)
      const previous =
        record.evaluations.findLast((e) => e.source === 'imported') ??
        currentEvaluation(record.evaluations)
      const oldGrade = previous?.grade
      const label = a.questionId + ' · ' + a.id.slice(0, 8)
      if (
        oldGrade &&
        (oldGrade.score !== g.score ||
          oldGrade.maxScore !== g.maxScore ||
          oldGrade.passed !== g.passed ||
          (oldGrade.metrics?.programAccuracy !== undefined &&
            g.metrics?.programAccuracy !== undefined &&
            oldGrade.metrics.programAccuracy !== g.metrics.programAccuracy))
      )
        warnings.push(label + ' 复判结果与原评分不同，以本次复判为准')
      if (check.programSkipped) warnings.push(label + ' 程序未复测，仅收录预测成绩')
      const artifact = optionalData(request, run, record)
      const hash = artifact && (await sha(artifact))
      if (hash && artifact) artifacts[hash] = artifact
      const { input, output, turns, toolCalls } = a.usage
      attempts.push(
        publicAttempt.parse({
          id,
          digest: a.digest,
          profileId: p.id,
          executionId: a.executionId,
          retryOf: a.retryOf,
          questionId: q.id,
          version: q.version,
          contentHash: q.contentHash,
          source,
          startedAt: a.startedAt,
          elapsedSeconds: a.elapsedSeconds,
          usage: { input, output, turns, toolCalls },
          status: a.status,
          programHash: a.programHash,
          artifact: hash,
          answer: request.answers
            ? a.programHash
              ? withoutProgram(frozen.answer)
              : frozen.answer
            : undefined,
        }),
      )
      evaluations.push(
        publicEvaluation.parse({
          attemptId: id,
          graderVersion: check.graderVersion,
          source: 'verified',
          score: g.score,
          maxScore: g.maxScore,
          passed: g.passed,
          program: g.metrics?.programTotal
            ? { passed: g.metrics.programPassed, total: g.metrics.programTotal }
            : undefined,
        }),
      )
    }
    const manifest = manifestSchema.parse({
      id: crypto.randomUUID(),
      version: 1,
      created: Date.now(),
      count: attempts.length,
      attemptsHash: await sha(attempts),
      evaluationsHash: await sha(evaluations),
      profiles: Object.fromEntries(
        await Promise.all([...profiles.values()].map(async (p) => [p.id, await sha(p)])),
      ),
    })
    const review = { manifest, profiles: [...profiles.values()], attempts, evaluations, artifacts }
    this.db.assertPublic(review)
    ensure(
      Buffer.byteLength(JSON.stringify(review)) <= 16 * 1024 * 1024,
      '预览超过 16 MiB，请分批收录或减少公开附件',
    )
    const token = crypto.randomUUID()
    if (this.pending.size >= 4) this.pending.delete(this.pending.keys().next().value!)
    this.pending.set(token, { review: structuredClone(review), grades })
    return { token, warnings, review, path: 'content/question-results/' + submissionPath(manifest) }
  }
  private async publish(token: string) {
    const pending = this.pending.get(token)
    ensure(
      pending && Date.now() - pending.review.manifest.created < 900_000,
      '请重新预览后确认收录',
    )
    this.pending.delete(token)
    const { review, grades } = pending
    const { manifest } = review
    return withBuildLock(this.db.repo, async (rebuild) => {
      const { byId, byRun, records, profiles, models } = await this.state(true)
      for (const [i, a] of review.attempts.entries()) {
        ensure(!records.has(a.id), '作答已收录或编号冲突')
        const record = this.db.load(a.id, false)
        const q = byId.get(a.questionId)
        const run = byRun.get(record.attempt.runId)
        ensure(
          record.attempt.digest === a.digest &&
            this.db.source(a.id) === a.source &&
            q &&
            run &&
            graderVersion(q) === review.evaluations[i].graderVersion,
          '题目、作答或评分规则已变化，请重新预览',
        )
        await verifyFrozen(record, run, q)
      }
      for (const p of review.profiles) {
        const prev = profiles.get(p.id)
        ensure(
          models.has(p.modelId) && (!prev || canonical(prev) === canonical(p)),
          '已登记模型或配置映射发生变化',
        )
      }
      this.db.assertPublic(review)
      const backup = this.db.backup()
      await install(this.content, review, profiles, rebuild)
      let warning = ''
      try {
        this.db.transaction(() => {
          for (const grade of grades) this.db.saveEvaluation(grade)
          this.db.put('publications', manifest.id, manifest)
        })
      } catch {
        warning = '正式成绩已收录，本地评分历史未同步。请检查工作区存储。'
      }
      return {
        id: manifest.id,
        count: manifest.count,
        backup,
        path: 'content/question-results/' + submissionPath(manifest),
        warning,
      }
    })
  }
  async handle(action: string, payload: unknown) {
    switch (action) {
      case 'list':
        return this.list()
      case 'preview':
        return this.preview(selection.parse(payload))
      case 'publish':
        return this.publish(
          z.strictObject({ token: z.uuid(), confirm: z.literal(true) }).parse(payload).token,
        )
      default:
        throw Error('未知收录操作')
    }
  }
}
export type AdmissionList = Awaited<ReturnType<Admission['list']>>
export type AdmissionPreview = Awaited<ReturnType<Admission['preview']>>
export type AdmissionReceipt = Awaited<ReturnType<Admission['publish']>>
