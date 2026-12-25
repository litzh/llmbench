import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { z } from 'zod'
import { canonical, digest, ensure, optionsSchema, sha } from '../types.ts'
import { harnessConfigSchema } from '../harness/config.ts'
import { resolveContext } from '../harness/context.ts'
import type { HarnessCaseRun, JsSandboxExecutor, TaskInput } from '../harness/types.ts'
import { questionId, type Question } from '../questions/types.ts'
import {
  attemptDigest,
  executionIdentity,
  gradeRecord,
  outcome,
  profileIdentity,
  submittedProgram,
  withoutProgram,
} from './attempt.ts'
import { pack, unpack } from './artifacts.ts'
import { sameQuestion } from './results.ts'
import type {
  AttemptRecord,
  ExportOptions,
  ImportReport,
  ResultBundle,
  ResultRow,
  TestRun,
} from './types.ts'

const uuid = z.uuid()
const number = z.number().nonnegative()
const integer = z.int().nonnegative()
const profileSchema = z.strictObject({
  id: digest,
  engine: integer,
  model: z.string().min(1),
  mode: z.enum(['live', 'demo', 'manual']),
  options: optionsSchema.optional(),
  endpointHash: digest.optional(),
  config: harnessConfigSchema,
  promptHash: digest,
  systemPrompt: z.string().optional(),
})
export const savedPlanSchema = z.strictObject({
  id: uuid,
  title: z.string().min(1),
  questions: z.array(questionId).min(1),
  profile: profileSchema,
  created: integer,
})
const runSchema = z.strictObject({
  id: uuid,
  title: z.string().min(1),
  created: integer,
  updated: integer,
  profileId: digest,
  questions: z
    .array(
      z.strictObject({
        id: questionId,
        title: z.string(),
        version: integer.positive(),
        contentHash: digest,
      }),
    )
    .min(1),
})
const usage = z.strictObject({
  input: integer.nullable(),
  output: integer.nullable(),
  turns: integer,
  toolCalls: integer,
  jsCalls: integer,
  memoryOps: integer,
  vfsOps: integer,
  chargedToolCalls: integer.optional(),
  proposedCalls: integer.optional(),
  rejectedCalls: integer.optional(),
  skippedCalls: integer.optional(),
  meteredTurns: integer.optional(),
})
const termination = z.enum([
  'submitted',
  'text',
  'timeout',
  'aborted',
  'request_timeout',
  'request_error',
  'protocol_error',
  'truncated',
  'invalid_answer',
  'missing_submission',
  'stage_incomplete',
  'turn_limit',
  'tool_limit',
  'consecutive_errors',
  'demo_exhausted',
  'task_error',
  'context_overflow',
])
const attemptSchema = z.strictObject({
  id: uuid,
  runId: uuid,
  questionId,
  profileId: digest,
  executionId: digest,
  retryOf: uuid.optional(),
  startedAt: integer,
  finishedAt: integer,
  elapsedSeconds: number,
  usage,
  status: z.enum(['submitted', 'zero', 'aborted', 'unavailable', 'interrupted']),
  termination: termination.optional(),
  answerSource: z.enum(['submit', 'text', 'checkpoint']).optional(),
  error: z.string().optional(),
  programHash: digest.optional(),
  snapshotHash: digest.optional(),
  digest,
})
const evaluationSchema = z.strictObject({
  id: uuid,
  attemptId: uuid,
  created: integer,
  graderVersion: z.string(),
  source: z.enum(['local', 'imported', 'verified']),
  programSkipped: z.boolean().optional(),
  error: z.string().optional(),
  grade: z
    .strictObject({
      passed: z.boolean(),
      score: number,
      maxScore: number.positive(),
      summary: z.string(),
      checks: z.array(
        z.strictObject({ name: z.string(), passed: z.boolean(), detail: z.string().optional() }),
      ),
      metrics: z.record(z.string(), z.number()).optional(),
    })
    .refine((g) => g.score <= g.maxScore)
    .optional(),
})
const packedSchema = z.strictObject({
  data: z.unknown(),
  refs: z.array(z.strictObject({ path: z.array(z.string()).max(100), hash: digest })),
})
const entrySchema = z.strictObject({
  attempt: attemptSchema,
  frozen: z.strictObject({ answer: z.unknown().optional(), evidence: z.unknown().optional() }),
  snapshot: packedSchema.optional(),
  trace: z.boolean(),
})
const taskInput = z.strictObject({
  content: z.array(
    z.discriminatedUnion('type', [
      z.strictObject({ type: z.literal('text'), text: z.string() }),
      z.strictObject({ type: z.literal('json'), value: z.unknown() }),
      z.strictObject({
        type: z.literal('image'),
        data: z.string(),
        mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
      }),
    ]),
  ),
  assets: z
    .array(
      z.strictObject({
        name: z.string(),
        content: z.string(),
        model: z.boolean(),
        javascript: z.boolean(),
      }),
    )
    .optional(),
})
const format = 'llmbench-results'
const manifestSchema = z.strictObject({
  format: z.literal(format),
  version: z.literal(1),
  attemptCount: integer.positive(),
  files: z.array(
    z.strictObject({
      path: z.string(),
      size: integer,
      hash: digest,
    }),
  ),
})
const limit = 128 * 1024 * 1024
const validPath =
  /^(?:manifest\.json|(?:runs|profiles|attempts|evaluations|traces|artifacts)\/[a-f0-9-]{36,64}\.json)$/

