import { lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { parse } from 'yaml'
import { z } from 'zod'
import { digest, ensure, sha, slug } from '@llmbench/common'
import { optionsSchema } from '@llmbench/model'
import { effectiveHarnessConfig, harnessConfigSchema } from '@llmbench/harness'
import { questionId, type QuestionCatalog } from '../engine/questions/types.ts'
import { executionIdentity, profileIdentity } from '../engine/experiments/attempt.ts'
import type { Profile } from '../engine/experiments/types.ts'

// A public profile retains fields that participate in the effective configuration
// fingerprint. Connection names, addresses, tariffs and credentials stay local.
const int = z.int().nonnegative()
const parameters = z.strictObject(optionsSchema.shape).pick({
  api: true,
  model: true,
  effort: true,
  thinking: true,
  stream: true,
  streamUsage: true,
  maxTokens: true,
  tokenField: true,
  temperature: true,
  timeout: true,
})
const profileSchema = z.strictObject({
  id: digest,
  engine: int.positive(),
  modelId: slug,
  options: parameters,
  config: harnessConfigSchema,
  endpointHash: digest,
  promptHash: digest,
})
export function publicProfile(p: Profile, modelId: string) {
  ensure(p.mode === 'live' && p.options && p.model === p.options.model, '仅可收录真实模型作答')
  const config = effectiveHarnessConfig(p.config)
  // Restore deterministic defaults for disabled capabilities. Their inactive
  // values may differ between two runs that share the same effective profile.
  return profileSchema.parse({
    id: p.id,
    engine: p.engine,
    modelId,
    options: parameters.strip().parse(p.options),
    config: {
      ...config,
      limits: { ...config.limits, toolLimits: p.config.limits.toolLimits ?? {} },
    },
    endpointHash: p.endpointHash,
    promptHash: p.promptHash,
  })
}
const usage = z.strictObject({
  input: int.nullable(),
  output: int.nullable(),
  turns: int,
  toolCalls: int,
})
export const publicAttempt = z.strictObject({
  id: z.uuid(),
  digest,
  profileId: digest,
  executionId: digest,
  retryOf: z.uuid().optional(),
  questionId,
  version: int.positive(),
  contentHash: digest,
  source: z.enum(['managed', 'imported', 'external']),
  startedAt: int,
  elapsedSeconds: z.number().nonnegative(),
  usage,
  status: z.enum(['submitted', 'zero']),
  answer: z.json().optional(),
  programHash: digest.optional(),
  artifact: digest.optional(),
})
export const publicEvaluation = z
  .strictObject({
    attemptId: z.uuid(),
    graderVersion: z.string().regex(/^[a-z0-9-]+-[a-f0-9]{64}$/),
    source: z.literal('verified'),
    score: z.number().nonnegative(),
    maxScore: z.number().positive(),
    passed: z.boolean(),
    program: z.strictObject({ passed: int, total: int.positive() }).optional(),
  })
  .refine((e) => e.score <= e.maxScore && (!e.program || e.program.passed <= e.program.total))
const call = z.strictObject({
  name: z.string(),
  arguments: z.string(),
  ok: z.boolean(),
  output: z.json().optional(),
  durationMs: z.number().nonnegative(),
})
export const publicArtifact = z.strictObject({
  systemPrompt: z.string().optional(),
  program: z.string().optional(),
  turns: z
    .array(
      z.strictObject({
        index: int.positive(),
        content: z.string(),
        reasoning: z.string(),
        durationMs: z.number().nonnegative(),
        tools: z.array(call).optional(),
      }),
    )
    .optional(),
})
export const manifestSchema = z.strictObject({
  version: z.literal(1),
  id: z.uuid(),
  created: int,
  count: int.positive(),
  attemptsHash: digest,
  evaluationsHash: digest,
  profiles: z.record(digest, digest),
})
export type PublicProfile = z.infer<typeof profileSchema>
export type PublicAttempt = z.infer<typeof publicAttempt>
export type PublicEvaluation = z.infer<typeof publicEvaluation>
export type PublicArtifact = z.infer<typeof publicArtifact>
export type Manifest = z.infer<typeof manifestSchema>

export function submissionPath(manifest: Manifest) {
  const date = new Date(manifest.created).toISOString().slice(0, 7).replace('-', '/')
  return 'submissions/' + date + '/' + manifest.id
}

function names(folder: string): string[] {
  const dir = lstatSync(folder, { throwIfNoEntry: false })
  if (!dir) return []
  ensure(dir.isDirectory(), '成绩目录无效或包含符号链接')
  return readdirSync(folder)
    .filter((n) => !n.startsWith('.'))
    .sort()
}

function file(path: string) {
  ensure(lstatSync(path).isFile(), '收录文件无效或包含符号链接')
  return readFileSync(path, 'utf8')
}
const jsonLines = (path: string) =>
  file(path)
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
function write(path: string, value: unknown) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
}

type Result = PublicAttempt & {
  evaluation: PublicEvaluation
  modelId: string
  publicationId: string
  current: boolean
}

