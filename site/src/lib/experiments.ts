import { useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import { questionSetSchema } from '../../../packages/engine/questions/types.ts'
import { ensure } from '../../../packages/engine/types.ts'
import {
  manifestForConfig,
  validateHarnessConfig,
  computeHarnessFingerprint,
} from '../../../packages/engine/harness/config.ts'
import type { HarnessRunHost } from '../../../packages/engine/harness/context.ts'
import type { HarnessRunRecord, HarnessCaseRun } from '../../../packages/engine/harness/types.ts'
import {
  createQuestionTask,
  loadQuestion,
  questionConfigErrors,
  type QuestionCatalog,
  type Question,
} from '../../../packages/engine/questions/index.ts'
import {
  attemptDigest,
  createRun,
  gradeRecord,
  makeProfile,
} from '../../../packages/engine/experiments/attempt.ts'
import { prepareQueue } from '../../../packages/engine/experiments/queue.ts'
import {
  exportResults,
  inspectResults,
  readResults,
  savedPlanSchema,
} from '../../../packages/engine/experiments/archive.ts'
import {
  currentEvaluation,
  resultsCsv,
  sameQuestion,
} from '../../../packages/engine/experiments/results.ts'
import type { ResultBundle, TestPlan, TestRun } from '../../../packages/engine/experiments/types.ts'
import type { ChatSetup } from '../components/harness/ChatSettings'
import { useManualDriver } from '../components/harness/ManualDriver'
import { createBrowserSandbox } from '../components/harness/browserSandbox'
import { blankSetup, publicSetup, restoreSetup, type SavedSetup } from './chatSetup'
import { connection, defaults, profileStorage } from './connections'
import { BrowserExperiments } from './experimentStore'
import type { Experiments, BrowserExperimentLibrary } from './experimentTypes'
export type { Experiments } from './experimentTypes'

const root = import.meta.env.BASE_URL.replace(/\/?$/, '/') + 'data/questions/'
const problem = (e: unknown) =>
  e instanceof Error ? e.message : '无法保存测试记录，请检查浏览器存储空间。'
const read = async (path: string) => {
  const res = await fetch(root + path)
  ensure(res.ok, '无法加载题库文件 ' + path)
  return new Uint8Array(await res.arrayBuffer())
}

export function download(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1500)
}

async function withRunLock(id: string, execute: () => Promise<void>) {
  if (!navigator.locks) return execute()
  return navigator.locks.request('llmbench-queue-' + id, { ifAvailable: true }, async (lock) => {
    ensure(lock, '另一页面正在执行此批次')
    await execute()
  })
}

async function recover(db: BrowserExperiments) {
  for (const run of await db.runs.toArray()) {
    if (run.state !== 'running' && run.state !== 'interrupted') continue
    await withRunLock(run.id, async () => {
      const actual = await db.runs.get(run.id)
      if (!actual || !['running', 'interrupted'].includes(actual.state)) return
      const rows = await db.attempts.where('runId').equals(run.id).toArray()
      for (const row of rows.filter((r) => r.status === 'running')) {
        const record = await db.load(row.id)
        const a = record.attempt
        a.status = 'interrupted'
        a.finishedAt = a.startedAt + Math.round(a.elapsedSeconds * 1000)
        a.error = '页面在交卷前中断，未自动重发请求'
        a.digest = await attemptDigest(record)
        if (record.trace)
          Object.assign(record.trace, {
            state: 'aborted',
            finishedAt: a.finishedAt,
            error: a.error,
          })
        await db.saveAttempt(record)
      }
      if (actual.state === 'running') await db.saveRun({ ...actual, state: 'interrupted' })
    }).catch((e) => {
      if (problem(e) !== '另一页面正在执行此批次') throw e
    })
  }
}

type Library = Awaited<ReturnType<BrowserExperiments['library']>>
type Operation = { controller: AbortController; pause: boolean }

