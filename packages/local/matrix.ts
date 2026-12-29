import { z } from 'zod'
import { ensure } from '@llmbench/common'
import { interruptAttempt, makeProfile, type TestRun, type ResultRow } from '@llmbench/experiments'
import { prepareJob } from '@llmbench/catalog'
import type { HarnessConfig } from 'web-harness'
import type { Workspace } from './workspace.ts'
import { Connections, type RequestStats } from './connections.ts'
import {
  expand,
  planSchema,
  settingsSchema,
  type Job,
  type MatrixRun,
  type MatrixSettings,
  type SavedPlan,
  type TaskView,
} from './matrix-plan.ts'

export type Single = {
  ids: string[]
  title: string
  modelId: string
  config: HarnessConfig
  systemPrompt: string
  runId?: string
}
interface Running {
  controller: AbortController
  provider: string
  model: string
  reservedFor?: string
  done: Promise<void>
}
type Group = { matrix: MatrixRun; jobs: Job[] }
const message = (e: unknown) => (e instanceof Error ? e.message : '运行失败')
const terminal = (job: Job) => job.state !== 'running' && job.state !== 'queued'

function reached(m: MatrixRun) {
  const { caps } = m
  if (caps.requests && m.requests >= caps.requests) return '请求次数已达上限'
  if (caps.tokens && m.input + m.output >= caps.tokens) return 'Token 已达上限'
  if (caps.amount && (m.amount === null || m.amount >= caps.amount))
    return m.amount === null ? '缺少用量记录，无法继续核算金额' : '金额已达上限'
  if (caps.failures && m.failures >= caps.failures) return '连续失败已达上限'
  if (caps.seconds && Date.now() - m.created >= caps.seconds * 1000) return '实验时限已到'
}

