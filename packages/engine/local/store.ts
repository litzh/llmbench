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
import { join } from 'node:path'
import { zipSync } from 'fflate'
import { replay, type Match } from '../switchrun/duel/battle.ts'
import type { Arena } from '../switchrun/duel/maps.ts'
import { arenaProject, type ArenaScore } from './arena.ts'
import { Problem, type Mode, type Project, type Outcome, type Context } from './types.ts'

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
type Metadata = {
  id: string
  name: string
  createdAt: string
  token: string
  closedAt?: string
  project: string
  option: string
}
export type Session = {
  meta: Metadata
  reports: Report[]
  final?: Submission
  busy?: AbortController
}

export class Store {
  root: string
  admin: string
  sessions: Session[] = []
  projects: Project[]
  mode: Mode
  queue: Promise<void> = Promise.resolve()
  constructor(root: string, projects: Project[] = [arenaProject], mode: Mode = 'local') {
    this.projects = projects
    this.mode = mode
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
      meta.project ??= 'arena'
      meta.option ??= ''
      const final = join(path, 'final/submission.json')
      const reports: Report[] = []
      for (const testId of folders(join(path, 'tests'))) {
        const file = join(path, 'tests', testId, 'results.json')
        if (!existsSync(file)) continue
        const report: Report = load(file)
        if (report.testId !== testId) throw Error('测试目录与编号不符')
        report.project ??= meta.project
        report.filename ??= 'agent.ts'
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
  create(name: unknown, project = this.projects[0].id, option = '') {
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 80)
      throw new Problem('请填写 1～80 个字符的会话名')
    const p = this.project(project)
    if (typeof option !== 'string' || (option && !p.options?.some((o) => o.id === option)))
      throw new Problem('无效的测试范围')
    const meta = {
      id: random(),
      token: random(32),
      name: name.trim(),
      createdAt: now(),
      project,
      option: option || p.options?.[0]?.id || '',
    }
    const path = join(this.root, meta.id)
    mkdir(join(path, 'tests'))
    save(join(path, 'session.json'), meta)
    const session: Session = { meta, reports: [] }
    this.sessions.unshift(session)
    return session
  }
  context(s: Session, base = ''): Context {
    return {
      dir: join(this.root, s.meta.id),
      base,
      mode: this.mode,
      option: s.meta.option,
      signal: s.busy?.signal ?? new AbortController().signal,
    }
  }

  view(s: Session, origin: string) {
    const { token, ...info } = s.meta
    const p = this.project(info.project)
    return {
      ...info,
      title: p.title,
      range: p.options?.find((o) => o.id === info.option)?.title,
      mode: this.mode,
      taskUrl: info.closedAt ? null : origin + '/s/' + token + '/task',
      busy: !!s.busy,
      final: s.final,
      reports: s.reports.map(({ details, rows, ...main }) => main),
    }
  }

  close(s: Session) {
    s.meta.closedAt = now()
    save(join(this.root, s.meta.id, 'session.json'), s.meta)
    s.busy?.abort()
  }

  writable(s: Session) {
    if (s.meta.closedAt || s.final) throw new Problem('会话已关闭或已冻结', 409)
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

  archive(s: Session) {
    if (!s.final) throw new Problem('尚未冻结', 409)
    const dir = join(this.root, s.meta.id, 'final')
    const r: Report = load(join(dir, 'results.json'))
    const filename = r.filename ?? 'agent.ts'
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
    return zipSync(files)
  }
}
export type SessionView = ReturnType<Store['view']>
