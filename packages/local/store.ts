import { createHash, randomBytes } from 'node:crypto'
import {
  mkdirSync,
  existsSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
  lstatSync,
} from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { repository } from '@llmbench/publishing/paths'
import { zipSync } from 'fflate'
import { replay, type Match } from 'switch/run/duel/battle'
import type { Arena } from 'switch/run/duel/maps'
import { recordedUsage, type Execution, type RecordedUsage } from '@llmbench/publishing/run'
import { arenaProject, type ArenaScore } from './arena.ts'
import {
  benchmarkForSession,
  replayFiles,
  startEvaluation,
  verifiedEvaluation,
  type FormalEval,
} from './evaluation.ts'
import type { JudgeBinding } from './evidence.ts'
import {
  assertCurrentJudge,
  createJudgeSession,
  judgeVerdict,
  staleJudge,
} from './judge-session.ts'
import { publishSession } from './session-publish.ts'
import {
  admitForgePuzzles,
  createForgeReimplSession,
  createForgeSelftestSession,
  exportForgePuzzles,
  forgeDashboard,
  previewForgePuzzles,
  saveForgeReview,
} from './blackbox-forge.ts'
export type { FormalEval } from './evaluation.ts'
import {
  Problem,
  type Mode,
  type Project,
  type Outcome,
  type Context,
} from '@llmbench/engine/project'

const random = (bytes = 12) => randomBytes(bytes).toString('hex')
const now = () => new Date().toISOString()
const digest = (source: Uint8Array) => createHash('sha256').update(source).digest('hex')
function mkdir(path: string) {
  mkdirSync(path, { recursive: true, mode: 0o700 })
}
function write(path: string, value: string | Uint8Array) {
  writeFileSync(path, value, { mode: 0o600 })
}
function save(path: string, data: unknown) {
  write(path + '.tmp', JSON.stringify(data, null, 2) + '\n')
  renameSync(path + '.tmp', path)
}
const load = (path: string) => JSON.parse(readFileSync(path, 'utf8'))
const folders = (dir: string) => readdirSync(dir).filter((id) => /^[a-f0-9]{24}$/.test(id))

export type Report = Partial<Outcome> &
  Partial<ArenaScore> & {
    testId: string
    createdAt: string
    finishedAt?: string
    sha256: string
    project: string
    option: string
    filename: string
    mode: Mode
    status: 'queued' | 'running' | 'completed' | 'failed'
    error?: string
    total: number
    completed: number
  }
export type RaceReport = Report & ArenaScore
type Submission = {
  testId: string
  sha256: string
  submittedAt: string
  points?: number
  summary?: string
  project: string
  option: string
}
export type PublishedRecord = {
  benchmark: string
  id: string
  dir: string
  publishedAt: string
  judgeSessionId?: string
}
type Metadata = {
  projectRevision?: string
  range?: string
  id: string
  name: string
  createdAt: string
  token: string
  closedAt?: string
  project: string
  option: string
  model?: string
  tool?: string
  effort?: string
  benchmark?: string
  binding?: JudgeBinding
  targetSessionId?: string
  usage?: Partial<RecordedUsage>
  execution?: Partial<Execution>
  evaluation?: FormalEval
  published?: PublishedRecord
}
export type Session = {
  meta: Metadata
  reports: Report[]
  final?: Submission
  publishing?: boolean
  busy?: AbortController
}

export interface CreateOptions {
  model?: string
  tool?: string
  effort?: string
  benchmark?: string
  binding?: JudgeBinding
  targetSessionId?: string
}

export interface PublishSessionOptions {
  benchmark?: string
  id?: string
  model?: string
  registerModel?: boolean
  tool?: string
  effort?: string
  date?: string
  judgeSessionId?: string | null
  review?: string
  strategy?: string
  usage?: Partial<RecordedUsage>
  execution?: Partial<Execution>
  additionalPrompts?: (string | { title?: string; text?: string })[]
  overwrite?: boolean
}

