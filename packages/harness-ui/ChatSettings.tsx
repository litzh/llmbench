import { useAgentHost, type ConnectionProvider } from './agentHost.ts'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import {
  Blocks,
  BookOpen,
  BookText,
  Check,
  ChevronRight,
  CircleCheck,
  CircleX,
  Cpu,
  FileText,
  FlaskConical,
  Gauge,
  Layers,
  LoaderCircle,
  LockKeyhole,
  MessageSquare,
  Play,
  Radio,
  Settings2,
  Sparkles,
  Square,
  Terminal,
  X,
} from 'lucide-react'
import { builtinScenarios, getScenario } from '@llmbench/harness/testing'
import {
  harnessConfigSchema,
  inferPreset,
  presetForTier,
  validateHarnessConfig,
  type HarnessConfig,
  type HarnessRunRecord,
  type HarnessScenario,
  type HarnessTier,
} from '@llmbench/harness'
import { canonical } from '@llmbench/common'
import { optionsSchema } from '@llmbench/model'
import type { ConfigurationSource } from './harnessPresets.ts'
import HarnessConfigPanel, { ScenarioRequirements } from './HarnessConfigPanel.tsx'
import HarnessConnection, { checkHarnessConnection, connectionDraft } from './HarnessConnection.tsx'
import HarnessPresets, { useFingerprint } from './HarnessPresets.tsx'
import './settings.css'

export type ChatSetup = {
  unsupported?: { images?: boolean; tools?: boolean }
  draft: ReturnType<typeof connectionDraft>
  config: HarnessConfig
  systemPrompt: string
  scenarioId: string
  mode: HarnessRunRecord['mode']
}

const tabs = [
  ['model', '模型与连接', Cpu],
  ['prompt', '系统提示词', FileText],
  ['tools', '工具能力', Blocks],
  ['context', '上下文', Layers],
  ['budget', '预算', Gauge],
  ['project', '测试项目', BookText],
  ['selftest', '自测场景', FlaskConical],
  ['presets', '配置库', BookOpen],
] as const

export type SettingsTab = (typeof tabs)[number][0]

type Props = {
  value: ChatSetup
  started: boolean
  initialTab: SettingsTab
  testing?: boolean
  taskAction?: { label: string; open: () => void }
  onApply: (setup: ChatSetup, asDefault: boolean) => void | Promise<void>
  onClose: () => void
  runSelfTest?: (scenario: HarnessScenario, signal: AbortSignal) => Promise<HarnessRunRecord>
  onOpenRun?: (id: string) => void
}

function download(name: string, bytes: Uint8Array, mime: string) {
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mime }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function initialSource(config: HarnessConfig): ConfigurationSource {
  const tier = inferPreset(config)
  if (tier !== 'custom') {
    const preset = presetForTier(tier)
    if (canonical(preset) === canonical(config))
      return { name: tier, source: 'tier', config: preset }
  }
  return { name: '打开设置时的配置', source: 'builtin', config }
}

function checkedConnection(
  { connection }: ConnectionProvider,
  setup: ChatSetup,
  requireKey: boolean,
) {
  const { draft, config, systemPrompt } = setup
  return connection(
    draft.base,
    draft.key,
    draft.options,
    [
      draft.profile,
      systemPrompt,
      ...config.context.pinnedKeys,
      ...Object.keys(config.limits.toolLimits ?? {}),
    ],
    requireKey,
  )
}

