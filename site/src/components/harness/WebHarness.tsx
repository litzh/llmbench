import { useWorkbench, fromLocalSetup } from '../../lib/workbenchHost'
import { Suspense, useState, useRef, useEffect } from 'react'
import {
  Columns2,
  Ellipsis,
  PanelLeft,
  PanelRight,
  Plus,
  Play,
  Settings2,
  Square,
  FlaskConical,
  Terminal,
  ChevronDown,
  Download,
  ArrowRight,
  ShieldCheck,
} from 'lucide-react'
import { getScenario } from '@llmbench/harness/testing'
import {
  createHarnessRun,
  runHarnessScenario,
  validateHarnessConfig,
  presetForTier,
  inferPreset,
  createAgentSession,
  sendAgentMessage,
  canMergeHarnessRuns,
  mergeCompatibleHarnessRuns,
  type HarnessScenario,
  type HarnessRunRecord,
  type TaskContent,
} from '@llmbench/harness'
import { Dialog } from '../ui'
import { connection, defaults, profileStorage } from '../../lib/connections'
import type { Library } from '../../lib/local'
import { useHarnessStore, type HarnessStore } from '../../lib/harnessStore'
import { useExperiments, type Experiments } from '../../lib/experiments'
import ExperimentDesk, { type DeskView } from './ExperimentDesk'
import {
  blankSetup,
  defaultsForChat,
  isChat,
  publicSetup,
  restoreSetup,
  saveDefaults,
  setupFromRecord,
} from '../../lib/chatSetup'
import { createBrowserSandbox } from '@llmbench/harness/browser'
import ManualDriver, { TaskPreview, useManualDriver } from './ManualDriver'
import ChatSettings, { type SettingsTab, type ChatSetup } from './ChatSettings'
import { ScenarioRequirements } from './HarnessConfigPanel'
import SessionSidebar, { RecordMenu, usePopup, type RowAction } from './SessionSidebar'
import { ChatThread, Composer } from './ChatThread'
import TraceViewer, { type FocusTurn } from './TraceViewer'
import RunComparison, { runModes } from './RunComparison'
import BackupPanel, { downloadRun } from './BackupPanel'
import './harness.css'
import './chat.css'

const activeKey = 'llmbench-harness-current-v3'
const batchKey = 'llmbench-experiment-current-v1'
const saveError = '运行记录写入失败，已停止运行。请检查浏览器存储空间。'
const problem = (e: unknown) => (e instanceof Error ? e.message : '操作失败，请重试。')
function remember(id?: string) {
  try {
    if (id) sessionStorage.setItem(activeKey, id)
    else sessionStorage.removeItem(activeKey)
  } catch {
    /* Optional navigation state. */
  }
}

async function startProject(
  scenario: HarnessScenario,
  setup: ChatSetup,
  signal: AbortSignal,
  persist: (r: HarnessRunRecord) => Promise<void>,
  manual?: ReturnType<typeof useManualDriver>['manual'],
  onDelta?: (chunk: string) => void,
) {
  const { draft, config, mode, systemPrompt } = setup
  const conn =
    mode === 'live'
      ? connection(draft.base, draft.key, draft.options, [draft.profile, systemPrompt])
      : null
  const initial = await createHarnessRun({
    scenario,
    systemPrompt,
    config,
    mode,
    model: conn?.options.model ?? mode,
    api: conn?.options.api ?? 'openai-chat',
    options: conn?.options,
    baseUrl: conn?.base,
    name: scenario.title + ' · ' + (conn?.options.model ?? runModes[mode]),
  })
  await persist(initial)
  return runHarnessScenario(initial, scenario, {
    mode,
    options: conn?.options ?? defaults,
    baseUrl: conn?.base,
    apiKey: conn?.key,
    systemPrompt,
    signal,
    sandbox: createBrowserSandbox(),
    onRunUpdate: persist,
    manual,
    onDelta,
  })
}

export default function WebHarness({ lib }: { lib: Library }) {
  const store = useHarnessStore()
  const experiments = useExperiments()
  return (
    <HarnessShell browser={{ lib, store, experiments }} store={store} experiments={experiments} />
  )
}

export type SessionStore = Pick<
  HarnessStore,
  'summaries' | 'loadRun' | 'loadSetup' | 'saveSetup' | 'saveRun' | 'deleteRun' | 'error'
