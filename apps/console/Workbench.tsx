import { lazy, useRef, useState, useCallback } from 'react'
import { createRoot } from 'react-dom/client'
import { Terminal, LogOut, CheckCircle2, HardDrive, RefreshCw } from 'lucide-react'
import { ensure } from '@llmbench/common'
import { type AttemptRecord, type TestRun, resultsCsv } from '@llmbench/experiments'
import { createQuestionTask, type Question } from '@llmbench/catalog'
import type { ManualDecision } from '@llmbench/harness'
import type { WorkbenchState } from '@llmbench/local/workbench'
import '@llmbench/harness-ui/style.css'
import { HarnessShell } from '@llmbench/workbench-ui/HarnessShell'
import {
  createLocalHost,
  fromLocalSetup,
  type RemoteAgent,
  type SessionStore,
} from '@llmbench/harness-ui/agentHost'
import { blankSetup, publicSetup } from '@llmbench/harness-ui/chatSetup'
import type { ChatSetup } from '@llmbench/harness-ui/ChatSettings'
import {
  experimentDetail,
  download,
  preflightQuestions,
  type Experiments,
} from '@llmbench/workbench-ui/experiments'
import { WorkbenchContext, type WorkbenchHost } from '@llmbench/workbench-ui/workbenchHost'
const MatrixPanel = lazy(() => import('./MatrixPanel'))
const WorkshopPanel = lazy(() => import('./WorkshopPanel'))
const AdmissionPanel = lazy(() => import('./AdmissionPanel'))
import { useWorkspace, logout, request, core, readRecord, errorText, service } from './workspaceApi'
import './workbench.css'

const matrix = service('matrix')
const workshop = service('workshop')
const admission = service('admission')

