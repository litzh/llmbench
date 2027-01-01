import { useAgentHost } from 'web-harness/ui/agentHost'
import { type LocalView } from './workbenchHost.ts'
import { useEffect, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  BookmarkPlus,
  Check,
  ChevronRight,
  Cpu,
  Download,
  Eye,
  PanelLeft,
  Play,
  Settings2,
  Sparkles,
  Terminal,
  Upload,
  X,
} from 'lucide-react'
import { DEFAULT_BATCH_RETRIES, maxModelRequests } from '@llmbench/experiments'
import { inferPreset } from 'web-harness'
import type { Experiments, TestPlan, TestRun } from './experimentTypes.ts'
import { publicSetup } from 'web-harness/ui/chatSetup'
import ChatSettings, { type ChatSetup, type SettingsTab } from 'web-harness/ui/ChatSettings'
import { runModes } from 'web-harness/ui/RunComparison'
import {
  QuestionPreview,
  ResultExport,
  ResultImport,
  SaveDialog,
  useAction,
} from './ExperimentControls.tsx'
import { AttemptDialog, BatchPage, ScorePage } from './ExperimentResults.tsx'
import { QuestionBank } from './QuestionBank.tsx'
import './experiments.css'

export type DeskView =
  | LocalView
  | { page: 'bank' | 'plan' }
  | { page: 'scores'; ids?: string[]; mode?: ChatSetup['mode'] }
  | { page: 'run'; id: string }

function TaskBrief({
  ex,
  ids,
  preview,
}: {
  ex: Experiments
  ids: string[]
  preview: (id: string) => void
}) {
  const questions = ex.catalog?.questions.filter((q) => ids.includes(q.id)) ?? []
  const tools = [...new Set(questions.flatMap((q) => q.requirements?.tools ?? []))]
  return (
    <section className="wh-ex-brief" aria-label="题目与工具">
      <div className="wh-ex-actions">
        <strong>Web Harness</strong>
        <span className="wh-ex-grow" />
        <button className="text" onClick={() => preview(ids[0])}>
          预览首题提示词 <Eye size={15} />
        </button>
      </div>
      <p>
        每题单独载入初始提示词{questions.some((q) => q.hasImages) && '和题图'}
        ，答题记录与工具环境相互隔离。点击题号可检查题面。
      </p>
      {tools.length > 0 && (
        <div className="wh-ex-actions">
          <span>按题启用专用工具</span>
          {tools.map((name) => (
            <code key={name}>{name}</code>
          ))}
        </div>
      )}
    </section>
  )
}