export function useExperiments(): BrowserExperimentLibrary {
  const [catalog, setCatalog] = useState<QuestionCatalog>()
  const [library, setLibrary] = useState<Library>({ runs: [], rows: [], plans: [], sets: [] })
  const [error, setError] = useState('')
  const [active, setActive] = useState<Experiments['active']>()
  const { pending, manual } = useManualDriver()
  const database = useRef<BrowserExperiments | null>(null)
  const op = useRef<Operation | null>(null)
  const bindings = useRef(new Map<string, SavedSetup>())
  const keys = useRef(new Map<string, string>())
  const incoming = useRef<ResultBundle | undefined>(undefined)
  const cache = useRef(new Map<string, Question>())
  const db = () => {
    ensure(database.current, '测试记录库尚未就绪')
    return database.current
  }
  const refresh = async () => setLibrary(await db().library())

  useEffect(() => {
    const storage = new BrowserExperiments()
    database.current = storage
    let live = true
    const invalidate = (e: StorageEvent) => {
      if (e.key !== profileStorage && e.key !== null) return
      keys.current.clear()
      op.current?.controller.abort()
    }
    window.addEventListener('storage', invalidate)
    void (async () => {
      await recover(storage)
      const data = await storage.library()
      const loaded = new Map<string, SavedSetup>()
      await storage.bindings.each((setup, cursor) => {
        loaded.set(String(cursor.primaryKey), setup)
      })
      if (!live) return
      bindings.current = loaded
      setLibrary(data)
      const result: QuestionCatalog = JSON.parse(
        new TextDecoder().decode(await read('catalog.json')),
      )
      ensure(Array.isArray(result.questions) && Array.isArray(result.sets), '题库目录不完整')
      if (live) setCatalog(result)
    })().catch((e) => {
      if (live) setError(problem(e))
    })
    return () => {
      live = false
      window.removeEventListener('storage', invalidate)
      op.current?.controller.abort()
      storage.close()
      database.current = null
    }
  }, [])

  async function lookup(id: string) {
    const meta = catalog?.questions.find((q) => q.id === id)
    if (!meta) return
    const previous = cache.current.get(id)
    if (previous) return previous
    const q = await loadQuestion(meta, read)
    if (cache.current.size >= 24) cache.current.delete(cache.current.keys().next().value!)
    cache.current.set(id, q)
    return q
  }
  async function question(id: string) {
    const q = await lookup(id)
    ensure(q, '题目不可用 ' + id)
    return q
  }
  function hostFor(setup: ChatSetup, signal: AbortSignal, requireKey = true): HarnessRunHost {
    const { draft, mode, systemPrompt } = setup
    publicSetup(setup)
    const conn =
      mode === 'live'
        ? connection(
            draft.base,
            draft.key,
            draft.options,
            [draft.profile, systemPrompt],
            requireKey,
          )
        : undefined
    return {
      mode,
      systemPrompt,
      baseUrl: conn?.base,
      apiKey: conn?.key,
      options: conn?.options ?? defaults,
      supportsImages: mode !== 'live' || !setup.unsupported?.images,
      supportsTools: mode !== 'live' || !setup.unsupported?.tools,
      sandbox: createBrowserSandbox(),
      signal,
      manual: mode === 'manual' ? manual : undefined,
    }
  }
  function preflight(ids: string[], setup: ChatSetup) {
    return preflightQuestions(catalog, ids, setup, () =>
      hostFor(setup, new AbortController().signal),
    )
  }
  async function bind(id: string, setup: ChatSetup) {
    const saved = publicSetup(setup)
    await db().bindings.put(saved, id)
    bindings.current.set(id, saved)
    if (setup.draft.key) keys.current.set(id, setup.draft.key)
    else keys.current.delete(id)
  }
  function setupFor(item: TestRun | TestPlan): ChatSetup {
    const binding = bindings.current.get(item.id)
    if (binding) {
      const next = restoreSetup(structuredClone(binding))
      next.draft.key = keys.current.get(item.id) ?? next.draft.key
      return next
    }
    const p = item.profile
    const next = blankSetup()
    if (p.options)
      next.draft = { ...next.draft, options: p.options, key: '', profile: '', base: '' }
    return {
      ...next,
      config: structuredClone(p.config),
      systemPrompt: p.systemPrompt ?? '',
      mode: p.mode,
    }
  }

  async function start(ids: string[], setup: ChatSetup, title?: string, resume?: TestRun) {
    ensure(!op.current, '已经有批次在执行')
    const errors = preflight(ids, setup)
    ensure(!errors.length, errors.join('。'))
    const operation = { controller: new AbortController(), pause: false }
    op.current = operation
    setError('')
    const finish = () => {
      op.current = null
      setActive(undefined)
    }
    try {
      const host = hostFor(setup, operation.controller.signal)
      ensure(!host.apiKey || !title?.includes(host.apiKey), '批次名称不能包含密钥')
      const profile = await makeProfile(setup.config, host)
      const questions = await Promise.all(ids.map(question))
      const run =
        resume ??
        (await createRun(
          questions,
          profile,
          title || (ids.length === 1 ? questions[0].title : '通用答题 · ' + ids.length + ' 题'),
        ))
      ensure(
        profile.id === run.profile.id,
        '参测配置、连接或系统提示词已改变，请恢复配置或复制后新建测试',
      )
      const storage = db()
      const execute = await prepareQueue({
        run,
        host,
        questions,
        previous: library.rows,
        pauseRequested: () => operation.pause,
        writer: {
          async saveRun(item) {
            await storage.saveRun(item)
            setLibrary((prev) => ({
              ...prev,
              runs: [item, ...prev.runs.filter((r) => r.id !== item.id)],
            }))
          },
          async saveAttempt(record) {
            await storage.saveAttempt(record)
            const row = { ...record.attempt, hasTrace: !!record.trace }
            setLibrary((prev) => ({
              ...prev,
              rows: [row, ...prev.rows.filter((r) => r.id !== row.id)],
            }))
            setActive({ runId: run.id, attemptId: row.id, pausing: operation.pause })
          },
          async saveEvaluation(evaluation) {
            await storage.saveEvaluation(evaluation)
            setLibrary((prev) => ({
              ...prev,
              rows: prev.rows.map((row) =>
                row.id === evaluation.attemptId ? { ...row, evaluation } : row,
              ),
            }))
          },
        },
      })
      host.signal.throwIfAborted()
      await bind(run.id, setup)
      setActive({ runId: run.id, pausing: false })
      // Resolve the navigation after the first durable batch write, not after the whole queue.
      await new Promise<void>((resolve, reject) => {
        void withRunLock(run.id, async () => {
          if (resume) {
            const stored = await storage.runs.get(run.id)
            ensure(stored?.updated === resume.updated, '批次在其他页面发生变化，请刷新')
          } else await storage.runs.add(run)
          setLibrary((prev) => ({
            ...prev,
            runs: [run, ...prev.runs.filter((r) => r.id !== run.id)],
          }))
          resolve()
          await execute()
        })
          .catch((e) => {
            setError(problem(e))
            reject(e)
          })
          .finally(finish)
      })
      return run.id
    } catch (e) {
      finish()
      throw e
    }
  }
  const getRun = (id: string) => {
    const r = library.runs.find((r) => r.id === id)
    ensure(r, '未找到批次')
    return r
  }

  return {
    ...library,
    catalog,
    busy: !!active,
    active,
    pending,
    error,
    clearError: () => setError(''),
    async preview(id) {
      const q = await question(id)
      return {
        id,
        title: q.title,
        tagline: '',
        description: q.prompt,
        recommendedTier: q.recommended,
        tags: q.tags,
        cases: [createQuestionTask(q)],
      }
    },
    setupFor,
    preflight,
    async saveSet(questions, title) {
      ensure(title.trim() && questions.length, '请填写题组名称并选择题目')
      await db().sets.add({ id: crypto.randomUUID(), questions, title: title.trim() })
      await refresh()
    },
    async savePlan(questions, setup, title) {
      const id = crypto.randomUUID()
      const host = hostFor(setup, new AbortController().signal, false)
      ensure(
        title.trim() && questions.length && (!host.apiKey || !title.includes(host.apiKey)),
        '请检查方案名称及题目',
      )
      await bind(id, setup)
      await db().plans.add({
        id,
        questions,
        title: title.trim(),
        profile: await makeProfile(setup.config, host),
        created: Date.now(),
      })
      await refresh()
    },
    async removePlan(id) {
      await db().plans.delete(id)
      await db().bindings.delete(id)
      bindings.current.delete(id)
      keys.current.delete(id)
      await refresh()
    },
    async removeSet(id) {
      await db().sets.delete(id)
      await refresh()
    },
    start,
    resume(runId, setup) {
      const r = getRun(runId)
      const missing = r.questions.filter(
        (q) => !library.rows.some((a) => a.runId === runId && a.questionId === q.id),
      )
      return start(
        missing.map((q) => q.id),
        setup,
        r.title,
        r,
      )
    },
    retry(runId, ids, setup) {
      const r = getRun(runId)
      return start(ids, setup, r.title, r)
    },
    pause() {
      if (op.current) op.current.pause = true
      setActive((a) => (a ? { ...a, pausing: true } : a))
    },
    stop() {
      op.current?.controller.abort()
    },
    async loadDetail(id) {
      return experimentDetail(await db().load(id), getRun)
    },
    async regrade(id) {
      const record = await db().load(id, false)
      const a = record.attempt
      const q = await question(a.questionId)
      const ref = getRun(a.runId).questions.find((r) => r.id === q.id)
      ensure(ref && sameQuestion(q, ref), '题目版本不同，仅可查看历史记录')
      ensure((await attemptDigest(record)) === a.digest, '冻结记录内容有变化，无法重新评分')
      const e = await gradeRecord(q, record, createBrowserSandbox())
      await db().saveEvaluation(e)
      await refresh()
      if (e.error) throw new Error(e.error)
    },
    async exportZip(ids, options) {
      const records = await Promise.all(ids.map((id) => db().load(id, !!options.traces)))
      const bytes = await exportResults({ runs: library.runs, records }, options)
      download('llmbench-results.zip', new Uint8Array(bytes), 'application/zip')
    },
    exportCsv(ids) {
      const selected = new Set(ids)
      download(
        'llmbench-results.csv',
        resultsCsv(
          library.runs,
          library.rows.filter((r) => selected.has(r.id)),
        ),
        'text/csv;charset=utf-8',
      )
    },
    async inspect(file) {
      incoming.current = undefined
      ensure(catalog, '题库尚未加载')
      ensure(file.size <= 128 * 1024 * 1024, '结果包超过 128 MiB')
      const bundle = await readResults(new Uint8Array(await file.arrayBuffer()))
      const { report, accepted } = await inspectResults(
        bundle,
        library,
        lookup,
        createBrowserSandbox(),
      )
      incoming.current = accepted
      return report
    },
    async confirm() {
      const bundle = incoming.current
      ensure(bundle, '请先选择结果包')
      await db().importResults(bundle)
      incoming.current = undefined
      await refresh()
    },
    async backup() {
      const { sets, plans, rows, runs } = library
      const data = new TextEncoder().encode(JSON.stringify({ sets, plans }))
      const records = await Promise.all(
        rows.filter((a) => a.status !== 'running').map((r) => db().load(r.id)),
      )
      const results = records.length
        ? await exportResults({ records, runs }, { traces: true, prompts: true, programs: true })
        : undefined
      return { library: data, results }
    },
    async inspectBackup(bytes, results) {
      const { sets, plans } = z
        .strictObject({
          sets: z.array(questionSetSchema),
          plans: z.array(savedPlanSchema),
        })
        .parse(JSON.parse(new TextDecoder().decode(bytes)))
      const items = results
        ? await inspectResults(await readResults(results), library, lookup, createBrowserSandbox())
        : undefined
      const newSets = sets.filter((s) => !library.sets.some((old) => old.id === s.id))
      const newPlans = plans.filter((p) => !library.plans.some((old) => old.id === p.id))
      return {
        message:
          '题库新增 ' +
          newSets.length +
          ' 个题组、' +
          newPlans.length +
          ' 个方案和 ' +
          (items?.report.added ?? 0) +
          ' 次作答。' +
          (items
            ? '重复 ' +
              items.report.duplicate +
              '，冲突 ' +
              items.report.conflict +
              '，版本不兼容 ' +
              items.report.incompatible +
              '，评分差异 ' +
              items.report.mismatch +
              '。'
            : '') +
          '已有题库记录不会被覆盖。恢复的测试批次只读，可复制后重新运行。',
        async apply() {
          const storage = db()
          if (items) await storage.importResults(items.accepted)
          await storage.transaction('rw', storage.plans, storage.sets, async () => {
            await storage.sets.bulkAdd(newSets)
            await storage.plans.bulkAdd(newPlans)
          })
          await refresh()
        },
      }
    },
  }
}

