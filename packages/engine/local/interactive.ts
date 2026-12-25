import { z } from 'zod'
import { ensure, canonical } from '@llmbench/common'
import { optionsSchema } from '@llmbench/model'
import {
  createAgentSession,
  createHarnessRun,
  harnessConfigSchema,
  isAgentSession,
  runHarnessScenario,
  sendAgentMessage,
  type HarnessRunHost,
  type HarnessRunRecord,
  type ManualDecision,
  type ManualView,
  type TaskContent,
  summarizeRunRow,
} from '@llmbench/harness'
import { getScenario } from '@llmbench/harness/testing'
import { createNodeSandbox } from '@llmbench/harness/node'
import { createRun, makeProfile } from '../experiments/attempt.ts'
import { prepareQueue } from '../experiments/queue.ts'
import type { TestRun } from '../experiments/types.ts'
import type { Matrix } from './matrix.ts'
import type { Workspace } from './workspace.ts'

export const setupSchema = z.strictObject({
  mode: z.enum(['live', 'demo', 'manual']),
  config: harnessConfigSchema,
  scenarioId: z.string().max(100),
  systemPrompt: z.string().max(1024 * 1024),
  unsupported: z
    .strictObject({ tools: z.boolean().optional(), images: z.boolean().optional() })
    .optional(),
  draft: z.strictObject({
    profile: z.string(),
    base: z.string(),
    options: optionsSchema.or(
      z
        .object({ model: z.literal('') })
        .transform(() => ({ ...optionsSchema.parse({ model: 'offline' }), model: '' })),
    ),
  }),
})
export type LocalSetup = z.infer<typeof setupSchema>
type Activity = {
  id: string
  kind: 'chat' | 'batch'
  controller: AbortController
  pausing: boolean
  attemptId?: string
  pending?: { token: string; view: ManualView; submit: (v: ManualDecision) => void }
  text: string
  task?: Promise<void>
}