function ProjectPicker({
  setup,
  change,
  locked,
  disabled,
  applyTier,
}: {
  setup: ChatSetup
  change: (patch: Partial<ChatSetup>) => void
  locked: boolean
  disabled: boolean
  applyTier: (tier: HarnessTier) => void
}) {
  const selected = getScenario(setup.scenarioId)
  return (
    <>
      <p className="wh-settings-note">
        {locked
          ? '此对话已开始。要切换项目，请新建对话。'
          : '切换项目会保留当前工具配置。测试开始后，项目和运行设置将锁定。'}
      </p>
      <div className="wh-settings-projects" role="group" aria-label="选择测试项目">
        <button
          type="button"
          className="wh-settings-choice"
          disabled={disabled || locked}
          aria-pressed={!selected}
          onClick={() => change({ scenarioId: '', mode: 'live' })}
        >
          <MessageSquare size={17} />
          <span>
            <b>自由对话</b>
            <small>连接真实模型，直接提问或使用工具。</small>
          </span>
          {!selected && <Check size={17} />}
        </button>
        {builtinScenarios.map((scenario) => (
          <button
            key={scenario.id}
            type="button"
            className="wh-settings-choice"
            disabled={disabled || locked}
            aria-pressed={selected?.id === scenario.id}
            onClick={() => change({ scenarioId: scenario.id })}
          >
            <span className="wh-settings-level">{scenario.recommendedTier}</span>
            <span>
              <b>{scenario.title}</b>
              <small>{scenario.tagline}</small>
            </span>
            {selected?.id === scenario.id && <Check size={17} />}
          </button>
        ))}
      </div>
      {selected && (
        <>
          <div className="wh-settings-row">
            <h4>运行模式</h4>
            <button
              type="button"
              className="compact"
              disabled={disabled}
              onClick={() => applyTier(selected.recommendedTier)}
            >
              应用推荐配置 {selected.recommendedTier}
            </button>
          </div>
          <div className="wh-settings-modes" role="group" aria-label="运行模式">
            {(
              [
                ['live', '真实模型', Cpu],
                ['manual', '手动调试', Terminal],
                ['demo', '离线演示', Sparkles],
              ] as const
            ).map(([mode, label, Icon]) => (
              <button
                type="button"
                disabled={disabled}
                key={mode}
                aria-pressed={setup.mode === mode}
                onClick={() => change({ mode })}
              >
                <Icon size={15} />
                {label}
              </button>
            ))}
          </div>
          <div className="wh-settings-info">
            <ScenarioRequirements scenario={selected} />
            <p>
              {setup.mode === 'live'
                ? '将向选定的模型发送题目，请确认连接和请求费用。'
                : setup.mode === 'manual'
                  ? '按轮手动输入工具调用或最终答案，无需连接模型。'
                  : '按内置脚本执行，使用当前配置，无需连接模型。'}
            </p>
          </div>
        </>
      )}
    </>
  )
}

type SelfResult = { run: HarnessRunRecord } | { error: string }

function passed(result: SelfResult) {
  return (
    'run' in result &&
    result.run.state === 'completed' &&
    result.run.cases.length > 0 &&
    result.run.cases.every((c) => c.grade?.passed && c.selfTest?.passed)
  )
}