export function preflightQuestions(
  catalog: QuestionCatalog | undefined,
  ids: string[],
  setup: ChatSetup,
  check: () => void,
) {
  const errors = validateHarnessConfig(setup.config)
  if (!ids.length || new Set(ids).size !== ids.length) errors.push('请选择不重复的题号')
  for (const id of ids) {
    const q = catalog?.questions.find((item) => item.id === id)
    if (setup.mode === 'live' && setup.unsupported?.images && q?.hasImages)
      errors.push(id + ' 需要图片输入，请更换模型或移除此题')
    if (setup.mode === 'live' && setup.unsupported?.tools && q?.requirements?.tools?.length)
      errors.push(id + ' 需要调用题目工具，请更换模型或移除此题')
    if (!q || q.status !== 'active') errors.push(id + ' 不可用')
    else errors.push(...questionConfigErrors(q, setup.config).map((issue) => id + ' · ' + issue))
  }
  if (setup.mode === 'live') {
    if (
      setup.unsupported?.tools &&
      (setup.config.submission.mode !== 'text' ||
        Object.values(setup.config.capabilities).some(Boolean))
    )
      errors.push('当前模型不支持工具，请切换到 L0 和文本交卷')
    try {
      check()
    } catch (e) {
      errors.push(problem(e))
    }
  }
  return errors
}