function redactPrompt(trace: HarnessCaseRun, prompt: string | undefined) {
  if (!prompt) return trace
  // A short prompt such as "a" may also appear in identifiers, data or even
  // the answer. Only the fully rendered system instructions are private here.
  const rendered = new Set(trace.turns.map((t) => t.context?.systemPrompt).filter(Boolean))
  return JSON.parse(
    JSON.stringify(trace, (_key, v) =>
      typeof v === 'string' && rendered.has(v) ? v.replace(prompt, '[REDACTED]') : v,
    ),
  )
}

export async function exportResults(bundle: ResultBundle, options: ExportOptions = {}) {
  const files: Record<string, Uint8Array> = {}
  const assets = new Map<string, string>()
  function put(path: string, data: unknown) {
    ensure(validPath.test(path), '无效的结果文件名')
    files[path] = strToU8(JSON.stringify(data))
  }
  const runs = new Map(bundle.runs.map((r) => [r.id, r]))
  ensure(bundle.records.length, '请先选择作答')
  for (const { attempt, frozen, snapshot, trace, evaluations } of bundle.records) {
    const run = runs.get(attempt.runId)
    ensure(run && attempt.status !== 'running' && attempt.digest, '请等待当前作答结束')
    const { profile, id, title, created, updated, questions } = run
    put('profiles/' + profile.id + '.json', {
      ...profile,
      systemPrompt: options.prompts ? profile.systemPrompt : undefined,
    })
    put('runs/' + id + '.json', { id, title, created, updated, questions, profileId: profile.id })
    const omitProgram = !!attempt.programHash && !options.programs
    // Source may appear in arbitrary tool calls and model messages. Omit that trace as a unit.
    const includeTrace = !!(trace && options.traces && !omitProgram)
    const answer = omitProgram ? withoutProgram(frozen.answer) : frozen.answer
    put('attempts/' + attempt.id + '.json', {
      attempt,
      frozen: { ...frozen, answer },
      snapshot: snapshot ? await pack(snapshot, assets) : undefined,
      trace: includeTrace,
    })
    if (includeTrace)
      put(
        'traces/' + attempt.id + '.json',
        await pack(
          redactPrompt(trace!, options.prompts ? undefined : profile.systemPrompt),
          assets,
        ),
      )
    put('evaluations/' + attempt.id + '.json', evaluations)
  }
  for (const [hash, asset] of assets) put('artifacts/' + hash + '.json', asset)
  const entries = await Promise.all(
    Object.entries(files).map(async ([path, data]) => ({
      path,
      size: data.length,
      hash: await sha(data),
    })),
  )
  put('manifest.json', { format, version: 1, attemptCount: bundle.records.length, files: entries })
  ensure(
    entries.length < 12000 && Object.values(files).reduce((sum, f) => sum + f.length, 0) <= limit,
    '结果包过大，请分批导出',
  )
  return zipSync(files, { level: 4 })
}