function SystemPanel({
  state,
  refresh,
}: {
  state: WorkbenchState
  refresh: () => Promise<WorkbenchState>
}) {
  const [message, show] = useState('')
  const [failed, fail] = useState('')
  const [busy, setBusy] = useState(false)
  const { capabilities: c } = state
  async function change(action: string, payload?: unknown) {
    setBusy(true)
    fail('')
    show('')
    try {
      const id = await core(action, payload)
      await refresh()
      show(
        action === 'backup'
          ? '已创建备份 ' + id
          : action === 'daily'
            ? '已更新每日备份设置'
            : '已刷新题库',
      )
    } catch (e) {
      fail(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="lc-scroll">
      <div className="lc-system">
        <section className="panel">
          <h2>服务环境</h2>
          <p>
            模型连接、QuickJS
            工具与批次队列均由本地服务执行。关闭页面后可重新打开，服务退出会中断正在进行的请求。
          </p>
          <dl>
            <dt>通用工作台</dt>
            <dd>Node.js · SQLite</dd>
            <dt>专项执行环境</dt>
            <dd>
              {c.trusted
                ? '本机受信任模式，请勿运行外部提交'
                : c.docker
                  ? 'Docker 隔离'
                  : '缺少 Docker 或 node:24-slim，容器项目已停用'}
            </dd>
            <dt>Chromium</dt>
            <dd>{c.chromium ? '可用' : '未检测到，部分取证与渲染不可用'}</dd>
          </dl>
          {[...new Set(Object.values(c.reasons ?? {}))].map((reason) => (
            <p key={reason}>{reason}</p>
          ))}
          <button disabled={busy} onClick={() => void change('reload')}>
            <RefreshCw size={15} />
            重新读取题库
          </button>
        </section>
        <section className="panel">
          <h2>工作区备份</h2>
          <p>
            当前有 {state.summaries.length} 条对话与自测，{state.runs.length} 个测试批次，
            {state.rows.length} 次作答。
          </p>
          <p>
            快照位于服务数据目录的 <code>workspace/backups/</code>，保留最近 10
            份。包含对话、作答、配置和草稿。连接只记录凭据引用。专项评测会话单独保存。
          </p>
          <div className="lc-actions">
            <button className="primary" disabled={busy} onClick={() => void change('backup')}>
              <HardDrive size={16} />
              立即备份
            </button>
            <label>
              <input
                type="checkbox"
                checked={state.daily}
                disabled={busy}
                onChange={(e) => void change('daily', { enabled: e.target.checked })}
              />{' '}
              启用每日备份
            </label>
          </div>
          {state.backups.length > 0 && (
            <details>
              <summary>已保存 {state.backups.length} 份快照</summary>
              {state.backups.map((id) => (
                <p key={id}>
                  <code>{id}</code>
                </p>
              ))}
            </details>
          )}
          <p>
            跨设备交换作答可在「成绩与比较」选择导出结果包。恢复整个工作区前请先停止服务，再按项目文档恢复快照。
          </p>
        </section>
        {message && (
          <div role="status" className="wh-alert info">
            {message}
          </div>
        )}
        {failed && (
          <div role="alert" className="wh-alert bad">
            {failed}
          </div>
        )}
      </div>
    </div>
  )
}

function App() {
  const { state, error, refresh, streams } = useWorkspace()
  const [problem, setProblem] = useState('')
  const changed = useRef(false)
  const onDirty = useCallback((value: boolean) => {
    changed.current = value
  }, [])
  const file = useRef<File | undefined>(undefined)
  function report(e: unknown) {
    setProblem(errorText(e))
  }
  if (!state)
    return (
      <div className="lc-connecting">
        <Terminal />
        {error || '连接本地工作台…'}
        {error && <button onClick={logout}>重新登录</button>}
      </div>
    )
  const { activities, models, active, rows, runs, catalog } = state
  async function mutate<T = void>(action: string, payload?: unknown) {
    const value = await core<T>(action, payload)
    await refresh()
    return value
  }
  function control(id: string, action: string, payload?: object) {
    void mutate(action, { id, ...payload }).catch(report)
  }
  function waiting(id: string) {
    const pending = activities.find((a) => a.id === id)?.pending
    if (!pending) return null
    return {
      view: pending.view,
      submit: (answer: ManualDecision) => control(id, 'answer', { token: pending.token, answer }),
    }
  }
  function runById(id: string): TestRun {
    const run = runs.find((r) => r.id === id)
    ensure(run, '未找到该测试批次')
    return run
  }
  function start(ids: string[], setup: ChatSetup, title?: string, id?: string) {
    return mutate<string>('batch', {
      ids,
      setup: publicSetup(setup),
      title,
      id,
    })
  }
  const experiments: Experiments = {
    catalog,
    runs,
    rows,
    plans: state.plans,
    sets: state.sets,
    pending: null,
    busy: false,
    error: problem,
    clearError: () => setProblem(''),
    async preview(id) {
      const q = await core<Question>('question', { id })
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
    setupFor(item) {
      const p = item.profile
      const next = blankSetup()
      const model = models.find((m) => m.id === state.bindings[item.id])
      if (model)
        next.draft = {
          profile: model.id,
          base: model.base,
          key: '',
          options: model.options,
        }
      else if (p.options) next.draft.options = p.options
      return {
        ...next,
        mode: p.mode,
        config: p.config,
        systemPrompt: p.systemPrompt ?? '',
        unsupported: model?.unsupported,
      }
    },
    preflight(ids, setup) {
      return preflightQuestions(catalog, ids, setup, () => {
        const model = models.find((m) => m.id === setup.draft.profile)
        ensure(model?.ready, '请选择可用的本地模型连接')
      })
    },
    saveSet: (ids, title) => mutate('set', { ids, title }),
    savePlan: (ids, setup, title) => mutate('plan', { ids, title, setup: publicSetup(setup) }),
    removeSet: (id) => mutate('removeSet', { id }),
    removePlan: (id) => mutate('removePlan', { id }),
    start,
    resume(id, setup) {
      const r = runById(id)
      return start(
        r.questions
          .map((q) => q.id)
          .filter((key) => !rows.some((a) => a.runId === id && a.questionId === key)),
        setup,
        r.title,
        id,
      )
    },
    retry: (id, ids, setup) => start(ids, setup, runById(id).title, id),
    activityFor(id) {
      const op = activities.find((a) => a.id === id)
      const live = op || active.runIds.includes(id)
      return {
        active: live
          ? {
              runId: id,
              attemptId:
                op?.attemptId ?? rows.find((a) => a.runId === id && a.status === 'running')?.id,
              pausing: !!op?.pausing,
            }
          : undefined,
        pending: waiting(id),
        pause: () => control(id, 'pause'),
        stop: () => control(id, 'stop'),
      }
    },
    pause() {},
    stop() {},
    async loadDetail(id) {
      return experimentDetail(await core<AttemptRecord>('detail', { id }), runById)
    },
    regrade: (id) => mutate('regrade', { id }),
    async exportZip(ids, options) {
      const bytes = await (await request('core/export', { ids, options })).arrayBuffer()
      download('llmbench-results.zip', bytes, 'application/zip')
    },
    exportCsv(ids) {
      const chosen = new Set(ids)
      download(
        'llmbench-results.csv',
        resultsCsv(
          runs,
          rows.filter((a) => chosen.has(a.id)),
        ),
        'text/csv;charset=utf-8',
      )
    },
    async inspect(input) {
      file.current = undefined
      const report = await core<Awaited<ReturnType<Experiments['inspect']>>>('inspect', input)
      file.current = input
      return report
    },
    async confirm() {
      ensure(file.current, '请先检查结果包')
      await mutate('import', file.current)
      file.current = undefined
    },
  }
  const store: SessionStore = {
    summaries: state.summaries,
    error: false,
    async loadRun(id) {
      const result = await readRecord(id)
      if (result.error) setProblem(result.error)
      return result.record
    },
    async loadSetup(id) {
      return (await readRecord(id)).setup
    },
    saveSetup: (id, setup) => mutate('setChat', { id, setup }),
    async saveRun(r) {
      await mutate('rename', { id: r.id, name: r.name })
      return true
    },
    async deleteRun(id) {
      await mutate('deleteChat', { id })
      return true
    },
  }
  const remote: RemoteAgent = {
    models,
    presets: state.presets,
    savePresets: (entries) => mutate('presets', { entries, previous: state.presets }),
    defaults: () => (state.defaults ? fromLocalSetup(state.defaults) : blankSetup()),
    saveDefaults: (setup) => mutate('defaults', { setup }),
    merge: (ids, setup) => mutate('merge', { ids, setup }),
    async chat(setup, content, run) {
      const id = await mutate<string>('chat', {
        setup,
        content,
        id: run?.id,
        updated: run?.updated,
      })
      const result = await readRecord(id)
      ensure(result.record && !result.error, result.error || '对话写入失败')
      return result.record
    },
    async selfTest(setup, signal) {
      const id = await core<string>('chat', { setup })
      const stop = () => control(id, 'stop')
      if (signal.aborted) stop()
      signal.addEventListener('abort', stop, { once: true })
      try {
        do {
          await new Promise((r) => setTimeout(r, 180))
        } while ((await refresh()).activities.some((a) => a.id === id))
        const result = await readRecord(id)
        ensure(result.record && !result.error, result.error || '无法读取自测记录')
        return result.record
      } finally {
        signal.removeEventListener('abort', stop)
      }
    },
    activity(id) {
      if (activities.some((a) => a.id === id))
        return {
          pending: waiting(id),
          text: streams.find((s) => s.id === id)?.text ?? '',
        }
    },
    stop: (id) => control(id, 'stop'),
  }
  const host: WorkbenchHost = {
    canLeave: () =>
      !changed.current || window.confirm('题目有未保存的修改，确定离开并放弃这些修改？'),
    count: active.count + activities.filter((a) => a.kind === 'batch').length,
    render(view, openRun) {
      const done = new Map<string, Set<string>>()
      for (const row of rows) {
        if (row.status === 'running') continue
        const ids = done.get(row.runId) ?? new Set<string>()
        ids.add(row.questionId)
        done.set(row.runId, ids)
      }
      const offline = runs
        .filter((r) => !r.imported && r.profile.mode !== 'live')
        .map((r) => ({
          id: r.id,
          title: r.title,
          total: r.questions.length,
          done: done.get(r.id)?.size ?? 0,
          mode: r.profile.mode === 'manual' ? '手动调试' : '离线演示',
          status: activities.find((a) => a.id === r.id)?.pending
            ? '等待输入'
            : {
                ready: '就绪',
                running: '运行中',
                completed: '已完成',
                paused: '已暂停',
                interrupted: '已中断',
                aborted: '已中止',
              }[r.state],
        }))
      switch (view.section) {
        case 'matrix':
        case 'connections':
          return (
            <MatrixPanel
              offline={offline}
              key={view.section}
              page={view.section}
              call={matrix}
              openRun={openRun}
              selected={view.selected ?? []}
            />
          )
        case 'workshop':
          return (
            <WorkshopPanel
              call={workshop}
              onDirty={onDirty}
              refresh={() => void refresh().catch(report)}
            />
          )
        case 'admission':
          return <AdmissionPanel call={admission} openRun={openRun} />
        case 'system':
          return <SystemPanel state={state} refresh={refresh} />
      }
    },
  }
  return (
    <WorkbenchContext.Provider value={host}>
      <div className="lc-shell">
        <div className="lc-top">
          <a href="/">
            <Terminal size={20} />
            LLMBench <b>LOCAL</b>
          </a>
          <span>
            {error ? (
              '正在重连'
            ) : (
              <>
                <CheckCircle2 size={14} />
                本地工作台
              </>
            )}
          </span>
          <button className="ghost" onClick={logout}>
            <LogOut size={15} />
            退出
          </button>
        </div>
        {(error || problem) && (
          <div className="lc-error" role="alert">
            {error || problem}
            <button onClick={() => (error ? logout() : setProblem(''))}>
              {error ? '重新登录' : '关闭'}
            </button>
          </div>
        )}
        <HarnessShell host={createLocalHost(store, remote)} experiments={experiments} />
      </div>
    </WorkbenchContext.Provider>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
