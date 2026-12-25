import type { ServerResponse } from 'node:http'
import { z } from 'zod'
import { ensure, canonical } from '../types.ts'
import { manualDecisionSchema } from '../harness/drivers/manual.ts'
import { agentInputSchema, harnessConfigSchema, type HarnessRunRecord } from '../harness/index.ts'
import type { HarnessRunSummary } from '../harness/summary.ts'
import { createNodeSandbox } from '../harness/node-sandbox.ts'
import { attemptDigest, gradeRecord, makeProfile } from '../experiments/attempt.ts'
import { exportResults, inspectResults, readResults } from '../experiments/archive.ts'
import { sameQuestion } from '../experiments/results.ts'
import type { TestRun } from '../experiments/types.ts'
import { questionId, questionSetSchema } from '../questions/types.ts'
import { Workspace } from './workspace.ts'
import { Interactive, setupSchema, type LocalSetup } from './interactive.ts'
import { Matrix } from './matrix.ts'
import { Admission } from './admission.ts'
import { Workshop } from './workshop.ts'
import { Problem } from './types.ts'

const preset = z.strictObject({
  id: z.uuid(),
  name: z.string().trim().min(1).max(80),
  config: harnessConfigSchema,
  version: z.literal(1),
  createdAt: z.int(),
  updatedAt: z.int(),
})
const selection = z
  .array(questionId)
  .min(1)
  .refine((ids) => new Set(ids).size === ids.length, '题号重复')