>
export function HarnessShell({
  browser,
  store,
  experiments,
}: {
  browser?: { lib: Library; store: HarnessStore; experiments: ReturnType<typeof useExperiments> }
  store: SessionStore
  experiments: Experiments
}) {
  const local = useWorkbench()
  const defaultsForHost = () => local?.defaults() ?? defaultsForChat()
  const [desk, setDesk] = useState<DeskView>()
  const [setup, setSetup] = useState(blankSetup)
  const [run, setRun] = useState<HarnessRunRecord>()
  const [working, setRunning] = useState(false)
  const [stream, setStream] = useState('')
  const [error, setError] = useState('')
  const [writeFailed, setWriteFailed] = useState(false)
  const [settings, setSettings] = useState<SettingsTab>()
  const [backup, setBackup] = useState(false)
  const [compare, setCompare] = useState<[HarnessRunRecord, HarnessRunRecord]>()
  const [edit, setEdit] = useState<{ record: HarnessRunRecord; name: string; error?: string }>()
  const [sidebar, setSidebar] = useState(true)
  const [mobile, setMobile] = useState(false)
  const [inspect, setInspect] = useState(false)
  const [focus, setFocus] = useState<FocusTurn>()
  const [draftId, setDraftId] = useState(0)
  const [loading, setLoading] = useState(false)
  const { popup, setPopup, toggle } = usePopup()
  const { manual, pending: browserPending } = useManualDriver()
  const activity = run && local?.activity(run.id)
  const pending = activity?.pending ?? browserPending
  const running = working || !!activity
  const latest = run && local && store.summaries.find((s) => s.id === run.id)?.updated
  useEffect(() => {
    if (!local || !run || !latest || run.updated === latest) return
    let stale = false
    void store
      .loadRun(run.id)
      .then((next) => {
        if (!stale && next) setRun(next)
      })
      .catch((e) => setError(problem(e)))
    return () => {
      stale = true
    }
  }, [latest, run?.id, run?.updated, !!activity])
  const operation = useRef<AbortController | null>(null)
  const liveOperation = useRef(false)
  const scroll = useRef<HTMLDivElement>(null)
  const temporaryKeys = useRef(new Map<string, { base: string; key: string }>())
  const busy = working || loading || experiments.busy
  const { draft, config, mode, systemPrompt } = setup
  const scenario = getScenario(setup.scenarioId)
  const project = !!setup.scenarioId
  const violations = validateHarnessConfig(config, scenario)
  const tier = inferPreset(config)
  const newChat = !run && !project

  useEffect(() => {
    let id: string | null = null
    try {
      id = sessionStorage.getItem(activeKey)
      const batch = sessionStorage.getItem(batchKey)
      if (batch) setDesk({ page: 'run', id: batch })
    } catch {}
    setSetup(defaultsForHost())
    if (id) void load(id, true)
    if (local) return
    function invalidate(e: StorageEvent) {
      if (e.key !== profileStorage && e.key !== null) return
      temporaryKeys.current.clear()
      if (liveOperation.current) operation.current?.abort()
      setSetup((s) => ({ ...s, draft: { ...s.draft, key: '', profile: '' } }))
      setError('其他页面修改了连接预设，请重新选择模型。')
    }
    window.addEventListener('storage', invalidate)
    return () => {
      window.removeEventListener('storage', invalidate)
      operation.current?.abort()
    }
  }, [])
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return
      if (mobile) setMobile(false)
      else if (inspect) setInspect(false)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [inspect, mobile])

  function navigate(view?: DeskView) {
    if (
      desk?.page === 'local' &&
      desk.section === 'workshop' &&
      !(view?.page === 'local' && view.section === 'workshop') &&
      local &&
      !local.canLeave()
    )
      return false
    setPopup('')
    setMobile(false)
    setInspect(false)
    setSettings(undefined)
    setDesk(view)
    try {
      if (view?.page === 'run') sessionStorage.setItem(batchKey, view.id)
      else sessionStorage.removeItem(batchKey)
    } catch {}
  }
  function switchTo(next: ChatSetup, record?: HarnessRunRecord, restore = false) {
    if (!restore && navigate() === false) return
    setSetup(next)
    setRun(record)
    remember(record?.id)
    setPopup('')
    setError('')
    setSettings(undefined)
    setMobile(false)
    setFocus(undefined)
    setInspect(false)
    setWriteFailed(false)
    setDraftId((n) => n + 1)
  }
  function create(id = '') {
    switchTo({ ...defaultsForHost(), scenarioId: id })
  }
  function cacheKey(id: string, setup: ChatSetup) {
    const { key, base } = setup.draft
    if (key) temporaryKeys.current.set(id, { key, base })
    else temporaryKeys.current.delete(id)
  }
  async function getSetup(record: HarnessRunRecord) {
    const saved = await store.loadSetup(record.id)
    if (!saved) return setupFromRecord(record)
    if (local) return fromLocalSetup(saved)
    const setup = restoreSetup(saved)
    const cached = temporaryKeys.current.get(record.id)
    if (cached?.base === setup.draft.base) setup.draft.key = cached.key
    return setup
  }
  async function load(id: string, restore = false) {
    if (operation.current || loading) return
    setLoading(true)
    try {
      const record = await store.loadRun(id)
      if (!record) {
        remember()
        throw new Error('找不到这条记录。')
      }
      switchTo(await getSetup(record), record, restore)
    } catch (e) {
      setError(problem(e))
    } finally {
      setLoading(false)
    }
  }
  function openSettings(tab: SettingsTab) {
    setMobile(false)
    setPopup('')
    setSettings(tab)
  }
  async function apply(next: ChatSetup, asDefault: boolean) {
    const saved = publicSetup(next)
    if (run) {
      if (!isChat(run) || next.scenarioId) throw new Error('已启动的测试不能更换项目。')
      await store.saveSetup(run.id, saved)
      cacheKey(run.id, next)
    }
    if (asDefault) {
      if (local) await local.saveDefaults(publicSetup({ ...next, mode: 'live', scenarioId: '' }))
      else saveDefaults(next)
    }
    setSetup(next)
    setError('')
    setSettings(undefined)
  }

  function start(content?: TaskContent[]) {
    if (operation.current || loading || running) return false
    try {
      const saved = publicSetup(setup)
      if (violations.length) throw new Error(violations.join('。'))
      if (local) {
        setRunning(true)
        setError('')
        return local
          .chat(saved, content, run)
          .then((record) => {
            setRun(record)
            remember(record.id)
            setFocus(undefined)
            return true
          })
          .catch((e) => {
            setError(problem(e))
            return false
          })
          .finally(() => setRunning(false))
      }
      const text =
        content
          ?.map((p) => (p.type === 'text' ? p.text : ''))
          .join(' ')
          .trim() ?? ''
      if (
        draft.key &&
        content?.some((p) => p.type !== 'image' && JSON.stringify(p).includes(draft.key))
      )
        throw new Error('消息中包含当前 API Key，请移除后再发送。')
      const conn =
        mode === 'live'
          ? connection(draft.base, draft.key, draft.options, [draft.profile, systemPrompt])
          : null
      if (!scenario && (!content || !conn)) throw new Error('请选择有效的项目或模型。')
      const controller = new AbortController()
      operation.current = controller
      liveOperation.current = mode === 'live'
      setRunning(true)
      setWriteFailed(false)
      setError('')
      setStream('')
      setFocus(undefined)
      async function persist(record: HarnessRunRecord) {
        setRun(record)
        setStream('')
        if (!(await store.saveRun(record, saved))) {
          setWriteFailed(true)
          controller.abort()
          throw new Error(saveError)
        }
        remember(record.id)
        cacheKey(record.id, setup)
      }
      function onDelta(chunk: string) {
        if (!controller.signal.aborted) setStream((s) => s + chunk)
      }
      async function execute() {
        if (scenario) {
          await startProject(
            scenario,
            setup,
            controller.signal,
            persist,
            mode === 'manual' ? manual : undefined,
            onDelta,
          )
        } else if (conn && content) {
          const { base: baseUrl, key: apiKey, options } = conn
          const session =
            run && isChat(run)
              ? run
              : await createAgentSession({
                  name: Array.from(text.replace(/\s+/g, ' ')).slice(0, 36).join('') || '附件对话',
                  config,
                  systemPrompt,
                  options,
                  baseUrl,
                })
          await sendAgentMessage(
            session,
            { content, config, systemPrompt },
            {
              mode: 'live',
              baseUrl,
              apiKey,
              options,
              signal: controller.signal,
              sandbox: createBrowserSandbox(),
              onRunUpdate: persist,
              onDelta,
            },
          )
        }
      }
      void execute()
        .catch((e) => setError(problem(e)))
        .finally(() => {
          operation.current = null
          liveOperation.current = false
          setRunning(false)
          setStream('')
        })
      return true
    } catch (e) {
      setError(problem(e))
      if (mode === 'live' && !draft.options.model) openSettings('model')
      return false
    }
  }
  async function selfTest(s: HarnessScenario, signal: AbortSignal) {
    const self: ChatSetup = {
      ...blankSetup(),
      mode: 'demo',
      config: presetForTier(s.recommendedTier),
      scenarioId: s.id,
      systemPrompt: '',
    }
    if (local) return local.selfTest(publicSetup(self), signal)
    return startProject(s, self, signal, async (record) => {
      if (!(await store.saveRun(record, publicSetup(self)))) throw new Error(saveError)
    })
  }
  async function action(id: string, key: RowAction) {
    if (busy) return
    setMobile(false)
    setPopup('')
    try {
      const item = id === run?.id ? run : await store.loadRun(id)
      if (!item) throw new Error('无法读取记录。')
      if (key === 'export') return downloadRun(item)
      if (key === 'edit') return setEdit({ record: item, name: item.name })
      if (key === 'duplicate') return switchTo(id === run?.id ? setup : await getSetup(item))
      if (key === 'delete' && window.confirm('删除「' + item.name + '」及全部消息和轨迹？')) {
        if (!(await store.deleteRun(id))) throw new Error('删除失败，原记录仍保留。')
        temporaryKeys.current.delete(id)
        if (id === run?.id) create()
      }
    } catch (e) {
      setError(problem(e))
    }
  }
  async function rename() {
    if (!edit?.name.trim()) return
    const item = { ...edit.record, name: edit.name.trim(), updated: Date.now() }
    const previous = await getSetup(item)
    if (previous.draft.key && item.name.includes(previous.draft.key))
      throw new Error('对话标题不能包含密钥。')
    if (!(await store.saveRun(item, publicSetup(previous)))) throw new Error(saveError)
    if (item.id === run?.id) setRun(item)
    setEdit(undefined)
  }
  async function bulk(ids: string[], merge = false) {
    setMobile(false)
    setError('')
    setLoading(true)
    try {
      const items = await Promise.all(ids.map((id) => store.loadRun(id)))
      const runs = items.filter((r): r is HarnessRunRecord => !!r)
      if (runs.length !== ids.length) throw new Error('无法读取选中的记录。')
      if (!merge) {
        setCompare([runs[0], runs[1]])
        return
      }
      const check = canMergeHarnessRuns(runs)
      if (!check.ok) throw new Error(check.reason)
      const next = await getSetup(runs.at(-1)!)
      const combined = local
        ? await local.merge(ids, publicSetup(next))
        : mergeCompatibleHarnessRuns(runs)
      if (!local && !(await store.saveRun(combined, publicSetup(next)))) throw new Error(saveError)
      switchTo(next, combined)
    } catch (e) {
      setError(problem(e))
    } finally {
      setLoading(false)
    }
  }

  const showTurn = (item: FocusTurn) => {
    setInspect(true)
    setFocus(item)
  }
  const stop = () => (local && run ? local.stop(run.id) : operation.current?.abort())
  const toggleSidebar = () =>
    matchMedia('(max-width: 820px)').matches ? setMobile(true) : setSidebar(!sidebar)
  const needsConnection = !draft.options.model || !draft.base
  const title = run?.name || scenario?.title || '新对话'
  return (
    <div
      className={
        'wh-page wh-chat' +
        (sidebar ? '' : ' is-collapsed') +
        (mobile ? ' show-sidebar' : '') +
        (inspect ? ' show-inspector' : '')
      }
    >
      {(mobile || inspect) && (
        <button
          className="wh-shade"
          aria-label="关闭侧栏"
          onClick={() => {
            setMobile(false)
            setInspect(false)
          }}
        />
      )}
      <SessionSidebar
        items={store.summaries}
        busy={busy}
        current={desk ? undefined : run?.id}
        desk={desk}
        navigate={navigate}
        experiments={experiments}
        close={() => setMobile(false)}
        create={create}
        load={load}
        action={action}
        manage={() => {
          setMobile(false)
          if (local) navigate({ page: 'local', section: 'system' })
          else setBackup(true)
        }}
        compare={(ids) => bulk(ids)}
        merge={(ids) => bulk(ids, true)}
        settings={() => openSettings('model')}
        presets={() => openSettings('presets')}
      />
      {desk?.page === 'local' && local && (
        <section className="wh-main lc-module">
          <div className="wh-chat-head">
            <button
              className="square ghost"
              aria-label="展开或收起对话列表"
              onClick={toggleSidebar}
            >
              <PanelLeft size={17} />
            </button>
            <h1>
              {
                {
                  system: '系统与数据',
                  matrix: '测试任务',
                  connections: '模型连接',
                  workshop: '题目工坊',
                  admission: '成绩收录',
                }[desk.section]
              }
            </h1>
            <button className="ghost compact" onClick={() => navigate()}>
              回到对话 <ArrowRight size={15} />
            </button>
          </div>
          <Suspense key={desk.section} fallback={<p className="wh-muted">正在加载…</p>}>
            {local.render(desk, (id) => navigate({ page: 'run', id }))}
          </Suspense>
        </section>
      )}
      {desk && desk.page !== 'local' && (
        <ExperimentDesk
          ex={experiments}
          view={desk}
          navigate={navigate}
          toggleSidebar={toggleSidebar}
        />
      )}
      <section className="wh-main" aria-label="Agent 对话" hidden={!!desk}>
        <div className="wh-chat-head">
          <button className="square ghost" aria-label="展开或收起对话列表" onClick={toggleSidebar}>
            <PanelLeft size={17} />
          </button>
          <button
            className="square ghost wh-short-new"
            aria-label="新建自由对话"
            disabled={busy}
            onClick={() => create()}
          >
            <Plus size={18} />
          </button>
          <h1 title={title}>{title}</h1>
          <div className="wh-chat-actions">
            <button
              className="ghost wh-current-setup"
              disabled={busy}
              onClick={() => openSettings('tools')}
            >
              <span>{project ? runModes[mode] : draft.options.model || '自由对话'}</span> ·{' '}
              {tier === 'custom' ? '自定义' : tier}
              <ChevronDown size={13} />
            </button>
            <button
              className="square ghost"
              disabled={busy}
              aria-label="打开对话设置"
              title="对话设置"
              onClick={() => openSettings('model')}
            >
              <Settings2 size={18} />
            </button>
            {run && (
              <button
                className="square ghost"
                aria-label="Agent 检查器"
                aria-pressed={inspect}
                title="Agent 检查器"
                onClick={() => {
                  setInspect(!inspect)
                  setFocus(undefined)
                }}
              >
                <PanelRight size={18} />
              </button>
            )}
            {run && (
              <div className="wh-popover">
                <button
                  className="square ghost"
                  aria-label="更多对话操作"
                  disabled={busy}
                  onClick={() => toggle('more')}
                >
                  <Ellipsis size={18} />
                </button>
                {popup === 'more' && <RecordMenu action={(key) => action(run.id, key)} />}
              </div>
            )}
          </div>
        </div>

        {(error || store.error || writeFailed) && (
          <div role="alert" className="wh-alert bad wh-run-alert">
            <span>
              {writeFailed ? saveError : error || '本地记录库不可用，请检查站点存储权限。'}
            </span>
            {writeFailed && run && (
              <button onClick={() => downloadRun(run)}>
                <Download size={15} />
                下载未保存的记录
              </button>
            )}
            {!writeFailed && !busy && (
              <button className="text" onClick={() => openSettings('model')}>
                检查设置
              </button>
            )}
          </div>
        )}
        {newChat && (
          <div className="wh-welcome">
            <div className="wh-halo">
              <div>
                <Terminal size={28} strokeWidth={2.3} />
              </div>
            </div>
            <h2>今天想试试什么？</h2>
            <p>和 Agent 对话，或从预设项目开始测试。</p>
          </div>
        )}
        {scenario && !run && (
          <div className="wh-project-scroll">
            <div className="wh-project-preview">
              <span className="wh-project-icon">
                <FlaskConical size={25} />
              </span>
              <h2>{scenario.title}</h2>
              <p>{scenario.description}</p>
              <TaskPreview scenario={scenario} capabilities={config.capabilities} />
              <ScenarioRequirements scenario={scenario} />
              <div className="wh-mode-switch" role="group" aria-label="运行方式">
                {(['live', 'manual', 'demo'] as const).map((key) => (
                  <button
                    disabled={busy}
                    className={mode === key ? 'active' : ''}
                    key={key}
                    onClick={() => {
                      setSetup({ ...setup, mode: key })
                      setError('')
                    }}
                  >
                    {runModes[key]}
                  </button>
                ))}
              </div>
              {violations.length > 0 ? (
                <div className="wh-alert bad">
                  <p>{violations.join('。')}</p>
                  <button
                    onClick={() =>
                      setSetup({ ...setup, config: presetForTier(scenario.recommendedTier) })
                    }
                  >
                    应用推荐配置 {scenario.recommendedTier}
                  </button>
                </div>
              ) : (
                <p className="wh-muted">
                  {mode === 'live'
                    ? '本次测试最多请求 ' +
                      scenario.cases.length * config.limits.maxTurns +
                      ' 次，模型服务可能收费。'
                    : mode === 'demo'
                      ? '内置脚本将调用工具并检查结果，全程离线。'
                      : '手动输入工具调用或答案，等待输入时暂停计时。'}
                </p>
              )}
              <div className="wh-launch-row">
                <button
                  className="primary"
                  disabled={busy || !!violations.length}
                  onClick={() =>
                    mode === 'live' && needsConnection ? openSettings('model') : start()
                  }
                >
                  <Play size={16} />
                  {mode === 'live' && needsConnection
                    ? '配置模型连接'
                    : { live: '启动模型测试', demo: '运行离线演示', manual: '开始手动调试' }[mode]}
                </button>
                <button disabled={busy} onClick={() => openSettings('project')}>
                  切换项目
                </button>
              </div>
            </div>
          </div>
        )}
        {run && (
          <ChatThread
            run={run}
            running={running}
            waiting={!!pending}
            stream={activity?.text ?? stream}
            scrollRef={scroll}
            selected={inspect ? focus : undefined}
            inspect={showTurn}
          />
        )}
        {pending && (
          <div className="wh-manual-area">
            <ManualDriver key={pending.view.caseId + ':' + pending.view.turn} {...pending} />
          </div>
        )}
        {!project && (
          <Composer
            key={draftId}
            setup={setup}
            empty={newChat}
            running={running}
            send={async (content) => start(content)}
            stop={stop}
            settings={openSettings}
            project={() => navigate({ page: 'bank' })}
          />
        )}
        {project && run && (
          <div className="wh-project-bottom">
            {running ? (
              <button onClick={stop} className="wh-stop-btn">
                <Square size={15} />
                中止运行
              </button>
            ) : (
              <>
                <span className="wh-project-score">
                  <ShieldCheck size={17} />
                  {run.passedCases}/{run.cases.length} 题通过 · {run.score}/{run.maxScore} 分
                </span>
                <button className="ghost" onClick={() => setInspect(true)}>
                  <Columns2 size={16} />
                  查看轨迹
                </button>
                <button className="primary" onClick={() => switchTo(setup)}>
                  再次测试
                  <ArrowRight size={14} />
                </button>
              </>
            )}
          </div>
        )}
      </section>
      {run && inspect && (
        <TraceViewer run={run} focus={focus} select={setFocus} close={() => setInspect(false)} />
      )}
      {settings && (
        <ChatSettings
          value={setup}
          started={!!run}
          initialTab={settings}
          onApply={apply}
          onClose={() => setSettings(undefined)}
          runSelfTest={selfTest}
          onOpenRun={load}
          onChooseQuestions={() => navigate({ page: 'bank' })}
        />
      )}
      {backup && browser && (
        <Dialog title="数据管理" kind="wide" close={() => setBackup(false)}>
          <BackupPanel
            {...browser}
            onImport={() => {
              temporaryKeys.current.clear()
              if (run) void load(run.id)
            }}
          />
        </Dialog>
      )}
      {compare && (
        <Dialog title="记录对照" kind="large" close={() => setCompare(undefined)}>
          <RunComparison runs={compare} onClose={() => setCompare(undefined)} />
        </Dialog>
      )}
      {edit && (
        <Dialog title="重命名对话" close={() => setEdit(undefined)}>
          {edit.error && (
            <p role="alert" className="wh-failure">
              {edit.error}
            </p>
          )}
          <form
            className="wh-rename"
            onSubmit={(e) => {
              e.preventDefault()
              void rename().catch((e) => setEdit({ ...edit, error: problem(e) }))
            }}
          >
            <input
              aria-label="对话名称"
              autoFocus
              maxLength={100}
              value={edit.name}
              onChange={(e) => setEdit({ ...edit, name: e.target.value })}
            />
            <button className="primary" disabled={!edit.name.trim()}>
              保存
            </button>
          </form>
        </Dialog>
      )}
    </div>
  )
}
