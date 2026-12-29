import { z } from 'zod'
import { ensure, sha } from '@llmbench/common'
import { harnessConfigSchema } from 'web-harness'
import { graderVersion, preflightJob } from '@llmbench/catalog'
import { questionId } from '@llmbench/questions'
import {
  DEFAULT_BATCH_RETRIES,
  maxModelRequests,
  createRun,
  executionIdentity,
  makeProfile,
  type TestRun,
} from '@llmbench/experiments'
import type { Workspace } from './workspace.ts'
import type { Connections } from './connections.ts'

const label = z.string().trim().min(1).max(200)
const cap = z.int().positive().optional()
const limits = z.strictObject({
  requests: cap,
  tokens: cap,
  amount: z.number().positive().optional(),
  seconds: cap,
  failures: cap,
})
const entry = z.strictObject({
  modelId: z.uuid(),
  name: label,
  config: harnessConfigSchema,
  systemPrompt: z.string().max(262144).default(''),
})
export const planSchema = z
  .strictObject({
    title: label,
    questions: z
      .array(questionId)
      .min(1)
      .max(2000)
      .refine((ids) => new Set(ids).size === ids.length, '请移除重复题目'),
    entries: z.array(entry).min(1).max(100),
    repeat: z.int().min(1).max(50).default(1),
    order: z.enum(['round', 'config', 'shuffle']).default('round'),
    seed: z.int().default(1),
    missing: z.boolean().default(false),
    retries: z.int().min(0).max(5).default(DEFAULT_BATCH_RETRIES),
    caps: limits.default({}),
  })
  .refine(
    (p) => p.questions.length * p.entries.length * p.repeat <= 10000,
    '单次计划最多 10000 份作答',
  )
export type MatrixPlan = z.infer<typeof planSchema>
export interface SavedPlan {
  id: string
  plan: MatrixPlan
}
export interface Job {
  id: string
  experiment: string
  runId: string
  questionId: string
  modelId: string
  order: number
  state: 'queued' | 'running' | 'done' | 'failed' | 'interrupted' | 'cancelled'
  /** A queued job on hold must not be dispatched when a sibling batch resumes. */
  held?: boolean
  attempts: string[]
  retries: number
  nextAt?: number
  reason?: string
  uncertain?: boolean
  wait: number
}
export interface MatrixRun {
  id: string
  title: string
  created: number
  updated: number
  state: 'running' | 'paused' | 'completed' | 'stopped'
  runIds: string[]
  retries: number
  caps: MatrixPlan['caps']
  reason?: string
  requests: number
  input: number
  output: number
  amount: number | null
  failures: number
}
export type TaskView = MatrixRun & {
  jobs: Job[]
  runs: { id: string; title: string; state: string }[]
}
export interface Preview {
  stamp: string
  errors: string[]
  count: number
  runs: number
  skipped: number
  requests: number
  sequence: string[]
}
export const settingsSchema = z.strictObject({
  concurrency: z.int().min(1).max(32).default(4),
  rpm: z.int().min(0).max(6000).default(0),
  autoResume: z.boolean().default(false),
})
export type MatrixSettings = z.infer<typeof settingsSchema>

function shuffled<T>(items: T[], seed: number) {
  let n = seed >>> 0
  for (let i = items.length - 1; i > 0; i--) {
    n = (Math.imul(n, 1664525) + 1013904223) >>> 0
    const j = Math.floor((n / 2 ** 32) * (i + 1))
    ;[items[j], items[i]] = [items[i], items[j]]
  }
  return items
}

export async function expand(db: Workspace, connections: Connections, plan: MatrixPlan) {
  db.assertPublic(plan)
  const errors: string[] = []
  const id = crypto.randomUUID()
  const questions = await Promise.all(plan.questions.map((q) => db.question(q)))
  const matrix: MatrixRun = {
    id,
    title: plan.title,
    created: Date.now(),
    updated: Date.now(),
    state: 'running',
    runIds: [],
    retries: plan.retries,
    caps: plan.caps,
    requests: 0,
    input: 0,
    output: 0,
    amount: 0,
    failures: 0,
  }
  const runs: TestRun[] = []
  const jobs: Job[] = []
  const completed = new Map<string, Set<string>>()
  const eligible = new Map(questions.map((q) => [q.id, graderVersion(q)]))
  if (plan.missing)
    for (const row of db.library().rows) {
      const e = row.evaluation
      if (
        !e?.grade ||
        e.source === 'imported' ||
        e.programSkipped ||
        eligible.get(row.questionId) !== e.graderVersion ||
        db.source(row.id) !== 'managed'
      )
        continue
      const history = completed.get(row.executionId) ?? new Set<string>()
      history.add(row.runId)
      completed.set(row.executionId, history)
    }
  const profiles = new Set<string>()
  let skipped = 0,
    requests = 0
  for (const pair of plan.entries) {
    const prefix = pair.name + ' · '
    try {
      const host = connections.host(pair.modelId, new AbortController().signal)
      host.systemPrompt = pair.systemPrompt
      const profile = await makeProfile(pair.config, host)
      ensure(!profiles.has(profile.id), '存在相同的有效配置，请改用重复次数')
      profiles.add(profile.id)
      if (host.options.inputPrice == null || host.options.outputPrice == null) {
        matrix.amount = null
        ensure(!plan.caps.amount, '金额上限要求填写输入和输出单价')
      }
      const existing = plan.missing
        ? await Promise.all(
            questions.map(
              async (q) => completed.get(await executionIdentity(profile.id, q))?.size ?? 0,
            ),
          )
        : questions.map(() => 0)
      const candidate = await createRun(questions, profile, pair.name)
      for (const q of questions) {
        try {
          preflightJob(candidate, q, host)
        } catch (error) {
          errors.push(prefix + q.id + ' · ' + (error as Error).message)
        }
      }
      for (let rep = 1; rep <= plan.repeat; rep++) {
        const todo = questions.filter((_, index) => existing[index] < rep)
        skipped += questions.length - todo.length
        if (!todo.length) continue
        const run = await createRun(
          todo,
          profile,
          (plan.title + ' · ' + pair.name).slice(0, 190) + (plan.repeat > 1 ? ' #' + rep : ''),
        )
        matrix.runIds.push(run.id)
        runs.push(run)
        requests += maxModelRequests(todo.length, pair.config.limits.maxTurns, plan.retries)
        for (const question of todo)
          jobs.push({
            id: crypto.randomUUID(),
            experiment: id,
            runId: run.id,
            questionId: question.id,
            modelId: pair.modelId,
            order: 0,
            state: 'queued',
            attempts: [],
            retries: 0,
            wait: 0,
          })
      }
    } catch (error) {
      errors.push(prefix + (error as Error).message)
    }
  }
  const rank = new Map(plan.questions.map((q, i) => [q, i]))
  if (plan.order === 'round') jobs.sort((a, b) => rank.get(a.questionId)! - rank.get(b.questionId)!)
  if (plan.order === 'shuffle') shuffled(jobs, plan.seed)
  jobs.forEach((job, index) => (job.order = index))
  const names = new Map(runs.map((r) => [r.id, r.title]))
  const stamp = await sha({
    plan,
    runs: runs.map((r) => ({ profile: r.profile, questions: r.questions })),
    grading: questions.map(graderVersion),
  })
  const preview: Preview = {
    stamp,
    errors,
    count: jobs.length,
    runs: runs.length,
    skipped,
    requests,
    sequence: jobs.slice(0, 10).map((j) => j.questionId + ' · ' + names.get(j.runId)),
  }
  return { matrix, runs, jobs, preview }
}