export class Interactive {
  private db: Workspace
  private matrix: Matrix
  private current = new Map<string, Activity>()
  private failures = new Map<string, string>()
  constructor(db: Workspace, matrix: Matrix) {
    this.db = db
    this.matrix = matrix
  }
  status() {
    return Array.from(this.current.values(), ({ id, kind, attemptId, pausing, pending }) => ({
      id,
      kind,
      attemptId,
      pausing,
      pending: pending && { token: pending.token, view: pending.view },
    }))
  }
  // Keep only the current uncommitted text in memory, for tabs that reconnect mid-turn.
  deltas() {
    return Array.from(this.current.values())
      .filter((a) => a.text)
      .map(({ id, text }) => ({ id, text }))
  }
  active(id: string) {
    return this.current.has(id)
  }
  private init(id: string, kind: Activity['kind'], controller: AbortController): Activity {
    ensure(!this.active(id), '该记录仍在执行中')
    return { id, kind, controller, text: '', pausing: false }
  }
  private run(activity: Activity, execute: () => Promise<unknown>) {
    const { id } = activity
    ensure(!this.active(id), '重复启动任务')
    this.current.set(id, activity)
    this.failures.delete(id)
    this.db.revision++
    activity.task = execute()
      .then(() => {})
      .catch((e) => {
        const error = e instanceof Error ? e.message : '执行失败'
        try {
          this.db.assertPublic(error)
          this.failures.set(id, error)
        } catch {
          this.failures.set(id, '执行异常，凭据已隐藏')
        }
      })
      .finally(() => {
        this.current.delete(id)
        this.db.revision++
      })
    return id
  }
  error(id: string) {
    return this.failures.get(id)
  }
  control(
    id: string,
    action: 'stop' | 'pause' | 'answer',
    token?: string,
    answer?: ManualDecision,
  ) {
    const activity = this.current.get(id)
    ensure(activity, '任务已结束')
    if (action === 'stop') activity.controller.abort()
    else if (action === 'pause') activity.pausing = true
    else {
      ensure(activity.pending && activity.pending.token === token && answer, '手动输入已过期')
      activity.pending.submit(answer)
    }
    this.db.revision++
  }
  private async manual(a: Activity, view: ManualView, signal: AbortSignal) {
    signal.throwIfAborted()
    return new Promise<ManualDecision>((resolve, reject) => {
      function abort() {
        reject(signal.reason)
      }
      signal.addEventListener('abort', abort, { once: true })
      a.pending = {
        token: crypto.randomUUID(),
        view,
        submit(value) {
          signal.removeEventListener('abort', abort)
          a.pending = undefined
          resolve(value)
        },
      }
      this.db.revision++
    })
  }
  host(setup: LocalSetup, controller: AbortController): HarnessRunHost {
    const { mode, draft, systemPrompt } = setup
    const signal = controller.signal
    if (mode === 'live') {
      const host = this.matrix.host(draft.profile, signal)
      ensure(
        host.baseUrl === draft.base && canonical(host.options) === canonical(draft.options),
        '连接已变化，请重新选择模型',
      )
      return { ...host, systemPrompt }
    }
    return {
      signal,
      systemPrompt,
      mode,
      options: optionsSchema.parse({ model: 'offline' }),
      sandbox: createNodeSandbox(),
    }
  }
  saveChat(record: HarnessRunRecord, setup?: LocalSetup) {
    // Ensure two checkpoints within one millisecond still invalidate open readers.
    const old = this.db.get<{ updated: number }>('summaries', record.id)
    record.updated = Math.max(record.updated, (old?.updated ?? 0) + 1)
    const summary = summarizeRunRow(record)
    this.db.transaction(() => {
      this.db.put('chats', record.id, record)
      this.db.put('summaries', record.id, summary)
      if (setup) this.db.put('chatSetup', record.id, setup)
    })
  }
  async chat(setup: LocalSetup, content: TaskContent[], existing?: string, updated?: number) {
    const { config, scenarioId, systemPrompt, mode } = setup
    const scenario = getScenario(scenarioId)
    ensure(!scenarioId || scenario, '自测项目不可用')
    ensure(scenario || mode === 'live', '普通对话需要模型连接')
    const controller = new AbortController()
    const host = this.host(setup, controller)
    const { options, baseUrl } = host
    const previous = existing ? this.db.get<HarnessRunRecord>('chats', existing) : undefined
    if (existing)
      ensure(
        !scenario && previous && isAgentSession(previous) && previous.updated === updated,
        '对话已更新，请重新打开',
      )
    const session =
      previous ??
      (scenario
        ? await createHarnessRun({
            scenario,
            mode,
            config,
            systemPrompt,
            model: options.model,
            api: options.api,
            options,
            baseUrl,
          })
        : await createAgentSession({ config, systemPrompt, options, baseUrl }))
    const activity = this.init(session.id, 'chat', controller)
    const callbacks = {
      manual: (view: ManualView, s: AbortSignal) => this.manual(activity, view, s),
      onDelta: (chunk: string) => {
        activity.text += chunk
      },
      onRunUpdate: (record: HarnessRunRecord) => {
        this.saveChat(record, setup)
        activity.text = ''
      },
    }
    if (!previous) this.saveChat(session, setup)
    return this.run(activity, async () => {
      if (scenario) return runHarnessScenario(session, scenario, { ...host, ...callbacks })
      return sendAgentMessage(
        session,
        { content, config, systemPrompt },
        { ...host, ...callbacks, mode: 'live' },
      )
    })
  }
  async batch(setup: LocalSetup, ids: string[], title: string, runId?: string) {
    const { mode, config, systemPrompt, draft } = setup
    const prev = runId ? this.db.get<TestRun>('runs', runId) : undefined
    if (runId)
      ensure(
        prev && !prev.imported && prev.profile.mode === mode && !this.active(runId),
        '批次只读或执行中',
      )
    const controller = new AbortController()
    const host = this.host(setup, controller)
    if (mode === 'live') {
      return this.matrix.startSingle({
        ids,
        title,
        modelId: draft.profile,
        config,
        systemPrompt,
        runId,
      })
    }
    const questions = await Promise.all(ids.map((id) => this.db.question(id)))
    const profile = await makeProfile(config, host)
    const run = prev ?? (await createRun(questions, profile, title))
    const a = this.init(run.id, 'batch', controller)
    host.manual = (view, s) => this.manual(a, view, s)
    const execute = await prepareQueue({
      run,
      host,
      questions,
      previous: this.db.library().rows,
      pauseRequested: () => a.pausing,
      writer: {
        saveRun: async (r) => this.db.saveRun(r),
        saveAttempt: async (r) => {
          this.db.saveAttempt(r)
          a.attemptId = r.attempt.id
        },
        saveEvaluation: async (e) => this.db.saveEvaluation(e),
      },
    })
    if (prev)
      ensure(this.db.get<TestRun>('runs', run.id)?.updated === prev.updated, '批次已更新，请刷新')
    return this.run(a, execute)
  }
  async close() {
    const active = [...this.current.values()]
    for (const a of active) a.controller.abort()
    await Promise.allSettled(active.map((a) => a.task))
  }
}
