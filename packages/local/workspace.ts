import { DatabaseSync } from 'node:sqlite'
import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { readQuestions } from '@llmbench/publishing/questions'
import { ensure } from '@llmbench/common'
import {
  appendEvaluation,
  assertAttemptWrite,
  assertRunWrite,
  attemptDigest,
  canImportRun,
  resultRow,
  type AttemptRecord,
  type Evaluation,
  type ExperimentStore,
  type ResultBundle,
  type ResultRow,
  type TestPlan,
  type TestRun,
} from '@llmbench/experiments'
import type { QuestionSet } from '@llmbench/questions'
import type { HarnessRunRecord } from '@llmbench/harness'

type Source = 'managed' | 'imported' | 'manual' | 'demo' | 'external'
type Row = { value: string | null; hash: string | null }
type Payload = Pick<AttemptRecord, 'snapshot' | 'frozen'>
const digest = (s: string) => createHash('sha256').update(s).digest('hex')
const mkdir = (path: string) => mkdirSync(path, { recursive: true, mode: 0o700 })
const backupName = /^\d{4}-\d\d-\d\dT[\d.-]+Z-[a-f0-9]{8}$/

// Keep metadata queries small. Large JSON documents and immutable traces live outside SQLite.
// Blob files are installed before the row becomes visible, so a crash can leave only an orphan.
export class Workspace implements ExperimentStore {
  readonly root: string
  readonly repo: string
  private sql: DatabaseSync
  private keys = new Set<string>()
  private catalog?: ReturnType<typeof readQuestions>
  private closed = false
  private replaced = new Set<string>()
  revision = 0
  constructor(root: string, repo: string) {
    this.root = root
    this.repo = repo
    mkdir(join(root, 'blobs'))
    mkdir(join(root, 'backups'))
    this.sql = new DatabaseSync(join(root, 'workspace.sqlite'))
    this.sql.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;')
    const version = this.sql.prepare('PRAGMA user_version').get()!.user_version
    ensure(version === 0 || version === 1, '工作区版本过新，请升级控制台')
    if (!version)
      this.sql.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE entries (
        scope TEXT NOT NULL, id TEXT NOT NULL, value TEXT, hash TEXT, updated INTEGER NOT NULL,
        PRIMARY KEY(scope,id), CHECK ((value IS NULL) <> (hash IS NULL))
      ) WITHOUT ROWID;
      CREATE INDEX recent ON entries(scope,updated DESC);
      PRAGMA user_version=1;
      COMMIT;
    `)
    this.sql.exec('CREATE INDEX IF NOT EXISTS by_hash ON entries(hash) WHERE hash IS NOT NULL')
  }

  protect(secret: string) {
    if (secret) this.keys.add(secret)
  }
  assertPublic(value: unknown) {
    const raw = typeof value === 'string' ? value : JSON.stringify(value)
    if (!raw) return
    for (const key of this.keys) {
      const match =
        key.length < 6
          ? raw === key || raw.includes(JSON.stringify(key))
          : raw.includes(key) || raw.includes(JSON.stringify(key).slice(1, -1))
      ensure(!match, '检测到已登记的凭据，请移除后重试')
    }
  }

  private blob(hash: string) {
    ensure(/^[0-9a-f]{64}$/.test(hash), '无效的工作区附件摘要')
    return join(this.root, 'blobs', hash)
  }
  private read<T>(row: Row): T {
    if (row.value !== null) return JSON.parse(row.value)
    const raw = readFileSync(this.blob(row.hash!), 'utf8')
    ensure(digest(raw) === row.hash, '工作区附件损坏，请恢复备份')
    return JSON.parse(raw)
  }
  get<T>(table: string, id: string): T | undefined {
    const row = this.sql
      .prepare('SELECT value,hash FROM entries WHERE scope=? AND id=?')
      .get(table, id)
    if (row) return this.read<T>(row as Row)
  }
  list<T>(table: string): T[] {
    return this.sql
      .prepare('SELECT value,hash FROM entries WHERE scope=? ORDER BY updated DESC')
      .all(table)
      .map((r) => this.read<T>(r as Row))
  }
  put(table: string, id: string, value: unknown) {
    ensure(typeof id === 'string' && id.length > 0, '无效记录编号')
    const raw = JSON.stringify(value)
    this.assertPublic(raw)
    const hash = raw.length >= 16384 || table === 'traces' ? digest(raw) : null
    if (hash) {
      const path = this.blob(hash)
      if (!existsSync(path)) {
        const tmp = path + '.' + randomUUID()
        writeFileSync(tmp, raw, { flag: 'wx', mode: 0o600, flush: true })
        renameSync(tmp, path)
      }
    }
    this.track(table, id, hash)
    this.sql
      .prepare('INSERT OR REPLACE INTO entries(scope,id,value,hash,updated) VALUES(?,?,?,?,?)')
      .run(table, id, hash ? null : raw, hash, Date.now())
    this.revision++
    this.prune()
  }
  // Defer unlinking superseded checkpoints until the outer transaction is committed.
  private track(table: string, id: string, next?: string | null) {
    const previous = this.sql
      .prepare('SELECT hash FROM entries WHERE scope=? AND id=?')
      .get(table, id)?.hash
    if (typeof previous === 'string' && previous !== next) this.replaced.add(previous)
  }
  private prune() {
    if (this.sql.isTransaction || !this.replaced.size) return
    const inUse = this.sql.prepare('SELECT 1 FROM entries WHERE hash=? LIMIT 1')
    for (const hash of this.replaced) {
      if (!inUse.get(hash)) {
        try {
          rmSync(this.blob(hash), { force: true })
        } catch {
          continue
        }
      }
      this.replaced.delete(hash)
    }
  }
  remove(table: string, id: string) {
    this.track(table, id)
    this.sql.prepare('DELETE FROM entries WHERE scope=? AND id=?').run(table, id)
    this.revision++
    this.prune()
  }
  transaction<T>(fn: () => T): T {
    const name = 't' + this.revision
    this.sql.exec('SAVEPOINT ' + name)
    try {
      const result = fn()
      ensure(!(result instanceof Promise), '工作区事务仅支持同步写入')
      this.sql.exec('RELEASE ' + name)
      return result
    } catch (error) {
      this.sql.exec('ROLLBACK TO ' + name + '; RELEASE ' + name)
      throw error
    } finally {
      this.prune()
    }
  }

  questions() {
    return (this.catalog ??= readQuestions(join(this.repo, 'content'))
      .then(({ catalog, questions }) => ({
        catalog,
        questions: questions.filter((q) => q.status === 'active'),
      }))
      .catch((error) => {
        this.invalidateQuestions()
        throw error
      }))
  }
  invalidateQuestions() {
    this.catalog = undefined
    this.revision++
  }
  async question(id: string) {
    const q = (await this.questions()).questions.find((item) => item.id === id)
    ensure(q, '未知或已停用题目 ' + id)
    return q
  }
  library() {
    return {
      runs: this.list<TestRun>('runs').sort((a, b) => b.updated - a.updated),
      rows: this.list<ResultRow>('attempts').sort((a, b) => b.startedAt - a.startedAt),
      plans: this.list<TestPlan>('plans').sort((a, b) => b.created - a.created),
      sets: this.list<QuestionSet>('sets'),
    }
  }
  source(id: string): Source {
    const source = this.get<Source>('sources', id)
    ensure(source, '缺少作答来源')
    return source
  }
  saveRun(run: TestRun) {
    const old = this.get<TestRun>('runs', run.id)
    assertRunWrite(old, run)
    this.put('runs', run.id, run)
  }
  saveAttempt(record: AttemptRecord, source?: Source) {
    const { attempt, trace, snapshot, frozen, evaluations } = record
    const { id } = attempt
    const old = this.get<ResultRow>('attempts', id)
    const run = this.get<TestRun>('runs', attempt.runId)
    assertAttemptWrite(run, old, attempt, evaluations, source === 'imported')
    const origin = run.imported
      ? 'imported'
      : run.profile.mode === 'live'
        ? (source ?? 'managed')
        : run.profile.mode
    ensure(!old || this.source(id) === origin, '不可改变作答来源')
    this.transaction(() => {
      if (!old) this.put('sources', id, origin)
      this.put('payloads', id, { snapshot, frozen })
      if (trace) this.put('traces', id, trace)
      else if (old?.hasTrace) this.remove('traces', id)
      this.put('attempts', id, resultRow(record))
      if (evaluations.length) this.put('evaluations', id, evaluations)
    })
  }
  saveEvaluation(e: Evaluation) {
    this.transaction(() => {
      const row = this.get<ResultRow>('attempts', e.attemptId)
      const history = this.get<Evaluation[]>('evaluations', e.attemptId) ?? []
      const next = appendEvaluation(row, history, e)
      this.put('evaluations', e.attemptId, next.evaluations)
      this.put('attempts', e.attemptId, next.row)
    })
  }
  load(id: string, withTrace = true): AttemptRecord {
    const row = this.get<ResultRow>('attempts', id)
    const payload = this.get<Payload>('payloads', id)
    ensure(row && payload, '未找到作答记录')
    const { evaluation, hasTrace, ...attempt } = row
    return {
      attempt,
      ...payload,
      trace: withTrace && hasTrace ? this.get('traces', id) : undefined,
      evaluations: this.get<Evaluation[]>('evaluations', id) ?? [],
    }
  }
  importResults(bundle: ResultBundle) {
    this.transaction(() => {
      for (const run of bundle.runs) {
        const old = this.get<TestRun>('runs', run.id)
        ensure(canImportRun(old, run), '批次冲突，请重新检查结果包')
        if (!old) this.put('runs', run.id, { ...run, imported: true })
      }
      for (const record of bundle.records) this.saveAttempt(record, 'imported')
    })
  }

  async recover() {
    const { rows, runs } = this.library()
    for (const row of rows.filter((r) => r.status === 'running')) {
      const record = this.load(row.id)
      const a = record.attempt
      a.status = 'interrupted'
      a.error = '本地服务中断，未自动重发请求'
      a.finishedAt = a.startedAt + Math.round(a.elapsedSeconds * 1000)
      a.digest = await attemptDigest(record)
      if (record.trace)
        Object.assign(record.trace, { state: 'aborted', finishedAt: a.finishedAt, error: a.error })
      this.saveAttempt(record, this.source(a.id))
    }
    for (const run of runs)
      if (run.state === 'running' && !run.imported) this.saveRun({ ...run, state: 'interrupted' })
    for (const item of this.list<{ id: string; state: string }>('summaries').filter(
      (s) => s.state === 'running',
    )) {
      const chat = this.get<HarnessRunRecord>('chats', item.id)
      if (!chat) continue
      chat.state = 'aborted'
      const last = chat.cases.at(-1)
      if (last?.state === 'running')
        Object.assign(last, {
          state: 'aborted',
          termination: 'aborted',
          error: '本地服务已重启，未重发请求',
          finishedAt: chat.updated,
        })
      this.transaction(() => {
        this.put('chats', item.id, chat)
        this.put('summaries', item.id, { ...item, state: chat.state })
      })
    }
    if (this.get<boolean>('preferences', 'daily')) this.daily()
  }
  backups() {
    return readdirSync(join(this.root, 'backups'))
      .filter((s) => backupName.test(s))
      .sort()
      .reverse()
  }
  daily() {
    if (!this.backups()[0]?.startsWith(new Date().toISOString().slice(0, 10))) this.backup()
  }
  backup() {
    const dir = join(this.root, 'backups')
    const id = new Date().toISOString().replaceAll(':', '-') + '-' + randomUUID().slice(0, 8)
    const staging = join(dir, '.' + id)
    mkdir(join(staging, 'blobs'))
    try {
      this.sql.prepare('VACUUM INTO ?').run(join(staging, 'workspace.sqlite'))
      const hashes = new Set(
        this.sql
          .prepare('SELECT DISTINCT hash FROM entries WHERE hash IS NOT NULL')
          .all()
          .map((r) => String(r.hash)),
      )
      for (const hash of hashes) linkSync(this.blob(hash), join(staging, 'blobs', hash))
      renameSync(staging, join(dir, id))
      for (const old of this.backups().slice(10)) rmSync(join(dir, old), { recursive: true })
      this.collect(hashes)
      this.revision++
      return id
    } catch (e) {
      rmSync(staging, { force: true, recursive: true })
      throw e
    }
  }
  private collect(hashes: Set<string>) {
    for (const file of readdirSync(join(this.root, 'blobs'))) {
      if (/^[0-9a-f]{64}$/.test(file) && !hashes.has(file)) rmSync(this.blob(file))
    }
  }
  close() {
    if (!this.closed) this.sql.close()
    this.keys.clear()
    this.closed = true
  }
}