function SelfTests({
  results,
  active,
  disabled,
  start,
  stop,
  onOpenRun,
}: {
  results: Record<string, SelfResult>
  active: string
  disabled: boolean
  start: (scenarios: HarnessScenario[]) => void
  stop: () => void
  onOpenRun: (id: string) => void
}) {
  const done = Object.values(results)
  return (
    <>
      <p className="wh-settings-note">
        按各场景的推荐配置在本机运行内置脚本。自测单独生成记录，不消耗模型额度，也不修改当前对话。
      </p>
      <div className="wh-settings-row">
        <strong>
          {done.length
            ? '已完成 ' + done.length + ' 项，' + done.filter(passed).length + ' 项通过'
            : builtinScenarios.length + ' 个自测场景'}
        </strong>
        {active ? (
          <button type="button" className="wh-stop-btn" onClick={stop}>
            <Square size={14} />
            停止自测
          </button>
        ) : (
          <button
            type="button"
            className="primary"
            disabled={disabled}
            onClick={() => start(builtinScenarios)}
          >
            <Play size={15} />
            运行全部自测
          </button>
        )}
      </div>
      <div className="wh-settings-tests">
        {builtinScenarios.map((scenario) => {
          const result = results[scenario.id]
          const run = result && 'run' in result ? result.run : undefined
          const running = active === scenario.id
          return (
            <article className="wh-settings-test" key={scenario.id}>
              <div className="wh-settings-row">
                <b>{scenario.title}</b>
                <button
                  type="button"
                  className="compact"
                  disabled={disabled || !!active}
                  aria-label={'运行自测 ' + scenario.title}
                  onClick={() => start([scenario])}
                >
                  {running ? (
                    <LoaderCircle size={14} className="wh-settings-spinner" />
                  ) : (
                    <Play size={14} />
                  )}
                  {running ? '运行中' : result ? '重跑' : '运行'}
                </button>
              </div>
              {!result && (
                <small>
                  {scenario.recommendedTier} · {scenario.tagline}
                </small>
              )}
              {result && (
                <div className="wh-settings-row">
                  {passed(result) ? (
                    <span className="wh-settings-pass">
                      <CircleCheck size={15} />
                      通过
                    </span>
                  ) : (
                    <span className="wh-settings-fail">
                      <CircleX size={15} />
                      {run?.state === 'aborted' ? '已停止' : '未通过'}
                    </span>
                  )}
                  {run && (
                    <button
                      type="button"
                      className="text"
                      disabled={!!active || disabled}
                      onClick={() => onOpenRun(run.id)}
                    >
                      查看记录
                      <ChevronRight size={14} />
                    </button>
                  )}
                </div>
              )}
              {result && 'error' in result && <small>{result.error}</small>}
              {run?.cases.map((c) => (
                <div key={c.caseId}>
                  <small>
                    环境检查 {c.selfTest?.passed ? '通过' : c.selfTest ? '未通过' : '未完成'} ·
                    答案判分 {c.grade ? c.grade.score + '/' + c.grade.maxScore : '未完成'}
                  </small>
                  {(c.gradingError || c.error) && <small>{c.gradingError || c.error}</small>}
                  {c.selfTest?.checks
                    .filter((check) => !check.passed)
                    .map((check, i) => (
                      <small key={i}>
                        {check.name} {check.detail}
                      </small>
                    ))}
                </div>
              ))}
            </article>
          )
        })}
      </div>
    </>
  )
}