export async function experimentDetail(
  {
    attempt: a,
    trace,
    snapshot,
    evaluations,
    frozen,
  }: import('../../../packages/engine/experiments/types.ts').AttemptRecord,
  getRun: (id: string) => TestRun,
) {
  const r = getRun(a.runId)
  const p = r.profile
  const q = r.questions.find((q) => q.id === a.questionId)!
  const evaluation = currentEvaluation(evaluations)
  const c: HarnessCaseRun = trace ?? {
    caseId: q.id,
    title: q.title,
    state: 'completed',
    startedAt: a.startedAt,
    finishedAt: a.finishedAt,
    elapsedSeconds: a.elapsedSeconds,
    phase: '结束',
    turns: [],
    usage: a.usage,
    submission: frozen.answer,
    answerSource: a.answerSource,
    termination: a.termination,
    error: a.error,
    memory: {},
    vfs: {},
    facts: [],
  }
  c.grade = evaluation?.grade
  c.gradingError = evaluation?.error
  const record: HarnessRunRecord = {
    id: a.id,
    name: r.title,
    kind: 'harness',
    version: p.engine,
    created: a.startedAt,
    updated: a.finishedAt ?? Date.now(),
    mode: p.mode,
    model: p.model,
    effort: p.options?.effort ?? '',
    api: p.options?.api ?? 'openai-chat',
    endpointHash: p.endpointHash ?? p.mode,
    scenarioId: q.id,
    scenarioTitle: q.title,
    scenarioHash: q.contentHash,
    config: p.config,
    budgets: p.config.limits,
    systemPrompt: p.systemPrompt,
    harnessFingerprint: await computeHarnessFingerprint(p.config),
    manifest: manifestForConfig(p.config),
    state: c.state === 'timeout' ? 'failed' : c.state,
    cases: [c],
    passedCases: c.grade?.passed ? 1 : 0,
    score: c.grade?.score ?? 0,
    maxScore: c.grade?.maxScore ?? 0,
  }
  return { record, frozen, evaluations, snapshot }
}