export class Matrix {
  readonly db: Workspace
  readonly connections: Connections
  private settings: MatrixSettings
  private groups = new Map<string, Group>()
  private running = new Map<string, Running>()
  private timer?: ReturnType<typeof setTimeout>
  private closing = false
  private failed = false
  constructor(db: Workspace, transport: typeof fetch = fetch) {
    this.db = db
    this.settings = settingsSchema.parse(db.get('preferences', 'scheduler') ?? {})
    this.connections = new Connections(db, () => ({ id: 'global', ...this.settings }), transport)
    for (const matrix of db.list<MatrixRun>('experiments'))
      this.groups.set(matrix.id, { matrix, jobs: [] })
    for (const job of db.list<Job>('jobs')) this.groups.get(job.experiment)?.jobs.push(job)
    for (const g of this.groups.values()) {
      g.jobs.sort((a, b) => a.order - b.order)
      const active = g.matrix.state === 'running'
      const unfinished = g.jobs.filter((j) => j.state === 'running')
      if (!active && !unfinished.length) continue
      for (const job of unfinished) {
        const row = this.db.get<ResultRow>('attempts', job.attempts.at(-1) ?? '')
        job.state = row && ['submitted', 'zero'].includes(row.status) ? 'done' : 'interrupted'
        job.reason = job.state === 'done' ? undefined : '服务重启，未重新发送请求'
        this.saveJob(job)
      }
      if (active && !this.settings.autoResume) {
        g.matrix.state = 'paused'
        g.matrix.reason = '服务重启，请确认后继续'
      }
      this.sync(g)
    }
    this.wake()
  }
  models() {
    return this.connections.models()
  }
  host(modelId: string, signal: AbortSignal) {
    return this.connections.host(modelId, signal)
  }
  active() {
    const ids = new Set<string>()
    const pausing = new Set<string>()
    for (const { matrix, jobs } of this.groups.values()) {
      for (const job of jobs) {
        if (
          job.state === 'running' ||
          (job.state === 'queued' && !job.held && matrix.state === 'running')
        )
          ids.add(job.runId)
        if (job.state === 'running' && (job.held || matrix.state === 'paused'))
          pausing.add(job.runId)
      }
    }
    return { count: ids.size, runIds: [...ids], pausing: [...pausing] }
  }
  private find(runId: string) {
    const group = [...this.groups.values()].find((g) => g.matrix.runIds.includes(runId))
    ensure(group, '未找到此批次的实验')
    return group
  }
  private run(id: string) {
    const run = this.db.get<TestRun>('runs', id)
    ensure(run && !run.imported, '未找到可执行的本地批次')
    return run
  }
  private saveJob(job: Job) {
    this.db.put('jobs', job.id, job)
  }
  private saveMatrix(matrix: MatrixRun) {
    matrix.updated = Date.now()
    this.db.put('experiments', matrix.id, matrix)
  }
  private sync({ matrix, jobs }: Group, affected?: string) {
    if (matrix.state !== 'stopped' && jobs.every(terminal)) matrix.state = 'completed'
    else if (matrix.state === 'running' && jobs.every((j) => terminal(j) || j.held)) {
      matrix.state = 'paused'
      matrix.reason = '批次已暂停，等待当前作答结束'
    }
    this.db.transaction(() => {
      this.saveMatrix(matrix)
      for (const id of affected ? [affected] : matrix.runIds) {
        const run = this.run(id)
        const list = jobs.filter((j) => j.runId === id)
        const state = list.some((j) => j.state === 'running')
          ? 'running'
          : list.some((j) => j.state === 'queued')
            ? matrix.state === 'paused' || list.every((j) => j.state !== 'queued' || j.held)
              ? 'paused'
              : 'ready'
            : list.some((j) => j.state === 'cancelled')
              ? 'aborted'
              : list.some((j) => j.state === 'interrupted')
                ? 'interrupted'
                : 'completed'
        if (run.state !== state) this.db.saveRun({ ...run, state, updated: Date.now() })
      }
    })
  }
  private wake(delay = 0) {
    clearTimeout(this.timer)
    if (!this.closing && !this.failed)
      this.timer = setTimeout(
        () => {
          try {
            this.schedule()
          } catch {
            this.halt()
          }
        },
        Math.min(delay, 2_147_483_647),
      )
  }
  // Even recording an interruption may fail on a full disk. Keep the server
  // reachable and prevent any subsequent paid request until recovery.
  private halt() {
    this.failed = true
    clearTimeout(this.timer)
    for (const item of this.running.values()) item.controller.abort()
    for (const { matrix, jobs } of this.groups.values()) {
      if (matrix.state === 'completed' || matrix.state === 'stopped') continue
      matrix.state = 'paused'
      matrix.reason = '工作区读写失败，调度已停止。请检查存储并重启服务'
      for (const job of jobs) if (job.state === 'running') job.state = 'interrupted'
    }
  }
  private stop(g: Group, reason: string, runId?: string) {
    if (!runId || g.matrix.runIds.length === 1) {
      g.matrix.state = 'stopped'
      g.matrix.reason = reason
    }
    for (const j of g.jobs) {
      if (runId && j.runId !== runId) continue
      if (j.state === 'queued') {
        j.state = 'cancelled'
        this.saveJob(j)
      }
      this.running.get(j.id)?.controller.abort()
    }
    this.sync(g)
  }
  private schedule() {
    if (this.closing) return
    const groups = [...this.groups.values()].filter((g) => g.matrix.state === 'running')
    let wake = Infinity
    const running = [...this.running.values()]
    for (const g of groups) {
      const { matrix, jobs } = g
      const reason = reached(matrix)
      if (reason) {
        // A request cap prevents new requests but allows already charged responses to finish.
        if (matrix.caps.seconds && Date.now() - matrix.created >= matrix.caps.seconds * 1000)
          this.stop(g, reason)
        else {
          matrix.state = 'paused'
          matrix.reason = reason
          this.sync(g)
        }
        continue
      }
      if (matrix.caps.seconds)
        wake = Math.min(wake, matrix.created + matrix.caps.seconds * 1000 - Date.now())
      let blocked = ''
      let available = false
      for (const j of jobs) {
        if (running.length >= this.settings.concurrency) break
        if (
          matrix.caps.requests &&
          matrix.requests + running.filter((r) => r.reservedFor === matrix.id).length >=
            matrix.caps.requests
        )
          break
        if (j.state !== 'queued' || j.held) continue
        let pair
        try {
          pair = this.connections.pair(j.modelId)
        } catch (e) {
          blocked = message(e)
          continue
        }
        const { provider: p, options } = pair
        const pause = this.connections.blocked(p)
        if (pause) {
          blocked = p.name + ' · ' + pause
          continue
        }
        available = true
        if (j.nextAt && j.nextAt > Date.now()) {
          wake = Math.min(wake, j.nextAt - Date.now())
          continue
        }
        if (
          running.filter((r) => r.provider === p.id).length >= p.concurrency ||
          running.filter((r) => r.model === j.modelId).length >= options.concurrency
        )
          continue
        const controller = new AbortController()
        j.state = 'running'
        j.nextAt = undefined
        j.reason = undefined
        this.saveJob(j)
        this.sync(g, j.runId)
        const done = this.execute(g, j, controller.signal)
          .catch((e) => {
            const cancelled = controller.signal.aborted && !this.closing && !this.failed
            j.state = cancelled ? 'cancelled' : 'interrupted'
            j.reason = cancelled ? '已中止' : message(e)
            if (!cancelled && matrix.state !== 'stopped') {
              matrix.state = 'paused'
              matrix.reason = j.reason
            }
            this.saveJob(j)
            this.sync(g)
          })
          .catch(() => this.halt())
          .finally(() => {
            this.running.delete(j.id)
            this.wake()
          })
        const item = { controller, provider: p.id, model: j.modelId, reservedFor: matrix.id, done }
        this.running.set(j.id, item)
        running.push(item)
      }
      if (
        blocked &&
        !available &&
        !jobs.some((j) => j.state === 'running') &&
        running.length < this.settings.concurrency
      ) {
        matrix.state = 'paused'
        matrix.reason = blocked
        this.sync(g)
      }
    }
    if (Number.isFinite(wake)) this.wake(wake)
  }
  private async execute(g: Group, j: Job, signal: AbortSignal) {
    const { matrix } = g
    const run = this.run(j.runId)
    const stats: RequestStats = {
      onSend: () => {
        const current = this.running.get(j.id)
        if (current) current.reservedFor = undefined
        const reason = reached(matrix)
        ensure(!reason, reason ?? '实验额度已用尽')
        ensure(!signal.aborted && !this.closing && !this.failed, '实验已停止')
        matrix.requests++
        this.saveMatrix(matrix)
      },
    }
    const host = this.connections.host(j.modelId, signal, stats)
    host.systemPrompt = run.profile.systemPrompt
    const profile = await makeProfile(run.profile.config, host)
    ensure(profile.id === run.profile.id, '模型或参数已改变，请恢复配置或新建实验')
    const q = await this.db.question(j.questionId)
    const prior = j.attempts.map((id) => this.db.get<ResultRow>('attempts', id)!).filter(Boolean)
    let input = 0,
      output = 0,
      waited = 0
    const execute = prepareJob(run, q, host, prior, {
      saveAttempt: async (record) => {
        const { attempt: a, trace } = record
        if (this.closing && a.status === 'aborted')
          await interruptAttempt(record, '服务停止，未重新发送请求')
        const di = (a.usage.input ?? 0) - input,
          dOut = (a.usage.output ?? 0) - output
        matrix.input += di
        matrix.output += dOut
        input += di
        output += dOut
        const wait = trace?.turns.reduce((sum, t) => sum + (t.requestWaitMs ?? 0), 0) ?? 0
        j.wait += wait - waited
        waited = wait
        if (matrix.amount != null) {
          if ((a.usage.meteredTurns ?? 0) < a.usage.turns) matrix.amount = null
          else
            matrix.amount +=
              (di * run.profile.options!.inputPrice! + dOut * run.profile.options!.outputPrice!) /
              1e6
        }
        this.db.transaction(() => {
          this.db.saveAttempt(record)
          if (j.attempts.at(-1) !== a.id) j.attempts.push(a.id)
          this.saveJob(j)
          this.saveMatrix(matrix)
        })
      },
      saveEvaluation: async (e) => this.db.saveEvaluation(e),
    })
    const { attempt: a } = await execute()
    const transient = stats.disconnected || [429, 500, 502, 503, 504].includes(stats.code ?? 0)
    const retry =
      a.termination === 'request_error' &&
      transient &&
      !signal.aborted &&
      !reached(matrix) &&
      j.retries < matrix.retries
    if (stats.disconnected || a.termination === 'request_timeout') j.uncertain = true
    j.reason = a.error
    if (retry) {
      j.state = 'queued'
      j.nextAt = Date.now() + 1000 * Math.max(stats.retryAfter ?? 0, 2 ** j.retries)
      j.retries++
    } else if (a.status === 'aborted' || a.status === 'interrupted') {
      j.state = this.closing ? 'interrupted' : 'cancelled'
    } else if (a.status === 'unavailable') {
      j.state = 'failed'
      matrix.failures++
    } else {
      j.state = 'done'
      matrix.failures = 0
    }
    this.saveJob(j)
    this.sync(g, j.runId)
  }
  private async create(input: unknown, stamp?: string) {
    ensure(!this.closing && !this.failed, '调度已停止，请检查存储并重启服务')
    const plan = planSchema.parse(input)
    const { matrix, runs, jobs, preview } = await expand(this.db, this.connections, plan)
    ensure(!preview.errors.length, preview.errors.join('。'))
    ensure(jobs.length, '符合条件的题目已全部完成')
    if (stamp !== undefined)
      ensure(stamp === preview.stamp, '题目、连接或历史成绩已变化，请重新预检')
    this.db.transaction(() => {
      for (const run of runs) {
        this.db.saveRun(run)
        const modelId = jobs.find((j) => j.runId === run.id)!.modelId
        this.db.put('runModel', run.id, modelId)
        const { model } = this.connections.pair(modelId)
        if (model.canonical) this.db.put('modelMapping', run.id, model.canonical)
      }
      this.saveMatrix(matrix)
      for (const j of jobs) this.saveJob(j)
    })
    this.groups.set(matrix.id, { matrix, jobs })
    this.wake()
    return matrix
  }
  async startSingle({ ids, title, modelId, config, systemPrompt, runId }: Single) {
    const pair = this.connections.pair(modelId)
    const input = {
      title: title.trim() || '通用答题',
      questions: ids,
      entries: [{ modelId, name: pair.model.name, config, systemPrompt }],
    }
    if (!runId) return (await this.create(input)).runIds[0]
    const plan = planSchema.parse(input)
    const g = this.find(runId)
    const run = this.run(runId)
    const preview = await expand(this.db, this.connections, plan)
    ensure(!preview.preview.errors.length, preview.preview.errors.join('。'))
    ensure(preview.runs[0].profile.id === run.profile.id, '批次配置已变化，请复制后新建测试')
    ensure(this.db.get('runModel', runId) === modelId, '请恢复原连接，或新建测试')
    const jobs = g.jobs.filter((j) => j.runId === runId && ids.includes(j.questionId))
    ensure(jobs.length === ids.length, '重试题号不在批次中')
    for (const q of preview.runs[0].questions)
      ensure(
        run.questions.some(
          (old) =>
            old.id === q.id && old.version === q.version && old.contentHash === q.contentHash,
        ),
        '题目版本变化，请新建测试',
      )
    this.retry(g, jobs, runId)
    return runId
  }
  private retry(g: Group, jobs: Job[], runId?: string) {
    const { matrix } = g
    ensure(!this.closing && !this.failed, '调度已停止，请检查存储并重启服务')
    ensure(jobs.length, '没有可重试的任务')
    ensure(
      !g.jobs.some((j) => (!runId || j.runId === runId) && j.state === 'running'),
      '批次仍在执行',
    )
    if (!runId) ensure(matrix.state !== 'running', '实验仍在执行')
    const reason = reached(matrix)
    ensure(!reason, reason + '，请新建实验')
    const selected = new Set(jobs)
    this.db.transaction(() => {
      for (const j of g.jobs) {
        if (selected.has(j)) {
          if (j.state !== 'queued') {
            j.state = 'queued'
            j.retries = 0
            j.nextAt = undefined
            j.reason = undefined
          }
          delete j.held
        } else if (!terminal(j)) {
          // A running sibling can still return a transient error and requeue.
          // Preserve its group pause before waking the selected batch.
          if (!runId) delete j.held
          else if (matrix.state !== 'running' || j.runId === runId) j.held = true
          else continue
        } else continue
        this.saveJob(j)
      }
      matrix.state = 'running'
      matrix.reason = undefined
      this.sync(g)
    })
    this.wake()
  }
  private command(g: Group, action: 'pause' | 'resume' | 'stop', runId?: string) {
    const jobs = runId ? g.jobs.filter((j) => j.runId === runId) : g.jobs
    if (action === 'stop') this.stop(g, '已中止', runId)
    else if (action === 'resume') {
      ensure(g.matrix.state === 'paused' || (runId && jobs.some((j) => j.held)), '实验没有暂停')
      this.retry(
        g,
        jobs.filter((j) => j.state === 'queued'),
        runId,
      )
    } else {
      ensure(g.matrix.state === 'running', '实验不在执行中')
      if (runId) {
        for (const j of jobs) {
          if (terminal(j)) continue
          j.held = true
          this.saveJob(j)
        }
      } else {
        g.matrix.state = 'paused'
        g.matrix.reason = '手动暂停，等待当前作答结束'
      }
      this.sync(g)
    }
    this.wake()
  }
  async control(runId: string, action: 'pause' | 'resume' | 'stop') {
    this.command(this.find(runId), action, runId)
  }
  private tasks(): TaskView[] {
    return [...this.groups.values()]
      .sort((a, b) => b.matrix.created - a.matrix.created)
      .map(({ matrix, jobs }) => ({
        ...matrix,
        jobs,
        runs: matrix.runIds.map((id) => {
          const { title, state } = this.run(id)
          return { id, title, state }
        }),
      }))
  }
  async handle(action: string, payload: Record<string, unknown> = {}): Promise<unknown> {
    switch (action) {
      case 'connections':
        return this.connections.view()
      case 'provider':
        return this.connections.saveProvider(payload)
      case 'model':
        return this.connections.saveModel(payload)
      case 'removeConnection': {
        const { id, kind } = z
          .strictObject({ id: z.uuid(), kind: z.enum(['model', 'provider']) })
          .parse(payload)
        ensure(
          ![...this.groups.values()].some((g) =>
            g.jobs.some((j) => !terminal(j) && j.modelId === id),
          ),
          '模型有未完成的作答，请先停止实验',
        )
        this.connections.remove(id, kind)
        return true
      }
      case 'probe':
        return this.connections.probe(payload)
      case 'tasks':
        return this.tasks()
      case 'catalog':
        return {
          catalog: (await this.db.questions()).catalog,
          sets: this.db.library().sets,
          presets: this.db.list('presets'),
          models: this.models(),
          plans: this.db.list<SavedPlan>('matrixPlans'),
          settings: this.settings,
        }
      case 'settings': {
        const next = settingsSchema.parse(payload)
        this.db.put('preferences', 'scheduler', next)
        this.settings = next
        this.wake()
        return true
      }
      case 'savePlan': {
        const id = crypto.randomUUID()
        this.db.put('matrixPlans', id, { id, plan: planSchema.parse(payload) })
        return id
      }
      case 'removePlan':
        this.db.remove('matrixPlans', z.uuid().parse(payload.id))
        return true
      case 'preview':
        return (await expand(this.db, this.connections, planSchema.parse(payload))).preview
      case 'start':
        return (await this.create(payload.plan, z.string().length(64).parse(payload.stamp))).id
      case 'control': {
        const { id, command } = z
          .strictObject({ id: z.uuid(), command: z.enum(['pause', 'resume', 'stop', 'retry']) })
          .parse(payload)
        const g = this.groups.get(id)
        ensure(g, '实验不存在')
        if (command === 'retry')
          this.retry(
            g,
            g.jobs.filter(
              (j) => j.state === 'failed' || j.state === 'interrupted' || j.state === 'cancelled',
            ),
          )
        else this.command(g, command)
        return true
      }
      default:
        throw Error('未知矩阵操作')
    }
  }
  async close() {
    this.closing = true
    clearTimeout(this.timer)
    const running = [...this.running.values()]
    for (const item of running) item.controller.abort()
    await Promise.allSettled(running.map((r) => r.done))
    await this.connections.close()
  }
}