function parseTrace(value: unknown, record: AttemptRecord): HarnessCaseRun {
  const trace = value as HarnessCaseRun
  ensure(
    trace &&
      trace.caseId === record.attempt.questionId &&
      trace.termination === record.attempt.termination &&
      Array.isArray(trace.turns) &&
      trace.turns.length <= 120 &&
      Array.isArray(trace.facts) &&
      trace.usage &&
      trace.vfs &&
      trace.memory,
    '轨迹结构无效',
  )
  ensure(
    canonical(trace.submission) === canonical(record.frozen.answer) &&
      canonical(trace.evidence) === canonical(record.frozen.evidence),
    '轨迹与交卷不一致',
  )
  for (const [i, t] of trace.turns.entries()) {
    ensure(
      t.index === i + 1 &&
        Array.isArray(t.toolCalls) &&
        typeof t.content === 'string' &&
        typeof t.reasoning === 'string',
      '轨迹轮次无效',
    )
    if (t.context) resolveContext(trace, t.context)
  }
  return trace
}

export async function readResults(bytes: Uint8Array): Promise<ResultBundle> {
  ensure(bytes.length <= limit, '结果包超过 128 MiB')
  const paths = new Set<string>()
  let total = 0
  const files = unzipSync(bytes, {
    filter(f) {
      ensure(validPath.test(f.name) && !paths.has(f.name), 'ZIP 文件名非法或重复')
      paths.add(f.name)
      ensure(paths.size <= 12000 && (total += f.originalSize) <= limit, '解压后的结果包超出限制')
      return true
    },
  })
  const read = (path: string): unknown => {
    ensure(paths.delete(path) && files[path], '结果包文件缺失或重复 ' + path)
    return JSON.parse(strFromU8(files[path]))
  }
  const manifest = manifestSchema.parse(read('manifest.json'))
  ensure(manifest.files.length === paths.size, '结果清单不完整')
  const seen = new Set<string>()
  for (const file of manifest.files) {
    const data = files[file.path]
    ensure(
      paths.has(file.path) &&
        !seen.has(file.path) &&
        data.length === file.size &&
        (await sha(data)) === file.hash,
      '结果文件校验失败 ' + file.path,
    )
    seen.add(file.path)
  }
  const group = (folder: string) =>
    Array.from(paths).filter((path) => path.startsWith(folder + '/'))
  const assets = new Map<string, string>()
  for (const path of group('artifacts')) {
    const asset = z.string().parse(read(path))
    const hash = await sha(asset)
    ensure(path === 'artifacts/' + hash + '.json', '附件摘要有误')
    assets.set(hash, asset)
  }
  const profiles = new Map<string, TestRun['profile']>()
  for (const path of group('profiles')) {
    const p = profileSchema.parse(read(path))
    ensure(
      path === 'profiles/' + p.id + '.json' && (await profileIdentity(p)) === p.id,
      '配置摘要有误',
    )
    ensure(
      p.systemPrompt === undefined || (await sha(p.systemPrompt)) === p.promptHash,
      '提示词摘要有误',
    )
    ensure(
      p.mode === 'live'
        ? p.model === p.options?.model && p.endpointHash
        : !p.options && !p.endpointHash && p.model === p.mode,
      '配置与模型不匹配',
    )
    profiles.set(p.id, p)
  }
  const runs = new Map<string, TestRun>()
  for (const path of group('runs')) {
    const { profileId, ...run } = runSchema.parse(read(path))
    const profile = profiles.get(profileId)
    ensure(
      profile &&
        path === 'runs/' + run.id + '.json' &&
        new Set(run.questions.map((q) => q.id)).size === run.questions.length,
      '批次或题目不完整',
    )
    runs.set(run.id, { ...run, profile, imported: true, state: 'completed' })
  }
  const records: AttemptRecord[] = []
  for (const path of group('attempts')) {
    const item = entrySchema.parse(read(path))
    const { attempt: a, frozen } = item
    const run = runs.get(a.runId)
    const q = run?.questions.find((q) => q.id === a.questionId)
    ensure(
      q &&
        run &&
        path === 'attempts/' + a.id + '.json' &&
        a.profileId === run.profile.id &&
        a.executionId === (await executionIdentity(a.profileId, q)),
      '作答与题目或执行配置不一致',
    )
    ensure(
      (a.status === 'interrupted'
        ? !a.termination
        : a.status === outcome(a.termination, a.answerSource)) &&
        (a.status === 'submitted') === (frozen.answer !== undefined) &&
        (a.termination === 'text'
          ? a.answerSource === 'text'
          : a.termination === 'submitted'
            ? a.answerSource === 'submit'
            : !a.answerSource || (a.termination === 'timeout' && a.answerSource === 'checkpoint')),
      '作答状态与提交不一致',
    )
    const program = submittedProgram(frozen.answer)
    if (a.programHash && program !== undefined)
      ensure((await sha(program)) === a.programHash, '程序摘要不匹配')
    ensure((await attemptDigest({ attempt: a, frozen })) === a.digest, '冻结作答摘要有误')
    const snapshot = item.snapshot
      ? taskInput.parse(unpack<TaskInput>(item.snapshot, assets))
      : undefined
    ensure(
      !a.snapshotHash || (snapshot && (await sha(snapshot)) === a.snapshotHash),
      '题面快照摘要有误',
    )
    const evaluations = z.array(evaluationSchema).parse(read('evaluations/' + a.id + '.json'))
    ensure(
      evaluations.every((e) => e.attemptId === a.id),
      '评分记录归属错误',
    )
    const record: AttemptRecord = { attempt: a, frozen, snapshot, evaluations }
    if (item.trace)
      record.trace = parseTrace(
        unpack(packedSchema.parse(read('traces/' + a.id + '.json')), assets),
        record,
      )
    records.push(record)
  }
  ensure(paths.size === 0 && records.length === manifest.attemptCount, '作答数量或附件不匹配')
  return { records, runs: Array.from(runs.values()) }
}