const name = z.string().trim().min(1).max(120)
export interface Capabilities {
  docker: boolean
  chromium: boolean
  trusted: boolean
  disabled: string[]
}
export class Workbench {
  db: Workspace
  matrix: Matrix
  interactive: Interactive
  workshop: Workshop
  admission: Admission
  capabilities: Capabilities
  private timer: NodeJS.Timeout
  constructor(db: Workspace, capabilities: Capabilities) {
    this.db = db
    this.capabilities = capabilities
    this.matrix = new Matrix(db)
    this.interactive = new Interactive(db, this.matrix)
    this.workshop = new Workshop(db)
    this.admission = new Admission(db)
    this.timer = setInterval(() => {
      try {
        if (db.get<boolean>('preferences', 'daily')) db.daily()
      } catch {
        console.warn('工作区每日备份失败，请检查存储空间')
      }
    }, 3600000).unref()
  }
  async close() {
    clearInterval(this.timer)
    await Promise.all([this.interactive.close(), this.matrix.close()])
    this.db.close()
  }
  async state() {
    const { db, matrix, interactive } = this
    const { catalog } = await db.questions()
    const lib = db.library()
    const bindings = Object.fromEntries(
      [...lib.runs, ...lib.plans]
        .filter((item) => item.profile.mode === 'live' && !('imported' in item && item.imported))
        .map((item) => [item.id, db.get<string>('runModel', item.id)]),
    )
    return {
      catalog,
      ...lib,
      bindings,
      models: matrix.models(),
      active: matrix.active(),
      activities: interactive.status(),
      summaries: db.list<HarnessRunSummary>('summaries'),
      presets: db.list<z.infer<typeof preset>>('presets'),
      defaults: db.get<LocalSetup>('preferences', 'defaults'),
      backups: db.backups(),
      daily: !!db.get('preferences', 'daily'),
      capabilities: this.capabilities,
      revision: db.revision,
    }
  }
  // Authenticated fetch stream. Only notify clients of new revisions and live text.
  // Slow or disconnected tabs can always re-read the authoritative session and progress.
  watch(res: ServerResponse) {
    res.writeHead(200, {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'X-Accel-Buffering': 'no',
    })
    let last = '',
      sent = 0
    const update = () => {
      if (res.writableNeedDrain || res.destroyed) return
      const line = JSON.stringify({ revision: this.db.revision, deltas: this.interactive.deltas() })
      if (last === line && Date.now() - sent < 12000) return
      try {
        this.db.assertPublic(line)
      } catch {
        return
      }
      res.write(line + '\n')
      last = line
      sent = Date.now()
    }
    const timer = setInterval(update, 120)
    res.once('close', () => clearInterval(timer))
    update()
  }
  async import(bytes: Uint8Array, confirm: boolean) {
    const { db } = this
    const { questions } = await db.questions()
    const result = await inspectResults(
      await readResults(bytes),
      db.library(),
      async (id) => questions.find((q) => q.id === id),
      createNodeSandbox(),
    )
    if (confirm) db.importResults(result.accepted)
    return result.report
  }
  async handle(scope: string, action: string, p: Record<string, unknown>) {
    const { db, interactive, matrix } = this
    if (scope === 'matrix') return matrix.handle(action, p)
    if (scope === 'workshop') return this.workshop.handle(action, p)
    if (scope === 'admission') return this.admission.handle(action, p)
    if (scope !== 'core') throw new Problem('未知工作区服务', 404)
    db.assertPublic(p)
    const id = () => z.string().min(1).max(160).parse(p.id)
    const setup = () => setupSchema.parse(p.setup)
    const idle = () => ensure(!interactive.active(id()), '请等待执行结束')
    switch (action) {
      case 'state':
        return this.state()
      case 'question':
        return db.question(id())
      case 'reload':
        db.invalidateQuestions()
        return this.state()
      case 'daily':
        db.put('preferences', 'daily', z.boolean().parse(p.enabled))
        if (p.enabled) db.daily()
        return true
      case 'backup':
        return db.backup()
      case 'defaults':
        return db.put('preferences', 'defaults', setup())
      case 'presets': {
        const next = preset.array().parse(p.entries)
        ensure(new Set(next.map((s) => s.name)).size === next.length, '重复配置名称')
        const old = db.list<z.infer<typeof preset>>('presets')
        ensure(canonical(p.previous) === canonical(old), '配置已在其他页面更改，请刷新')
        return db.transaction(() => {
          for (const item of old) db.remove('presets', item.id)
          for (const item of next) db.put('presets', item.id, item)
        })
      }
      case 'chat': {
        const selected = setup()
        const content = selected.scenarioId ? [] : agentInputSchema.parse(p.content)
        return interactive.chat(
          selected,
          content,
          z.uuid().optional().parse(p.id),
          z.int().optional().parse(p.updated),
        )
      }
      case 'record':
        return {
          record: db.get<HarnessRunRecord>('chats', id()),
          setup: db.get<LocalSetup>('chatSetup', id()),
          error: interactive.error(id()),
        }
      case 'setChat': {
        idle()
        ensure(db.get('chats', id()), '记录已不存在')
        return db.put('chatSetup', id(), setup())
      }
      case 'rename': {
        idle()
        const item = db.get<HarnessRunRecord>('chats', id())
        ensure(item, '旧记录已不存在')
        return interactive.saveChat({ ...item, name: name.parse(p.name), updated: Date.now() })
      }
      case 'merge': {
        const { mergeCompatibleHarnessRuns } = await import('../harness/archive.ts')
        const records = z
          .array(z.string())
          .min(2)
          .parse(p.ids)
          .map((k) => {
            const r = db.get<HarnessRunRecord>('chats', k)
            ensure(r && !r.chat && !interactive.active(k), '无法合并该记录')
            return r
          })
        const merged = mergeCompatibleHarnessRuns(records)
        interactive.saveChat(merged, setup())
        return merged
      }
      case 'deleteChat': {
        idle()
        return db.transaction(() => {
          for (const t of ['chats', 'summaries', 'chatSetup']) db.remove(t, id())
        })
      }
      case 'plan': {
        const data = setup()
        const ids = selection.parse(p.ids)
        const title = name.parse(p.title)
        const host = interactive.host(data, new AbortController())
        const profile = await makeProfile(data.config, host)
        const key = crypto.randomUUID()
        return db.transaction(() => {
          db.put('plans', key, { id: key, title, profile, questions: ids, created: Date.now() })
          if (data.mode === 'live') db.put('runModel', key, data.draft.profile)
        })
      }
      case 'set': {
        const set = questionSetSchema.parse({
          id: crypto.randomUUID(),
          title: name.parse(p.title),
          questions: selection.parse(p.ids),
        })
        return db.put('sets', set.id, set)
      }
      case 'removePlan':
        return db.transaction(() => {
          db.remove('plans', id())
          if (!db.get('runs', id())) db.remove('runModel', id())
        })
      case 'removeSet':
        return db.remove('sets', id())
      case 'batch':
        return interactive.batch(
          setup(),
          selection.parse(p.ids),
          z
            .string()
            .max(200)
            .parse(p.title ?? ''),
          z.uuid().optional().parse(p.id),
        )
      case 'answer':
        return interactive.control(
          id(),
          'answer',
          z.uuid().parse(p.token),
          manualDecisionSchema.parse(p.answer),
        )
      case 'pause':
      case 'stop':
        if (interactive.active(id())) return interactive.control(id(), action)
        return matrix.control(id(), action)
      case 'detail':
        return db.load(id())
      case 'regrade': {
        const record = db.load(id(), false)
        const a = record.attempt
        const q = await db.question(a.questionId)
        const ref = db.get<TestRun>('runs', a.runId)?.questions.find((r) => r.id === q.id)
        ensure(ref && sameQuestion(q, ref), '题目版本已变化')
        ensure(a.digest === (await attemptDigest(record)), '冻结作答摘要不匹配')
        const e = await gradeRecord(q, record, createNodeSandbox())
        db.saveEvaluation(e)
        if (e.error) throw Error(e.error)
        return e
      }
      case 'export': {
        const opts = z
          .strictObject({
            traces: z.boolean().optional(),
            prompts: z.boolean().optional(),
            programs: z.boolean().optional(),
          })
          .parse(p.options)
        const records = z
          .array(z.uuid())
          .min(1)
          .parse(p.ids)
          .map((k) => db.load(k, opts.traces === true))
        return exportResults({ records, runs: db.library().runs }, opts)
      }
      default:
        throw new Problem('未知工作区操作', 404)
    }
  }
}
export type WorkbenchState = Awaited<ReturnType<Workbench['state']>>