// The same strict reader powers the local conflict check and the static build.
// Old question versions stay inspectable but are flagged as historical.
export async function readPublications(
  content: string,
  modelIds: Set<string>,
  catalog: QuestionCatalog,
  output?: string,
) {
  const root = join(content, 'question-results')
  const profiles = new Map<string, PublicProfile>()
  const manifests = new Map<string, Manifest>()
  const records = new Map<string, Result>()
  const questions = new Map(catalog.questions.map((q) => [q.id, q]))
  const used = new Set<string>()
  const artifacts = new Set<string>()
  for (const name of names(root))
    ensure(name === 'profiles' || name === 'submissions', '未知成绩目录 ' + name)
  for (const name of names(join(root, 'profiles'))) {
    const p = profileSchema.parse(JSON.parse(file(join(root, 'profiles', name))))
    ensure(p.id + '.json' === name && modelIds.has(p.modelId), '配置文件名有误或模型未注册 ' + name)
    ensure(
      p.id ===
        (await profileIdentity({
          ...p,
          mode: 'live',
          model: p.options.model,
          options: optionsSchema.parse(p.options),
        })),
      '公开配置摘要不匹配 ' + name,
    )
    profiles.set(p.id, p)
  }
  const submissions = join(root, 'submissions')
  async function readSubmission(path: string) {
    const folder = join(root, path)
    const files = names(folder)
    ensure(
      files.every((f) =>
        ['manifest.yaml', 'attempts.jsonl', 'evaluations.jsonl', 'artifacts'].includes(f),
      ),
      '收录目录包含非公开文件',
    )
    const m = manifestSchema.parse(parse(file(join(folder, 'manifest.yaml')), { maxAliasCount: 0 }))
    ensure(submissionPath(m) === path && !manifests.has(m.id), '收录路径有误或 ID 重复')
    manifests.set(m.id, m)
    const attempts = z.array(publicAttempt).parse(jsonLines(join(folder, 'attempts.jsonl')))
    const evaluations = z
      .array(publicEvaluation)
      .parse(jsonLines(join(folder, 'evaluations.jsonl')))
    ensure(
      attempts.length === m.count &&
        evaluations.length === m.count &&
        (await sha(attempts)) === m.attemptsHash &&
        (await sha(evaluations)) === m.evaluationsHash,
      '收录清单数量或摘要有误 ' + m.id,
    )
    const extras = new Set(names(join(folder, 'artifacts')))
    const seenProfiles = new Set<string>()
    for (const [i, a] of attempts.entries()) {
      const e = evaluations[i]
      const p = profiles.get(a.profileId)
      ensure(
        p && e.attemptId === a.id && !records.has(a.id),
        '作答重复、配置缺失或评分不匹配 ' + a.id,
      )
      if (!seenProfiles.has(p.id)) {
        ensure((await sha(p)) === m.profiles[p.id], '收录配置摘要有误')
        seenProfiles.add(p.id)
        used.add(p.id)
      }
      ensure(
        a.executionId ===
          (await executionIdentity(p.id, {
            id: a.questionId,
            title: '',
            version: a.version,
            contentHash: a.contentHash,
          })),
        '执行记录摘要有误 ' + a.id,
      )
      ensure(
        a.status === 'submitted' || (a.answer === undefined && e.score === 0 && !e.passed),
        '无效交卷不可得分',
      )
      ensure(!e.program || a.programHash, '程序成绩缺少源码摘要')
      if (a.artifact) {
        const filename = a.artifact + '.json'
        extras.delete(filename)
        const artifact = publicArtifact.parse(JSON.parse(file(join(folder, 'artifacts', filename))))
        ensure((await sha(artifact)) === a.artifact, '附件摘要有误')
        if (artifact.program !== undefined)
          ensure(
            (await sha(artifact.program)) === a.programHash && e.program,
            '程序未复测或源码摘要有误',
          )
        if (artifact.systemPrompt !== undefined)
          ensure((await sha(artifact.systemPrompt)) === p.promptHash, '系统提示词摘要有误')
        if (output && !artifacts.has(a.artifact))
          write(join(output, 'artifacts', filename), artifact)
        artifacts.add(a.artifact)
      }
      const q = questions.get(a.questionId)
      const current =
        !!q &&
        q.version === a.version &&
        q.contentHash === a.contentHash &&
        e.graderVersion.endsWith('-' + q.gradingHash)
      records.set(a.id, { ...a, evaluation: e, publicationId: m.id, modelId: p.modelId, current })
    }
    ensure(
      !extras.size && seenProfiles.size === Object.keys(m.profiles).length,
      '存在未引用的公开附件或配置',
    )
  }
  for (const year of names(submissions)) {
    ensure(/^\d{4}$/.test(year), '收录年份目录有误')
    for (const month of names(join(submissions, year))) {
      ensure(/^\d{2}$/.test(month), '收录月份目录有误')
      for (const id of names(join(submissions, year, month)))
        await readSubmission('submissions/' + year + '/' + month + '/' + z.uuid().parse(id))
    }
  }
  ensure(profiles.size === used.size, '存在未引用的公开配置')
  const publications = Array.from(manifests.values()).sort((a, b) => b.created - a.created)
  if (output) {
    const rows = [...records.values()].sort(
      (a, b) => a.startedAt - b.startedAt || a.id.localeCompare(b.id),
    )
    function group(folder: string, key: 'modelId' | 'questionId') {
      const index = new Map<string, Result[]>()
      for (const r of rows) {
        if (!index.has(r[key])) index.set(r[key], [])
        index.get(r[key])!.push(r)
      }
      return [...index]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([id, items]) => {
          write(join(output!, folder, id + '.json'), items)
          return { id, count: items.length, current: items.filter((r) => r.current).length }
        })
    }
    write(join(output, 'profiles.json'), [...profiles.values()])
    write(join(output, 'catalog.json'), {
      version: 1,
      count: rows.length,
      models: group('models', 'modelId'),
      questions: group('questions', 'questionId'),
      publications: publications.map(({ id, created, count }) => ({ id, created, count })),
    })
  }
  return { records, profiles, publications }
}