function Plan({
  ex,
  ids,
  setup,
  change,
  remove,
  title,
  rename,
  settings,
  back,
  start,
  busy,
}: {
  ex: Experiments
  ids: string[]
  setup: ChatSetup
  change: (setup: ChatSetup) => void
  remove: (id: string) => void
  title: string
  rename: (next: string) => void
  settings: (tab: SettingsTab) => void
  back: () => void
  start: () => void
  busy: boolean
}) {
  const [preview, setPreview] = useState('')
  const [saved, setSaved] = useState('')
  const [save, setSave] = useState(false)
  const { mode, config, draft } = setup
  const { remote } = useAgentHost()
  const background = !!remote && mode === 'live'
  const requests = maxModelRequests(
    ids.length,
    config.limits.maxTurns,
    background ? DEFAULT_BATCH_RETRIES : 0,
  )
  const tier = inferPreset(config)
  const issues = ex.catalog ? ex.preflight(ids, setup) : []
  const needsModel = mode === 'live' && (!draft.options.model || !draft.base)
  return (
    <>
      <div className="wh-ex-scroll">
        <div className="wh-ex-page wh-ex-plan">
          <div className="wh-ex-title">
            <div>
              <h2>配置测试</h2>
              <p>
                {ids.length} 道题 · {background ? '由本地服务按并发设置执行' : '按顺序执行'}
                ，每题单独计时
              </p>
            </div>
            <button
              className="compact"
              disabled={busy || !ids.length}
              onClick={() => setSave(true)}
            >
              <BookmarkPlus size={16} />
              保存方案
            </button>
          </div>
          {saved && (
            <p className="wh-ex-success" role="status">
              <Check size={15} />
              已保存方案「{saved}」
            </p>
          )}
          <label>
            批次名称
            <input
              className="wh-ex-grow"
              value={title}
              placeholder="使用默认名称"
              maxLength={80}
              onChange={(e) => rename(e.target.value)}
            />
          </label>
          <div className="wh-ex-choices" role="group" aria-label="运行模式">
            {(
              [
                ['live', Cpu],
                ['manual', Terminal],
                ['demo', Sparkles],
              ] as const
            ).map(([key, Icon]) => (
              <button
                key={key}
                aria-pressed={mode === key}
                onClick={() => change({ ...setup, mode: key })}
              >
                <Icon size={16} />
                {runModes[key]}
              </button>
            ))}
          </div>
          <div className="wh-ex-prefs">
            {mode === 'live' && (
              <button onClick={() => settings('model')}>
                模型与连接<b>{draft.options.model || '选择模型'}</b>
                <ChevronRight size={15} />
              </button>
            )}
            <button onClick={() => settings('tools')}>
              工具与上下文
              <b>
                {tier === 'custom' ? '自定义' : tier} ·{' '}
                {Object.values(config.capabilities).filter(Boolean).length} 项能力
              </b>
              <ChevronRight size={15} />
            </button>
            <button onClick={() => settings('budget')}>
              单题预算
              <b>
                {config.limits.timeoutSeconds} 秒 · {config.limits.maxTurns} 轮
              </b>
              <ChevronRight size={15} />
            </button>
            <button onClick={() => settings('prompt')}>
              系统提示词<b>{setup.systemPrompt || '内置规则'}</b>
              <ChevronRight size={15} />
            </button>
          </div>
          {ids.length > 0 && <TaskBrief ex={ex} ids={ids} preview={setPreview} />}
          <div className="wh-ex-actions">
            <b>已选题目</b>
            <span className="wh-ex-grow" />
            <button className="text" onClick={back}>
              调整选题
            </button>
          </div>
          <div className="wh-ex-prefs">
            {ids.map((id) => {
              const q = ex.catalog?.questions.find((item) => item.id === id)
              return (
                <div className="wh-ex-actions" key={id}>
                  <button
                    aria-label={'预览 ' + id}
                    className="wh-ex-grow"
                    onClick={() => setPreview(id)}
                  >
                    <code>{id}</code>
                    <b>{q?.title || '题目缺失'}</b>
                    {q?.hasImages && <small>图片</small>}
                    {q?.requirements?.tools?.length && (
                      <small>{q.requirements.tools.join(' · ')}</small>
                    )}
                    <Eye size={15} />
                  </button>
                  <button
                    className="ghost square"
                    aria-label={'移除 ' + id}
                    onClick={() => remove(id)}
                  >
                    <X size={15} />
                  </button>
                </div>
              )
            })}
          </div>
          {issues.length > 0 && (
            <div className="wh-alert bad" role="alert">
              {issues.map((issue, i) => (
                <p key={i}>{issue}</p>
              ))}
              <button
                className="compact"
                onClick={() => settings(mode === 'live' ? 'model' : 'tools')}
              >
                调整配置
              </button>
            </div>
          )}
          <p className="wh-muted">
            {mode === 'live'
              ? '本次最多发起 ' +
                requests +
                ' 次模型请求，可能产生费用。' +
                (background
                  ? '每题遇到临时错误最多自动重试 ' +
                    DEFAULT_BATCH_RETRIES +
                    ' 次，已计入上限。关闭页面后仍在本地服务执行，可在「测试任务」中中止。'
                  : '关闭页面将中断当前题目。')
              : mode === 'manual'
                ? '手动输入答案或工具调用，等待输入时暂停单题计时。'
                : '使用题目附带的脚本验证执行与判分流程，无需连接模型。'}
          </p>
        </div>
      </div>
      <div className="wh-ex-bottom">
        <div className="wh-ex-actions">
          <button className="ghost" disabled={busy} onClick={back}>
            <ArrowLeft size={16} />
            返回选题
          </button>
          <span className="wh-ex-grow" />
          <button
            className="primary"
            disabled={busy || !ex.catalog || !ids.length || (!needsModel && issues.length > 0)}
            onClick={needsModel ? () => settings('model') : start}
          >
            <Play size={15} />
            {needsModel ? '配置模型连接' : '开始测试'}
          </button>
        </div>
      </div>
      {preview && (
        <QuestionPreview ex={ex} id={preview} config={config} close={() => setPreview('')} />
      )}
      {save && (
        <SaveDialog
          title="保存测试方案"
          initial={title}
          save={async (name) => {
            publicSetup(setup)
            await ex.savePlan(ids, setup, name)
            setSaved(name)
          }}
          close={() => setSave(false)}
        />
      )}
    </>
  )
}