export class Store {
  root: string
  admin: string
  sessions: Session[] = []
  projects: Project[]
  mode: Mode
  repo: string
  queue: Promise<void> = Promise.resolve()
  constructor(
    root: string,
    projects: Project[] = [arenaProject],
    mode: Mode = 'local',
    repo = repository.root,
  ) {
    this.projects = [...projects]
    this.mode = mode
    this.repo = resolve(repo)
    this.root = join(root, 'sessions')
    mkdir(this.root)
    const keyFile = join(root, 'admin.key')
    if (!existsSync(keyFile)) write(keyFile, random(32) + '\n')
    this.admin = readFileSync(keyFile, 'utf8').trim()
    if (!/^[a-f0-9]{64}$/.test(this.admin)) throw Error('无效的管理凭据')
    for (const id of folders(this.root)) {
      const path = join(this.root, id)
      if (!existsSync(join(path, 'session.json'))) continue
      const meta: Metadata = load(join(path, 'session.json'))
      if (meta.id !== id) throw Error('会话目录与编号不符')
      if (meta.evaluation?.status === 'running') {
        meta.evaluation.status = 'failed'
        meta.evaluation.error = '服务重启，正式复测已中断'
        meta.evaluation.finishedAt = now()
        save(join(path, 'session.json'), meta)
      }
      const final = join(path, 'final/submission.json')
      const reports: Report[] = []
      for (const testId of folders(join(path, 'tests'))) {
        const file = join(path, 'tests', testId, 'results.json')
        if (!existsSync(file)) continue
        const report: Report = load(file)
        if (report.testId !== testId) throw Error('测试目录与编号不符')
        if (report.status === 'queued' || report.status === 'running') {
          report.status = 'failed'
          report.error = '服务重启，测试已中断'
          report.finishedAt = now()
          save(file, report)
        }
        reports.push(report)
      }
      reports.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      this.sessions.push({ meta, reports, final: existsSync(final) ? load(final) : undefined })
    }
    this.sessions.sort((a, b) => b.meta.createdAt.localeCompare(a.meta.createdAt))
  }