// Derive grades using local, reviewed question code only. No program is executed on import.
export async function inspectResults(
  bundle: ResultBundle,
  existing: { runs: TestRun[]; rows: ResultRow[] },
  lookup: (id: string) => Promise<Question | undefined>,
  sandbox: JsSandboxExecutor,
  verifyPrograms = false,
) {
  const report: ImportReport = {
    count: bundle.records.length,
    added: 0,
    duplicate: 0,
    conflict: 0,
    incompatible: 0,
    mismatch: 0,
    issues: [],
  }
  const accepted: ResultBundle = { runs: [], records: [] }
  const byId = new Map(existing.rows.map((row) => [row.id, row]))
  const local = new Map(existing.runs.map((r) => [r.id, r]))
  const runs = new Map(bundle.runs.map((r) => [r.id, r]))
  for (const record of bundle.records) {
    const a = record.attempt
    const old = byId.get(a.id)
    const run = runs.get(a.runId)!
    const oldRun = local.get(a.runId)
    const label = a.questionId + ' · ' + a.id.slice(0, 8) + ' '
    if (old && old.digest === a.digest) {
      report.duplicate++
      continue
    }
    if (
      old ||
      (oldRun &&
        (!oldRun.imported ||
          oldRun.profile.id !== run.profile.id ||
          canonical(oldRun.questions) !== canonical(run.questions)))
    ) {
      report.conflict++
      report.issues.push(label + '相同编号已有其他内容')
      continue
    }
    const saved: AttemptRecord = {
      ...record,
      evaluations: record.evaluations.map((e) => ({
        ...e,
        id: crypto.randomUUID(),
        source: 'imported',
      })),
    }
    const q = await lookup(a.questionId)
    if (
      !q ||
      !sameQuestion(
        q,
        run.questions.find((x) => x.id === a.questionId)!,
      )
    ) {
      report.incompatible++
      report.issues.push(label + '题目版本不可用，仅保留历史记录')
    } else if (a.status === 'submitted' || a.status === 'zero') {
      const verified = await gradeRecord(q, record, sandbox, !verifyPrograms)
      verified.source = 'verified'
      const claimed = saved.evaluations.at(-1)?.grade
      if (
        !verified.grade ||
        (claimed &&
          (claimed.score !== verified.grade.score ||
            claimed.maxScore !== verified.grade.maxScore ||
            claimed.passed !== verified.grade.passed ||
            (verifyPrograms &&
              !verified.programSkipped &&
              claimed.metrics?.programAccuracy !== undefined &&
              claimed.metrics.programAccuracy !== verified.grade.metrics?.programAccuracy)))
      ) {
        report.mismatch++
        report.issues.push(
          label + (verified.error ? '复判失败 ' + verified.error : '原评分与复判不一致'),
        )
      }
      saved.evaluations.push(verified)
    }
    if (!accepted.runs.includes(run)) accepted.runs.push(run)
    accepted.records.push(saved)
    report.added++
  }
  return { report, accepted }
}