export default function ExperimentDesk({
  ex,
  view,
  navigate,
  toggleSidebar,
  initialIds = [],
  onSelection,
}: {
  ex: Experiments
  view: DeskView
  navigate: (view?: DeskView) => void
  toggleSidebar?: () => void
  initialIds?: string[]
  onSelection?: (ids: string[], page: DeskView['page']) => void
}) {
  const { remote: local, settings: hostSettings } = useAgentHost()
  const [ids, setIds] = useState<string[]>(initialIds)
  useEffect(() => {
    onSelection?.(ids, view.page)
  }, [ids, view.page, onSelection])
  const [title, setTitle] = useState('')
  const [setup, setSetup] = useState(() => {
    const defaults = hostSettings.defaults()
    return defaults.draft.options.model ? defaults : { ...defaults, mode: 'manual' as const }
  })
  const [settings, setSettings] = useState<SettingsTab>()
  const [attempt, setAttempt] = useState('')
  const [exportIds, setExportIds] = useState<string[]>()
  const [importing, setImporting] = useState(false)
  const [notice, setNotice] = useState('')
  const [binding, setBinding] = useState<{ id: string; setup: ChatSetup }>()
  const { busy: acting, error, act, clear } = useAction()
  const busy = acting || ex.busy
  const run = view.page === 'run' ? ex.runs.find((r) => r.id === view.id) : undefined
  const row = ex.rows.find((r) => r.id === attempt)
  const attemptRun = row && ex.runs.find((r) => r.id === row.runId)
  const pageTitle = {
    local: '本地工作台',
    bank: '题库',
    plan: '测试方案',
    scores: '成绩与比较',
    run: '测试批次',
  }[view.page]
  function go(target?: DeskView) {
    setNotice('')
    clear()
    ex.clearError()
    navigate(target)
  }
  function configure(next: string[], manual = false) {
    setIds(next)
    if (manual) setSetup({ ...setup, mode: 'manual' })
    go({ page: 'plan' })
  }
  function copy(item: TestRun | TestPlan) {
    void act(() => {
      setSetup(ex.setupFor(item))
      setIds(item.questions.map((q) => (typeof q === 'string' ? q : q.id)))
      setTitle(item.title)
      go({ page: 'plan' })
    })
  }
  function runSetup(item: TestRun) {
    return binding?.id === item.id ? binding.setup : ex.setupFor(item)
  }
  function bind(item: TestRun) {
    setBinding({ id: item.id, setup: runSetup(item) })
    setSettings('model')
  }
  function repeat(item: TestRun, retryIds?: string[]) {
    setAttempt('')
    void act(async () => {
      const resumeSetup = runSetup(item)
      if (
        resumeSetup.mode === 'live' &&
        !local &&
        !resumeSetup.draft.key &&
        !/^http[s]?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(resumeSetup.draft.base)
      ) {
        go({ page: 'run', id: item.id })
        bind(item)
        setNotice('请先为本批次选择原模型连接，再继续。')
        return
      }
      const id = retryIds
        ? await ex.retry(item.id, retryIds, resumeSetup)
        : await ex.resume(item.id, resumeSetup)
      go({ page: 'run', id })
    })
  }
  useEffect(() => {
    return hostSettings.onConnectionChange?.(() => {
      setSetup((value) => ({
        ...value,
        draft: { ...value.draft, key: '', profile: '' },
      }))
      setBinding(undefined)
      setSettings(undefined)
      setNotice('连接预设已更改，请重新选择模型。')
    })
  }, [hostSettings])
  useEffect(() => {
    if (ex.pending) setAttempt('')
  }, [ex.pending])

  return (
    <section className="wh-main wh-ex" aria-label="测试工作台">
      {(toggleSidebar || local || view.page !== 'bank') && (
        <div className="wh-chat-head">
          {toggleSidebar && (
            <button
              className="square ghost"
              aria-label="展开或收起对话列表"
              onClick={toggleSidebar}
            >
              <PanelLeft size={17} />
            </button>
          )}
          <h1>{pageTitle}</h1>
          <div className="wh-chat-actions">
            {local && (view.page === 'bank' || view.page === 'plan') && (
              <button
                className="compact"
                disabled={busy}
                onClick={() => go({ page: 'local', section: 'matrix', selected: ids })}
              >
                矩阵测试{ids.length ? ' · ' + ids.length : ''}
              </button>
            )}
            {view.page === 'scores' || view.page === 'bank' ? (
              <button className="compact" disabled={busy} onClick={() => setImporting(true)}>
                <Upload size={15} />
                导入结果
              </button>
            ) : view.page === 'plan' ? (
              <button className="compact" disabled={busy} onClick={() => setSettings('tools')}>
                <Settings2 size={16} />
                测试设置
              </button>
            ) : (
              run && (
                <button
                  className="compact"
                  disabled={busy || !ex.rows.some((row) => row.runId === run.id)}
                  onClick={() =>
                    setExportIds(
                      ex.rows
                        .filter((row) => row.runId === run.id && row.status !== 'running')
                        .map((row) => row.id),
                    )
                  }
                >
                  <Download size={15} />
                  导出结果
                </button>
              )
            )}
            {toggleSidebar && (
              <button className="ghost compact" disabled={busy} onClick={() => go()}>
                <ArrowRight size={15} />
                回到对话
              </button>
            )}
          </div>
        </div>
      )}
      {(error || ex.error || notice) && (
        <div
          className={'wh-ex-banner wh-alert ' + (error || ex.error ? 'bad' : 'info')}
          role={error || ex.error ? 'alert' : 'status'}
        >
          <span>{error || ex.error || notice}</span>
          <button
            className="ghost square"
            aria-label="关闭提示"
            onClick={() => {
              clear()
              ex.clearError()
              setNotice('')
            }}
          >
            <X size={14} />
          </button>
        </div>
      )}
      {view.page === 'bank' && (
        <QuestionBank
          embedded={!toggleSidebar && !local}
          ex={ex}
          config={setup.config}
          ids={ids}
          change={setIds}
          configure={configure}
          plan={copy}
          scores={(picked) => go({ page: 'scores', ids: picked })}
        />
      )}
      {view.page === 'plan' && (
        <Plan
          ex={ex}
          ids={ids}
          setup={setup}
          change={setSetup}
          title={title}
          rename={setTitle}
          settings={setSettings}
          busy={busy}
          back={() => go({ page: 'bank' })}
          remove={(id) => setIds(ids.filter((key) => key !== id))}
          start={() =>
            void act(async () => {
              publicSetup(setup)
              const id = await ex.start(ids, setup, title.trim() || undefined)
              go({ page: 'run', id })
            })
          }
        />
      )}
      {view.page === 'run' &&
        (run ? (
          <BatchPage
            key={run.id}
            ex={ex}
            run={run}
            busy={busy}
            view={setAttempt}
            copy={() => copy(run)}
            bind={() => void act(() => bind(run))}
            repeat={(ids) => repeat(run, ids)}
            compare={() =>
              go({
                page: 'scores',
                ids: run.questions.map((q) => q.id),
                mode: run.profile.mode,
              })
            }
          />
        ) : (
          <div className="wh-ex-empty">
            {ex.catalog ? '找不到该批次。' : '正在读取批次…'}
            <button onClick={() => go({ page: 'bank' })}>返回题库</button>
          </div>
        ))}
      {view.page === 'scores' && (
        <ScorePage
          key={view.ids?.join(',') ?? 'all'}
          ex={ex}
          initial={view.ids}
          initialMode={view.mode}
          view={setAttempt}
          pick={() => go({ page: 'bank' })}
          download={setExportIds}
        />
      )}
      {settings && (
        <ChatSettings
          testing
          value={run && binding ? binding.setup : setup}
          started={false}
          initialTab={settings}
          onClose={() => setSettings(undefined)}
          onApply={(next) => {
            publicSetup(next)
            if (run) setBinding({ id: run.id, setup: next })
            else setSetup(next)
            setSettings(undefined)
            clear()
            setNotice('')
            ex.clearError()
          }}
        />
      )}
      {row && attemptRun && (
        <AttemptDialog
          key={row.id}
          ex={ex}
          row={row}
          run={attemptRun}
          retry={() => repeat(attemptRun, [row.questionId])}
          download={() => setExportIds([row.id])}
          close={() => setAttempt('')}
        />
      )}
      {exportIds && <ResultExport ex={ex} ids={exportIds} close={() => setExportIds(undefined)} />}
      {importing && (
        <ResultImport
          ex={ex}
          close={() => setImporting(false)}
          done={() => {
            setImporting(false)
            go({ page: 'scores' })
            setNotice('已导入测试结果。')
          }}
        />
      )}
    </section>
  )
}