  project(id: string) {
    const p = this.projects.find((p) => p.id === id)
    if (!p) throw new Problem('无效的评测项目')
    return p
  }
  saveMeta(s: Session) {
    save(join(this.root, s.meta.id, 'session.json'), s.meta)
  }
  create(name: unknown, project = this.projects[0].id, option = '', extra: CreateOptions = {}) {
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 80)
      throw new Problem('请填写 1～80 个字符的会话名')
    const p = this.project(project)
    const options = p.options
    if (project === 'judge' && !extra.binding) throw new Problem('请从已冻结的参测会话创建盲评')
    if (
      (project === 'blackbox-reimpl' || project === 'blackbox-selftest') &&
      !extra.targetSessionId
    )
      throw new Problem('请从已冻结的 BlackBox 出题会话创建验证子会话')
    if (
      project !== 'judge' &&
      extra.benchmark &&
      extra.benchmark !== (project === 'html' ? option || options?.[0]?.id : project)
    )
      throw new Problem('评测与任务不一致')
    if (typeof option !== 'string') throw new Problem('无效的测试范围')
    if (option && !options?.some((o) => o.id === option) && !p.optionTitle?.(option))
      throw new Problem('无效的测试范围')
    const clean = (v?: string) =>
      typeof v === 'string' && v.trim() ? v.trim().slice(0, 80) : undefined
    const selected = option || options?.[0]?.id || ''
    const meta: Metadata = {
      id: random(),
      token: random(32),
      name: name.trim(),
      createdAt: now(),
      project,
      projectRevision: p.revisionFor?.(selected) ?? p.revision,
      option: selected,
      range:
        (option ? options?.find((o) => o.id === option) : options?.[0])?.title ??
        p.optionTitle?.(option),
      model: clean(extra.model),
      tool: clean(extra.tool),
      effort: clean(extra.effort),
      benchmark: clean(extra.benchmark),
      targetSessionId: clean(extra.targetSessionId),
      binding: extra.binding,
    }
    const path = join(this.root, meta.id)
    mkdir(join(path, 'tests'))
    save(join(path, 'session.json'), meta)
    const session: Session = { meta, reports: [] }
    this.sessions.unshift(session)
    return session
  }
  assertRevision(s: Session) {
    const project = this.project(s.meta.project)
    const revision = project.revisionFor?.(s.meta.option) ?? project.revision
    if (revision && revision !== s.meta.projectRevision)
      throw new Problem('题库版本已变化或无法确认原版本，请新建会话。历史成绩仍可查看。', 409)
  }
  context(s: Session, base = ''): Context {
    return {
      repo: this.repo,
      dir: join(this.root, s.meta.id),
      base,
      mode: this.mode,
      option: s.meta.option,
      signal: s.busy?.signal ?? new AbortController().signal,
    }
  }

  verdictOf(s: Session) {
    try {
      return judgeVerdict(this, s)
    } catch {
      return undefined
    }
  }

  view(s: Session, origin: string) {
    const { token, binding, ...info } = s.meta
    const p = this.project(info.project)
    const judges = this.sessions
      .filter((j) => j.meta.project === 'judge' && j.meta.targetSessionId === s.meta.id)
      .map((j) => ({
        id: j.meta.id,
        name: j.meta.name,
        model: j.meta.model,
        tool: j.meta.tool,
        createdAt: j.meta.createdAt,
        frozen: !!j.final,
        stale: staleJudge(j, s),
        closed: !!j.meta.closedAt,
        summary: j.final?.summary ?? j.reports[0]?.summary,
        submittedAt: j.final?.submittedAt,
        verdict: this.verdictOf(j),
      }))
    return {
      ...info,
      title: p.title,
      benchmark: benchmarkForSession(s),
      range:
        info.range ??
        p.options?.find((o) => o.id === info.option)?.title ??
        p.optionTitle?.(info.option) ??
        info.option,
      mode: this.mode,
      taskUrl: info.closedAt ? null : origin + '/s/' + token + '/task',
      busy: !!s.busy || !!s.publishing,
      final: s.final,
      verdict: this.verdictOf(s),
      judges,
      reports: s.reports.map(({ details, rows, ...main }) => main),
    }
  }

  close(s: Session) {
    s.meta.closedAt = now()
    this.saveMeta(s)
    s.busy?.abort()
  }

  updateMetadata(
    s: Session,
    input: {
      model?: string | null
      tool?: string | null
      effort?: string | null
      usage?: Partial<RecordedUsage> | null
      execution?: Partial<Execution> | null
    },
  ) {
    if (s.publishing || s.meta.project === 'judge')
      throw new Problem('收录期间或裁判会话不能修改测试信息', 409)
    const cleanStr = (v: unknown) => {
      if (v === null || v === undefined) return undefined
      if (typeof v !== 'string') throw new Problem('文本字段格式无效')
      const t = v.trim()
      return t || undefined
    }
    const next = { ...s.meta }
    if ('model' in input) next.model = cleanStr(input.model)
    if ('tool' in input) next.tool = cleanStr(input.tool)
    if ('effort' in input) next.effort = cleanStr(input.effort)

    if ('usage' in input) {
      if (!input.usage) {
        next.usage = undefined
      } else {
        const cleaned: Record<string, unknown> = {}
        for (const [k, v] of Object.entries(input.usage)) {
          if (v === null || v === undefined || v === '') continue
          cleaned[k] = v
        }
        if (Object.keys(cleaned).length) {
          const parsed = recordedUsage.safeParse(cleaned)
          if (!parsed.success) {
            const issue = parsed.error.issues[0]
            throw new Problem('用量字段无效：' + (issue?.message ?? '请检查数值'))
          }
          const compact: Partial<RecordedUsage> = {}
          for (const [k, v] of Object.entries(parsed.data)) {
            if (v !== undefined) (compact as Record<string, unknown>)[k] = v
          }
          next.usage = Object.keys(compact).length ? compact : undefined
        } else {
          next.usage = undefined
        }
      }
    }

    if ('execution' in input) {
      if (!input.execution) {
        next.execution = undefined
      } else {
        const compact: Partial<Execution> = {}
        const checkInt = (v: unknown, label: string) => {
          if (v === null || v === undefined || v === '') return undefined
          const n = Number(v)
          if (!Number.isInteger(n) || n < 0) throw new Problem(`${label}必须为非负整数`)
          return n
        }
        const turns = checkInt(input.execution.turns, '交互轮数')
        const human = checkInt(input.execution.human_interventions, '用户干预次数')
        if (turns !== undefined) compact.turns = turns
        if (human !== undefined) compact.human_interventions = human
        next.execution = Object.keys(compact).length ? compact : undefined
      }
    }

    this.saveMeta({ ...s, meta: next })
    s.meta = next
    return s.meta
  }

  writable(s: Session) {
    if (s.meta.closedAt || s.final) throw new Problem('会话已关闭或已冻结', 409)
    if (s.meta.project === 'judge') assertCurrentJudge(this, s)
    if (s.busy) throw new Problem('本会话已有任务，请等待完成', 409)
  }
  async exclusive<T>(s: Session, operation: (ctx: Context) => Promise<T>) {
    this.writable(s)
    s.busy = new AbortController()
    try {
      return await operation(this.context(s))
    } finally {
      s.busy = undefined
    }
  }

  dir(s: Session, report: Report) {
    return join(this.root, s.meta.id, 'tests', report.testId)
  }
  report(s: Session, id: string) {
    const r = s.reports.find((r) => r.testId === id)
    if (!r) throw new Problem('找不到测试', 404)
    return r
  }
  source(s: Session, r: Report) {
    const code = readFileSync(join(this.dir(s, r), r.filename))
    if (digest(code) !== r.sha256) throw new Problem('测试源码摘要不符', 409)
    return code
  }
  artifact(s: Session, r: Report, file: string) {
    if (
      !r.artifacts?.includes(file) ||
      !file.split('/').every((f) => /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(f))
    )
      throw new Problem('找不到文件', 404)
    const path = join(this.dir(s, r), file)
    if (!lstatSync(path).isFile()) throw new Problem('找不到文件', 404)
    return readFileSync(path)
  }

  test(s: Session, input: string | Buffer, query: URLSearchParams) {
    this.writable(s)
    this.assertRevision(s)
    const data = Buffer.from(input)
    const p = this.project(s.meta.project)
    const r: Report = {
      testId: random(),
      createdAt: now(),
      sha256: digest(data),
      status: 'queued',
      project: p.id,
      option: s.meta.option,
      mode: this.mode,
      filename: p.uploadName?.(data) ?? p.filename,
      total: 0,
      completed: 0,
      eligible: false,
      ...(p === arenaProject ? arenaProject.plan(query) : {}),
    }
    const path = this.dir(s, r)
    mkdir(path)
    write(join(path, r.filename), data)
    const persist = () => save(join(path, 'results.json'), r)
    persist()
    s.reports.unshift(r)
    const controller = new AbortController()
    s.busy = controller
    // Only trusted adapters write reports. Never incorporate a contestant's object as report fields.
    this.queue = this.queue
      .then(async () => {
        const { signal } = controller
        try {
          signal.throwIfAborted()
          r.status = 'running'
          persist()
          const job = {
            ...this.context(s),
            work: path,
            progress: (done: number, total: number, message?: string) => {
              signal.throwIfAborted()
              r.completed = done
              r.total = total
              if (message) r.summary = message
              persist()
            },
          }
          const result =
            p === arenaProject
              ? await arenaProject.race(job, data, r as RaceReport)
              : await p.test(job, data, query)
          signal.throwIfAborted()
          r.eligible = result.eligible
          r.summary = result.summary
          r.details = result.details
          r.rows = result.rows
          r.artifacts = result.artifacts
          if (!r.total) r.completed = r.total = 1
          r.status = 'completed'
        } catch (e) {
          r.status = 'failed'
          r.eligible = false
          r.error = signal.aborted
            ? '测试已中断，会话或服务已关闭'
            : e instanceof Problem
              ? e.message
              : '运行失败，请检查裁判和容器运行环境'
          if (!(e instanceof Problem) && !signal.aborted) console.error('测试失败', r.testId, e)
        } finally {
          s.busy = undefined
          r.finishedAt = now()
          persist()
        }
      })
      .catch((e) => console.error('无法保存测试结果', e))
    return r
  }

  replay(s: Session, id: string) {
    const r = this.report(s, id.split('-')[0])
    if (!r.matches?.some((m) => m.id === id)) throw new Problem('找不到回放', 404)
    const data: { arena: Arena; match: Match } = load(join(this.dir(s, r), id + '.json'))
    return replay(data.arena, data.match)
  }

  submit(s: Session, id: string) {
    this.writable(s)
    const r = this.report(s, id)
    if (!r.eligible || r.status !== 'completed' || r.completed !== r.total)
      throw new Problem(
        s.meta.project === 'arena'
          ? '请选择使用默认种子跑完全部场次的成功测试'
          : '请选择已完成且符合项目提交要求的测试',
        409,
      )
    const code = this.source(s, r)
    const submission = {
      testId: id,
      sha256: r.sha256,
      submittedAt: now(),
      points: r.points,
      summary: r.summary,
      project: r.project,
      option: r.option,
    }
    const dir = join(this.root, s.meta.id)
    const stage = join(dir, '.final-' + random())
    mkdir(stage)
    write(join(stage, r.filename), code)
    save(join(stage, 'results.json'), r)
    save(join(stage, 'submission.json'), submission)
    renameSync(stage, join(dir, 'final'))
    s.final = submission
    return submission
  }

  async evaluate(s: Session) {
    return startEvaluation(this, s)
  }

  createJudgeSession(target: Session, opts: Parameters<typeof createJudgeSession>[2]) {
    return createJudgeSession(this, target, opts)
  }

  forgeDashboard(target: Session, origin: string) {
    return forgeDashboard(this, target, origin)
  }

  saveForgeReview(target: Session, payload: Parameters<typeof saveForgeReview>[2]) {
    return saveForgeReview(this, target, payload)
  }

  previewForgePuzzles(target: Session, payload: Parameters<typeof previewForgePuzzles>[2]) {
    return previewForgePuzzles(this, target, payload)
  }

  exportForgePuzzles(target: Session, payload: Parameters<typeof exportForgePuzzles>[2]) {
    return exportForgePuzzles(this, target, payload)
  }

  createForgeReimplSession(target: Session, opts: Parameters<typeof createForgeReimplSession>[2]) {
    return createForgeReimplSession(this, target, opts)
  }

  createForgeSelftestSession(
    target: Session,
    opts: Parameters<typeof createForgeSelftestSession>[2],
  ) {
    return createForgeSelftestSession(this, target, opts)
  }

  async admitForgePuzzles(target: Session, opts: Parameters<typeof admitForgePuzzles>[2]) {
    if (target.publishing) throw new Problem('正在收录该批黑盒题目', 409)
    target.publishing = true
    try {
      return await admitForgePuzzles(this, target, opts)
    } finally {
      target.publishing = false
    }
  }

  async publishSession(s: Session, opts: PublishSessionOptions = {}) {
    if (s.publishing) throw new Problem('正在收录该提交', 409)
    s.publishing = true
    try {
      return await publishSession(this, s, opts)
    } finally {
      s.publishing = false
    }
  }

  archive(s: Session) {
    if (!s.final) throw new Problem('尚未冻结', 409)
    const dir = join(this.root, s.meta.id, 'final')
    const r: Report = load(join(dir, 'results.json'))
    const filename = r.filename
    const code = readFileSync(join(dir, filename))
    if (digest(code) !== s.final.sha256) throw new Problem('冻结源码摘要不符', 409)
    const files: Record<string, Uint8Array> = {
      [filename]: code,
      'submission.json': readFileSync(join(dir, 'submission.json')),
      'results.json': readFileSync(join(dir, 'results.json')),
    }
    for (const game of r.matches ?? []) {
      const file = game.id + '.json'
      files['replays/' + file] = readFileSync(join(this.dir(s, r), file))
    }
    for (const file of r.artifacts ?? []) files['files/' + file] = this.artifact(s, r, file)
    if (s.meta.project === 'strudel-ear' && s.meta.evaluation?.status === 'completed') {
      const ev = verifiedEvaluation(s)!
      files['formal/scores.json'] = readFileSync(ev.resultsPath!)
      for (const path of replayFiles(ev))
        files['formal/audio/' + basename(path)] = readFileSync(path)
    }
    return zipSync(files)
  }
}
export type SessionView = ReturnType<Store['view']>