export default function ChatSettings({
  value,
  started,
  initialTab,
  onApply,
  onClose,
  runSelfTest,
  onOpenRun,
  testing,
  taskAction,
}: Props) {
  const [tab, setTab] = useState<SettingsTab>(initialTab)
  const { remote: local, connections, settings } = useAgentHost()
  const [setup, setSetup] = useState<ChatSetup>(value)
  const [baseline, setBaseline] = useState(() => initialSource(value.config))
  const [asDefault, setAsDefault] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [savedProfiles, setSavedProfiles] = useState(connections.profiles)
  const [notice, setNotice] = useState('')
  const [checking, setChecking] = useState(false)
  const [probeError, setProbeError] = useState('')
  const [results, setResults] = useState<Record<string, SelfResult>>({})
  const [activeTest, setActiveTest] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const probeController = useRef<AbortController | null>(null)
  const testController = useRef<AbortController | null>(null)
  const { draft, config, scenarioId } = setup
  const scenario = getScenario(scenarioId)
  const sections = testing ? tabs.filter(([key]) => key !== 'project' && key !== 'selftest') : tabs
  const fingerprint = useFingerprint(config)
  const frozen = started && !!value.scenarioId
  const busy = checking || !!activeTest || saving
  const disabled = frozen || busy
  const withTools =
    (!!scenario && config.submission.mode !== 'text') ||
    !!testing ||
    Object.entries(config.capabilities).some(
      ([key, enabled]) => enabled && (scenario || (key !== 'facts' && key !== 'checkpoint')),
    ) ||
    !!scenario?.cases.some((task) => task.requirements?.tools?.length)
  const configErrors = validateHarnessConfig(config, scenario)
  const configError = configErrors.map((message) => {
    if (message.startsWith('limits.')) return '请在「预算」中检查标红的数值。'
    if (message.startsWith('context.keepLastTurns'))
      return '请在「上下文」中填写 1 至 120 的保留轮次。'
    if (message.startsWith('context.maxInputBytes'))
      return '请检查「上下文」中的输入上限。按容量裁剪时上限需大于 0，最大为 16 MiB。'
    if (message.startsWith('context.pinnedKeys'))
      return '请在「上下文」中填写至少一个合法的固定记忆键，多个键用逗号分隔且不能重复。'
    return message
      .replace(/\bworkspace\b/g, '虚拟工作区')
      .replace(/\bjavascript\b/g, 'JavaScript 计算')
  })

  useEffect(() => {
    const modal = dialog.current!
    modal.showModal()
    modal.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')?.focus()
    const unsubscribe = settings.onConnectionChange?.(() => {
      probeController.current?.abort()
      setSavedProfiles(connections.profiles())
      setSetup((s) => ({
        ...s,
        draft: frozen ? { ...s.draft, key: '' } : connectionDraft(),
      }))
      setProbeError('')
      setNotice('其他页面已修改本地预设，请重新选择连接。')
    })
    return () => {
      unsubscribe?.()
      probeController.current?.abort()
      testController.current?.abort()
      modal.close()
    }
  }, [frozen])

  useEffect(() => {
    if (panel.current) panel.current.scrollTop = 0
  }, [tab])

  function change(patch: Partial<ChatSetup>) {
    if (disabled) return
    setSaveError('')
    setNotice('')
    setProbeError('')
    setSetup((s) => ({ ...s, ...patch }))
  }

  function load(next: ConfigurationSource) {
    if (disabled) return
    change({
      config: next.source === 'tier' ? { ...next.config, limits: config.limits } : next.config,
    })
    setBaseline(next)
  }

  function applyTier(tier: HarnessTier) {
    load({ name: tier, source: 'tier', config: presetForTier(tier) })
  }

  async function probe() {
    if (disabled || probeController.current) return
    setNotice('')
    setProbeError('')
    setSaveError('')
    const controller = new AbortController()
    probeController.current = controller
    setChecking(true)
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30000)])
      const message = await checkHarnessConnection(
        checkedConnection(connections, setup, true),
        withTools,
        signal,
      )
      if (!controller.signal.aborted) setNotice(message)
    } catch (e) {
      if (!controller.signal.aborted)
        setProbeError(
          e instanceof DOMException && e.name === 'TimeoutError'
            ? '连接检测超时，请重试。'
            : e instanceof Error
              ? e.message
              : '检测失败，请检查服务地址和接口格式。',
        )
    } finally {
      probeController.current = null
      setChecking(false)
    }
  }

  async function startTests(scenarios: HarnessScenario[]) {
    if (busy || testController.current || !runSelfTest) return
    const controller = new AbortController()
    testController.current = controller
    setResults((previous) =>
      Object.fromEntries(
        Object.entries(previous).filter(([id]) => !scenarios.some((s) => s.id === id)),
      ),
    )
    try {
      for (const s of scenarios) {
        if (controller.signal.aborted) break
        setActiveTest(s.id)
        try {
          const run = await runSelfTest(s, controller.signal)
          setResults((prev) => ({ ...prev, [s.id]: { run } }))
        } catch (e) {
          setResults((prev) => ({
            ...prev,
            [s.id]: {
              error: controller.signal.aborted
                ? '已停止自测。'
                : e instanceof Error
                  ? e.message
                  : '自测失败。',
            },
          }))
        }
      }
    } finally {
      testController.current = null
      setActiveTest('')
    }
  }

  async function apply() {
    if (disabled || configErrors.length) return
    setSaveError('')
    setSaving(true)
    try {
      let next = draft
      if (draft.base.trim() || draft.options.model.trim() || draft.key) {
        try {
          const valid = checkedConnection(connections, setup, false)
          next = { ...draft, base: valid.base, options: valid.options }
        } catch (e) {
          setTab('model')
          throw e
        }
      } else if (!optionsSchema.safeParse({ ...draft.options, model: 'new' }).success) {
        setTab('model')
        throw new Error('请检查思考档位和高级模型参数。')
      }
      await onApply(
        { ...setup, config: harnessConfigSchema.parse(config), draft: next },
        asDefault && !scenarioId && !testing,
      )
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : '无法应用当前设置。')
    } finally {
      setSaving(false)
    }
  }

  function navigate(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = {
      ArrowDown: index + 1,
      ArrowRight: index + 1,
      ArrowUp: index - 1,
      ArrowLeft: index - 1,
      Home: 0,
      End: sections.length - 1,
    }[e.key]
    if (next === undefined) return
    e.preventDefault()
    const name = sections[(next + sections.length) % sections.length][0]
    setTab(name)
    dialog.current?.querySelector<HTMLButtonElement>('#wh-settings-tab-' + name)?.focus()
  }

  return (
    <dialog
      ref={dialog}
      className="wh-settings-dialog"
      aria-labelledby="wh-settings-heading"
      onCancel={(e) => {
        e.preventDefault()
        if (!saving) onClose()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose()
      }}
    >
      <div className="wh-settings-frame">
        <header className="wh-settings-head">
          <Settings2 size={20} />
          <h2 id="wh-settings-heading">{testing ? '测试设置' : '对话设置'}</h2>
          {frozen && (
            <span className="wh-settings-lock">
              <LockKeyhole size={14} />
              测试已锁定
            </span>
          )}
          <button
            type="button"
            className="square ghost"
            aria-label="关闭设置"
            onClick={onClose}
            disabled={saving}
          >
            <X size={19} />
          </button>
        </header>
        <div className="wh-settings-body">
          <div
            className="wh-settings-nav"
            role="tablist"
            aria-label="设置分类"
            aria-orientation="vertical"
          >
            {sections.map(([key, label, Icon], i) => (
              <button
                key={key}
                id={'wh-settings-tab-' + key}
                type="button"
                role="tab"
                tabIndex={tab === key ? 0 : -1}
                aria-selected={tab === key}
                aria-controls="wh-settings-panel"
                onClick={() => setTab(key)}
                onKeyDown={(e) => navigate(e, i)}
              >
                <Icon size={17} />
                {label}
              </button>
            ))}
          </div>
          <div
            className="wh-settings-content"
            id="wh-settings-panel"
            role="tabpanel"
            ref={panel}
            aria-labelledby={'wh-settings-tab-' + tab}
          >
            <h3>{tabs.find(([key]) => key === tab)![1]}</h3>
            {tab === 'model' && local && (
              <>
                <p className="wh-settings-note">
                  请求由本地服务发送，密钥保留在服务端。请在侧栏的「模型连接」中管理服务商、模型参数和连接检测。
                </p>
                <label>
                  本地模型
                  <select
                    value={draft.profile}
                    disabled={disabled}
                    onChange={(e) => {
                      const model = local.models.find((m) => m.id === e.target.value)
                      if (model)
                        change({
                          draft: {
                            options: model.options,
                            profile: model.id,
                            key: '',
                            base: model.base,
                          },
                          unsupported: model.unsupported,
                        })
                    }}
                  >
                    <option value="" disabled>
                      选择已配置的模型
                    </option>
                    {local.models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                        {m.ready ? '' : ' · 不可用'}
                      </option>
                    ))}
                  </select>
                </label>
                {draft.profile && (
                  <div className="wh-alert info">
                    {draft.options.api} · {draft.options.model} ·{' '}
                    {draft.options.stream ? '流式' : '非流式'} · {draft.options.timeout} 秒
                  </div>
                )}
                {!local.models.length && (
                  <p className="wh-alert info">还没有模型连接。离线演示和手动调试可以直接使用。</p>
                )}
              </>
            )}
            {tab === 'model' && !local && (
              <>
                <p className="wh-settings-note">
                  浏览器直连模型服务，发送消息可能产生费用。手填密钥只在当前页面有效，修改服务地址会清空密钥。
                </p>
                <HarnessConnection
                  draft={draft}
                  savedProfiles={savedProfiles}
                  disabled={disabled}
                  onChange={(draft) => change({ draft })}
                />
                {testing && (
                  <details>
                    <summary>已知的模型限制</summary>
                    <p className="wh-settings-note">
                      按已知限制预检选题。不会自动请求模型探测图片或工具能力。
                    </p>
                    {(['images', 'tools'] as const).map((key) => (
                      <label className="wh-inline-check" key={key}>
                        <input
                          type="checkbox"
                          disabled={disabled}
                          checked={!!setup.unsupported?.[key]}
                          onChange={(e) =>
                            change({
                              unsupported: {
                                ...setup.unsupported,
                                [key]: e.target.checked,
                              },
                            })
                          }
                        />
                        {key === 'images' ? '不支持图片输入' : '不支持工具调用'}
                      </label>
                    ))}
                  </details>
                )}
                <div className="wh-settings-probe">
                  <button
                    type="button"
                    disabled={frozen || saving || !!activeTest}
                    onClick={checking ? () => probeController.current?.abort() : probe}
                  >
                    {checking ? (
                      <LoaderCircle size={15} className="wh-settings-spinner" />
                    ) : (
                      <Radio size={15} />
                    )}
                    {checking ? '取消检测' : '检测连接'}
                  </button>
                  <small>检测会单独发送 {withTools ? '1～2' : '1'} 次请求，可能产生费用。</small>
                </div>
                {notice && (
                  <div role="status" className="wh-alert info">
                    {notice}
                  </div>
                )}
                {probeError && (
                  <div role="alert" className="wh-alert bad">
                    {probeError}
                  </div>
                )}
              </>
            )}
            {tab === 'prompt' && (
              <>
                <p className="wh-settings-note">
                  写下希望模型在本次对话中遵循的要求。留空时使用内置规则。
                </p>
                <label className="wh-settings-prompt">
                  <span>自定义系统提示词</span>
                  <textarea
                    value={setup.systemPrompt}
                    disabled={disabled}
                    onChange={(e) => change({ systemPrompt: e.target.value })}
                    rows={12}
                    placeholder="例如，请用中文回答，先给结论，再说明假设和验证方法。"
                  />
                </label>
                <div className="wh-settings-row">
                  <small>{new TextEncoder().encode(setup.systemPrompt).byteLength} 字节</small>
                  <button
                    type="button"
                    className="text"
                    disabled={disabled || !setup.systemPrompt}
                    onClick={() => change({ systemPrompt: '' })}
                  >
                    清空提示词
                  </button>
                </div>
              </>
            )}
            {(tab === 'tools' || tab === 'context' || tab === 'budget') && (
              <HarnessConfigPanel
                config={config}
                section={tab}
                recommended={scenario?.recommendedTier}
                free={!testing && !scenarioId}
                disabled={disabled}
                onChange={(config) => change({ config })}
                onPreset={applyTier}
              />
            )}
            {tab === 'project' && taskAction && (
              <button type="button" disabled={busy} onClick={taskAction.open}>
                <BookOpen size={16} /> {taskAction.label}
              </button>
            )}
            {tab === 'project' && (
              <ProjectPicker
                setup={setup}
                change={change}
                locked={started}
                disabled={disabled}
                applyTier={applyTier}
              />
            )}
            {tab === 'selftest' && onOpenRun && runSelfTest && (
              <SelfTests
                results={results}
                active={activeTest}
                disabled={saving || checking}
                start={startTests}
                stop={() => testController.current?.abort()}
                onOpenRun={onOpenRun}
              />
            )}
            <div hidden={tab !== 'presets'} className="wh-settings-library">
              <p className="wh-settings-note">
                配置库只保存工具、上下文、交卷和预算。保存或删除本机配置会立即生效，载入的设置在应用后才用于对话。
              </p>
              <div className="wh-settings-row">
                <h4>当前配置</h4>
                <code aria-label="Harness 指纹">指纹 {fingerprint || '计算中…'}</code>
              </div>
              <HarnessPresets
                baseline={baseline}
                config={config}
                onLoad={load}
                apiKey={draft.key}
                download={download}
                disabled={disabled}
              />
            </div>
          </div>
        </div>
        {!frozen && (saveError || configErrors.length > 0) && (
          <div className="wh-settings-error" role="alert">
            {saveError || [...new Set(configError)].join(' ')}
          </div>
        )}
        <footer className="wh-settings-footer">
          {!testing && !frozen && !scenarioId && (
            <label>
              <input
                type="checkbox"
                disabled={busy}
                checked={asDefault}
                onChange={(e) => setAsDefault(e.target.checked)}
              />
              设为新对话默认配置
            </label>
          )}
          <button type="button" onClick={onClose} disabled={saving}>
            {frozen ? '关闭' : '取消'}
          </button>
          {!frozen && (
            <button
              type="button"
              className="primary"
              disabled={busy || !!configErrors.length}
              onClick={apply}
            >
              {saving ? '正在应用…' : '应用设置'}
            </button>
          )}
        </footer>
      </div>
    </dialog>
  )
}
