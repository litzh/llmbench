import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Play,
  Square,
  Download,
  Upload,
  Trash2,
  GitMerge,
  Columns2,
  ShieldCheck,
  AlertTriangle,
  Cpu,
  Database,
  FolderTree,
  SlidersHorizontal,
  Sparkles,
  HardDrive,
  RefreshCw,
} from 'lucide-react'
import {
  builtinScenarios,
  createHarnessRun,
  defaultBudgets,
  harnessTiers,
  inferTier,
  manifestForTier,
  runHarnessScenario,
  tierInfo,
  exportBackupZip,
  parseBackupBytes,
  planLibraryMerge,
  applyLibraryMerge,
  canMergeHarnessRuns,
  mergeCompatibleHarnessRuns,
  wrapHarnessRecord,
  wrapLocalRecord,
  type CapabilityManifest,
  type ConflictStrategy,
  type HarnessBudgets,
  type HarnessRunRecord,
  type HarnessTier,
  type MergePlan,
} from '../../../../packages/engine/harness/index.ts'
import type { ApiProtocol, Options } from '../../../../packages/engine/types.ts'
import { connection, defaults, profiles, type Profile } from '../../lib/connections'
import type { Library, Local } from '../../lib/local'
import { useHarnessStore } from '../../lib/harnessStore'
import { Intro } from '../ui'
import { createBrowserSandbox } from './browserSandbox'
import TraceViewer from './TraceViewer'
import './harness.css'

type SubTab = 'run' | 'records' | 'backup'

const apiLabels: Record<ApiProtocol, string> = {
  'openai-chat': 'OpenAI Chat Completions',
  'openai-responses': 'OpenAI Responses',
  gemini: 'Google Gemini',
  anthropic: 'Anthropic Messages',
}

function downloadBytes(name: string, bytes: Uint8Array, mime: string) {
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function formatDate(ts: number) {
  if (!ts) return '从未'
  return new Date(ts).toLocaleString('zh-CN', { hour12: false })
}

export default function WebHarness({ lib }: { lib: Library }) {
  const store = useHarnessStore()
  const [tab, setTab] = useState<SubTab>('run')

  // Scenario & capability state
  const [scenarioId, setScenarioId] = useState(builtinScenarios[0].id)
  const scenario = useMemo(
    () => builtinScenarios.find((s) => s.id === scenarioId) ?? builtinScenarios[0],
    [scenarioId],
  )
  const [manifest, setManifest] = useState<CapabilityManifest>(() =>
    manifestForTier(builtinScenarios[0].recommendedTier),
  )
  const [budgets, setBudgets] = useState<HarnessBudgets>(() =>
    defaultBudgets({ maxToolCallsPerTurn: 4, maxTurns: 24, timeoutSeconds: 180 }),
  )

  // Execution mode & API connection
  const [mode, setMode] = useState<'demo' | 'live'>('demo')
  const [savedProfiles, setSavedProfiles] = useState<Profile[]>([])
  const [selectedProfile, setSelectedProfile] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [apiOpts, setApiOpts] = useState<Options>(defaults)
  const [runTitle, setRunTitle] = useState('')

  // Active execution state
  const [running, setRunning] = useState(false)
  const [liveRun, setLiveRun] = useState<HarnessRunRecord | null>(null)
  const [runError, setRunError] = useState('')
  const abortRef = useRef<AbortController | null>(null)

  // Records & compare state
  const [selectedRunId, setSelectedRunId] = useState<string>('')
  const [inspectedRun, setInspectedRun] = useState<HarnessRunRecord | null>(null)
  const [checkedIds, setCheckedIds] = useState<string[]>([])
  const [compareRuns, setCompareRuns] = useState<[HarnessRunRecord, HarnessRunRecord] | null>(null)
  const [recordNotice, setRecordNotice] = useState('')

  // Backup & merge state
  const [includeLocalInBackup, setIncludeLocalInBackup] = useState(true)
  const [mergePlan, setMergePlan] = useState<MergePlan | null>(null)
  const [conflictStrategy, setConflictStrategy] = useState<ConflictStrategy>('keep_newer')
  const [backupNotice, setBackupNotice] = useState('')
  const [backupError, setBackupError] = useState('')

  useEffect(() => {
    setSavedProfiles(profiles())
    return () => {
      abortRef.current?.abort()
    }
  }, [])

  function selectScenario(id: string) {
    setScenarioId(id)
    const next = builtinScenarios.find((s) => s.id === id)
    if (next) setManifest(manifestForTier(next.recommendedTier))
  }

  function applyTier(tier: HarnessTier) {
    setManifest(manifestForTier(tier))
  }

  function toggleCap(key: 'control' | 'memory' | 'sandbox' | 'workspace', value: boolean) {
    setManifest((prev) => {
      const next = { ...prev, [key]: value }
      if (key === 'control' && !value) {
        next.memory = false
        next.sandbox = false
        next.workspace = false
      } else if (value && key !== 'control') {
        next.control = true
      }
      return { ...next, tier: inferTier(next) }
    })
  }

  function loadProfile(name: string) {
    setSelectedProfile(name)
    const p = savedProfiles.find((x) => x.name === name)
    if (!p) return
    setBaseUrl(p.base)
    setApiKey(p.apiKey ?? '')
    setApiOpts((prev) => ({ ...prev, ...p.options }))
  }

  async function handleStart() {
    setRunError('')
    let validated: ReturnType<typeof connection> | null = null
    if (mode === 'live') {
      try {
        validated = connection(baseUrl, apiKey, apiOpts, [runTitle], true)
      } catch (e) {
        setRunError(e instanceof Error ? e.message : '模型连接配置无效')
        return
      }
    }

    const controller = new AbortController()
    abortRef.current = controller
    setRunning(true)

    try {
      const initial = await createHarnessRun({
        scenario,
        manifest,
        budgets,
        mode,
        model: validated ? validated.options.model : 'demo-scripted-agent',
        api: validated ? validated.options.api : 'openai-chat',
        effort: validated ? validated.options.effort : '',
        baseUrl: validated?.base,
        name: runTitle,
      })
      setLiveRun(initial)
      await store.saveRun(initial)

      const finished = await runHarnessScenario(initial, scenario, {
        mode,
        options: validated ? validated.options : defaults,
        baseUrl: validated?.base,
        apiKey: validated?.key,
        sandbox: createBrowserSandbox(),
        signal: controller.signal,
        onRunUpdate: async (updated) => {
          setLiveRun(updated)
          await store.saveRun(updated)
        },
      })
      setLiveRun(finished)
      setSelectedRunId(finished.id)
      setInspectedRun(finished)
    } catch (e) {
      setRunError(e instanceof Error ? e.message : '运行异常终止')
    } finally {
      abortRef.current = null
      setRunning(false)
    }
  }

  function handleStop() {
    abortRef.current?.abort()
  }

  async function handleInspect(id: string) {
    setSelectedRunId(id)
    setCompareRuns(null)
    const loaded = await store.loadRun(id)
    setInspectedRun(loaded ?? null)
  }

  function toggleChecked(id: string) {
    setRecordNotice('')
    setCheckedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  async function handleCompareSelected() {
    setRecordNotice('')
    if (checkedIds.length !== 2) {
      setRecordNotice('请恰好勾选 2 条记录进行并排对照。')
      return
    }
    const [a, b] = await Promise.all(checkedIds.map((id) => store.loadRun(id)))
    if (!a || !b) {
      setRecordNotice('无法加载所选记录。')
      return
    }
    setCompareRuns([a, b])
  }

  async function handleMergeSelectedRuns() {
    setRecordNotice('')
    const loaded = (await Promise.all(checkedIds.map((id) => store.loadRun(id)))).filter(
      (r): r is HarnessRunRecord => Boolean(r),
    )
    const check = canMergeHarnessRuns(loaded)
    if (!check.ok) {
      setRecordNotice(check.reason || '所选记录不满足拼卷合并条件')
      return
    }
    const merged = mergeCompatibleHarnessRuns(loaded)
    await store.saveRun(merged)
    setCheckedIds([])
    setSelectedRunId(merged.id)
    setInspectedRun(merged)
    setCompareRuns(null)
    setRecordNotice(`已无损合并为新记录「${merged.name}」（共 ${merged.cases.length} 题，总分 ${merged.score}/${merged.maxScore}）。`)
  }

  async function handleExportSingle(id: string) {
    const rec = await store.loadRun(id)
    if (!rec) return
    const bytes = new TextEncoder().encode(JSON.stringify(rec, null, 2))
    downloadBytes(`harness-${rec.scenarioId}-${rec.id.slice(0, 8)}.json`, bytes, 'application/json')
  }

  async function handleExportZip() {
    setBackupError('')
    setBackupNotice('')
    try {
      const harnessRuns = await store.loadAllRuns()
      const localRecords = includeLocalInBackup
        ? (lib.records as unknown as Record<string, unknown>[])
        : []
      if (!harnessRuns.length && !localRecords.length) {
        setBackupError('当前浏览器没有任何可导出的实验记录。')
        return
      }
      const { bytes, manifest: mf } = await exportBackupZip({ harnessRuns, localRecords })
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
      downloadBytes(`llmbench-backup-${stamp}.zip`, bytes, 'application/zip')
      store.markBackedUp()
      setBackupNotice(
        `已导出备份包（共 ${mf.count} 条：Harness ${mf.harnessCount} 条、我的实验 ${mf.localCount} 条，已脱敏并压缩）。`,
      )
    } catch (e) {
      setBackupError(e instanceof Error ? e.message : '导出备份失败')
    }
  }

  async function handlePickBackupFile(file: File | undefined) {
    if (!file) return
    setBackupError('')
    setBackupNotice('')
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const incoming = await parseBackupBytes(bytes, file.name)
      const [existingHarness, existingLocal] = await Promise.all([
        store.loadAllRuns().then((list) => Promise.all(list.map(wrapHarnessRecord))),
        Promise.all(
          (lib.records as unknown as Record<string, unknown>[]).map(wrapLocalRecord),
        ),
      ])
      const plan = planLibraryMerge([...existingHarness, ...existingLocal], incoming)
      setMergePlan(plan)
      setBackupNotice(
        `解析完成：共 ${incoming.length} 条记录（新增 ${plan.newCount}，完全一致 ${plan.identicalCount}，冲突 ${plan.conflictCount}）。`,
      )
    } catch (e) {
      setMergePlan(null)
      setBackupError(e instanceof Error ? e.message : '无法解析备份文件')
    }
  }

  async function handleApplyBackupMerge() {
    if (!mergePlan) return
    setBackupError('')
    try {
      const { toUpsert, skipped, renamed } = applyLibraryMerge(mergePlan, conflictStrategy)
      let harnessApplied = 0
      let localApplied = 0
      for (const rec of toUpsert) {
        if (rec.scope === 'harness') {
          await store.saveRun(rec.payload as unknown as HarnessRunRecord)
          harnessApplied++
        } else {
          await lib.update(rec.payload as unknown as Local)
          localApplied++
        }
      }
      setMergePlan(null)
      setBackupNotice(
        `合并完成：写入 Harness ${harnessApplied} 条、我的实验 ${localApplied} 条，跳过 ${skipped} 条${renamed ? `，保留副本 ${renamed} 条` : ''}。`,
      )
    } catch (e) {
      setBackupError(e instanceof Error ? e.message : '应用合并失败')
    }
  }

  return (
    <div className="wh-page">
      <Intro
        title="Web Harness 评测工作台"
        desc="独立浏览器沙箱评测底座：分级能力控制（L0~L4）、并发工具调用、L2 键值记忆、L3 无状态 QuickJS 沙箱、L4 虚拟工作区，以及完整轨迹回放与跨端备份合并。"
      >
        <div className="wh-top-status">
          {store.unsavedCount > 0 ? (
            <button
              type="button"
              className="wh-backup-pill warn"
              onClick={() => setTab('backup')}
            >
              <AlertTriangle size={14} />
              {store.unsavedCount} 条未备份
            </button>
          ) : (
            <span className="wh-backup-pill ok">
              <ShieldCheck size={14} />
              数据已备份
            </span>
          )}
        </div>
      </Intro>

      {store.error && (
        <div className="wh-alert bad" role="alert">
          浏览器 IndexedDB 不可用，运行记录无法持久化。
        </div>
      )}

      <div className="wh-subtabs" role="tablist" aria-label="Web Harness 功能区">
        {(
          [
            ['run', '独立运行台', Play],
            ['records', `运行记录与对照 (${store.summaries.length})`, Columns2],
            ['backup', `数据备份与合并`, HardDrive],
          ] as const
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            className={tab === key ? 'active' : ''}
            onClick={() => setTab(key)}
          >
            <Icon size={15} />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {tab === 'run' && (
        <div className="wh-run-layout">
          <section className="panel wh-card">
            <div className="wh-section-head">
              <h3>1. 选择内置自测场景</h3>
              <small className="wh-muted">5 类典型 Web Harness 场景，可独立验证 L0~L4 全链路</small>
            </div>
            <div className="wh-scenarios">
              {builtinScenarios.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className={'wh-scenario-card ' + (s.id === scenario.id ? 'active' : '')}
                  onClick={() => selectScenario(s.id)}
                  disabled={running}
                >
                  <div className="wh-scenario-top">
                    <strong>{s.title}</strong>
                    <span className="wh-pill accent">推荐 {s.recommendedTier}</span>
                  </div>
                  <p>{s.tagline}</p>
                  <div className="wh-tags">
                    {s.tags.map((t) => (
                      <span key={t} className="wh-tag">
                        {t}
                      </span>
                    ))}
                  </div>
                </button>
              ))}
            </div>
            <p className="wh-scenario-desc">{scenario.description}</p>
          </section>

          <section className="panel wh-card">
            <div className="wh-section-head">
              <h3>2. 能力分级（L0 ~ L4）与并发配额</h3>
              <span className="wh-pill accent">当前级别：{manifest.tier}</span>
            </div>

            <div className="wh-tier-bar" role="group" aria-label="能力分级预设">
              {harnessTiers.map((t) => (
                <button
                  key={t}
                  type="button"
                  disabled={running}
                  aria-pressed={manifest.tier === t}
                  className={'wh-tier-btn ' + (manifest.tier === t ? 'active' : '')}
                  onClick={() => applyTier(t)}
                >
                  <b>{tierInfo[t].label}</b>
                  <small>{tierInfo[t].short}</small>
                </button>
              ))}
            </div>

            <div className="wh-cap-switches">
              <label className="wh-cap-item">
                <input
                  type="checkbox"
                  checked={manifest.control}
                  disabled={running}
                  onChange={(e) => toggleCap('control', e.target.checked)}
                />
                <span>
                  <b>L1 基础控制</b>
                  <small>计时配额、checkpoint 暂存、显式 submit 与领域工具</small>
                </span>
              </label>
              <label className="wh-cap-item">
                <input
                  type="checkbox"
                  checked={manifest.memory}
                  disabled={running}
                  onChange={(e) => toggleCap('memory', e.target.checked)}
                />
                <span>
                  <b>L2 结构化记忆（KV）</b>
                  <small>memo_set/get/delete/list + 只读事实账本</small>
                </span>
              </label>
              <label className="wh-cap-item">
                <input
                  type="checkbox"
                  checked={manifest.sandbox}
                  disabled={running}
                  onChange={(e) => toggleCap('sandbox', e.target.checked)}
                />
                <span>
                  <b>L3 精确计算（QuickJS）</b>
                  <small>无状态沙箱，内部支持读写 L2 KV 实现跨轮状态</small>
                </span>
              </label>
              <label className="wh-cap-item">
                <input
                  type="checkbox"
                  checked={manifest.workspace}
                  disabled={running}
                  onChange={(e) => toggleCap('workspace', e.target.checked)}
                />
                <span>
                  <b>L4 虚拟文件系统（VFS）</b>
                  <small>内存多文件读写、patch 与只读素材区隔离</small>
                </span>
              </label>
            </div>

            <div className="wh-budget-grid">
              <label>
                <span>每轮并发工具数</span>
                <input
                  type="number"
                  min={1}
                  max={16}
                  disabled={running}
                  value={budgets.maxToolCallsPerTurn}
                  onChange={(e) =>
                    setBudgets((b) => ({
                      ...b,
                      maxToolCallsPerTurn: Math.max(1, Math.min(16, Number(e.target.value) || 1)),
                    }))
                  }
                />
              </label>
              <label>
                <span>最大轮次</span>
                <input
                  type="number"
                  min={1}
                  max={120}
                  disabled={running}
                  value={budgets.maxTurns}
                  onChange={(e) =>
                    setBudgets((b) => ({
                      ...b,
                      maxTurns: Math.max(1, Math.min(120, Number(e.target.value) || 1)),
                    }))
                  }
                />
              </label>
              <label>
                <span>单题时限（秒）</span>
                <input
                  type="number"
                  min={10}
                  max={3600}
                  disabled={running}
                  value={budgets.timeoutSeconds}
                  onChange={(e) =>
                    setBudgets((b) => ({
                      ...b,
                      timeoutSeconds: Math.max(10, Math.min(3600, Number(e.target.value) || 60)),
                    }))
                  }
                />
              </label>
              <label>
                <span>JS 沙箱次数上限</span>
                <input
                  type="number"
                  min={1}
                  max={100}
                  disabled={running || !manifest.sandbox}
                  value={budgets.sandboxMaxCalls}
                  onChange={(e) =>
                    setBudgets((b) => ({
                      ...b,
                      sandboxMaxCalls: Math.max(1, Math.min(100, Number(e.target.value) || 1)),
                    }))
                  }
                />
              </label>
              <label>
                <span>单次 JS 超时（ms）</span>
                <input
                  type="number"
                  min={50}
                  max={5000}
                  disabled={running || !manifest.sandbox}
                  value={budgets.sandboxTimeoutMs}
                  onChange={(e) =>
                    setBudgets((b) => ({
                      ...b,
                      sandboxTimeoutMs: Math.max(50, Math.min(5000, Number(e.target.value) || 500)),
                    }))
                  }
                />
              </label>
              <label>
                <span>L2 记忆键数上限</span>
                <input
                  type="number"
                  min={1}
                  max={256}
                  disabled={running || !manifest.memory}
                  value={budgets.memoryMaxKeys}
                  onChange={(e) =>
                    setBudgets((b) => ({
                      ...b,
                      memoryMaxKeys: Math.max(1, Math.min(256, Number(e.target.value) || 16)),
                    }))
                  }
                />
              </label>
            </div>
          </section>

          <section className="panel wh-card">
            <div className="wh-section-head">
              <h3>3. 运行驱动与模型连接</h3>
              <div className="wh-mode-switch" role="group" aria-label="运行模式">
                <button
                  type="button"
                  disabled={running}
                  className={mode === 'demo' ? 'active' : ''}
                  onClick={() => setMode('demo')}
                >
                  <Sparkles size={14} /> 离线演示验证
                </button>
                <button
                  type="button"
                  disabled={running}
                  className={mode === 'live' ? 'active' : ''}
                  onClick={() => setMode('live')}
                >
                  <SlidersHorizontal size={14} /> 连接真实模型 API
                </button>
              </div>
            </div>

            {mode === 'demo' ? (
              <p className="wh-muted">
                离线演示模式使用内置脚本模拟模型决策，但<strong>完整走过真实并发工具调用、L2 键值记忆、浏览器 QuickJS Worker 沙箱、L4 虚拟文件系统与 IndexedDB 逐轮落盘</strong>，无需 API Key 即可验证全套 Harness 能力。
              </p>
            ) : (
              <div className="wh-api-grid">
                <label>
                  <span>复用本地预设</span>
                  <select
                    value={selectedProfile}
                    disabled={running}
                    onChange={(e) => loadProfile(e.target.value)}
                  >
                    <option value="">手动填写连接…</option>
                    {savedProfiles.map((p) => (
                      <option key={p.name} value={p.name}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>接口协议</span>
                  <select
                    value={apiOpts.api}
                    disabled={running}
                    onChange={(e) =>
                      setApiOpts((o) => ({ ...o, api: e.target.value as ApiProtocol }))
                    }
                  >
                    {(Object.keys(apiLabels) as ApiProtocol[]).map((k) => (
                      <option key={k} value={k}>
                        {apiLabels[k]}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>服务地址（Base URL）</span>
                  <input
                    type="url"
                    placeholder="https://api.openai.com/v1"
                    disabled={running}
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                  />
                </label>
                <label>
                  <span>模型 ID</span>
                  <input
                    type="text"
                    placeholder="例如 gpt-5 / gemini-2.5-pro / claude-sonnet-4-5"
                    disabled={running}
                    value={apiOpts.model}
                    onChange={(e) => setApiOpts((o) => ({ ...o, model: e.target.value }))}
                  />
                </label>
                <label>
                  <span>API Key（不写入导出记录）</span>
                  <input
                    type="password"
                    autoComplete="off"
                    placeholder="本机回环地址可留空"
                    disabled={running}
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                  />
                </label>
                <label>
                  <span>思考档位（可选）</span>
                  <input
                    type="text"
                    placeholder="如 high / medium / low"
                    disabled={running}
                    value={apiOpts.effort}
                    onChange={(e) => setApiOpts((o) => ({ ...o, effort: e.target.value }))}
                  />
                </label>
              </div>
            )}

            <div className="wh-launch-row">
              <input
                type="text"
                className="wh-name-input"
                placeholder="可选：自定义本次运行名称（留空自动命名）"
                disabled={running}
                value={runTitle}
                onChange={(e) => setRunTitle(e.target.value)}
              />
              {running ? (
                <button type="button" className="wh-stop-btn" onClick={handleStop}>
                  <Square size={15} /> 中止运行
                </button>
              ) : (
                <button type="button" className="primary" onClick={handleStart}>
                  <Play size={15} /> {mode === 'demo' ? '运行离线演示' : '启动模型测试'}
                </button>
              )}
            </div>
            {runError && (
              <div className="wh-alert bad" role="alert">
                {runError}
              </div>
            )}
          </section>

          {liveRun && (
            <section className="panel wh-card">
              <TraceViewer run={liveRun} />
            </section>
          )}
        </div>
      )}

      {tab === 'records' && (
        <div className="wh-records-layout">
          <section className="panel wh-card">
            <div className="wh-section-head">
              <h3>本机 Harness 运行记录</h3>
              <div className="wh-record-actions">
                <button
                  type="button"
                  disabled={checkedIds.length !== 2}
                  onClick={handleCompareSelected}
                >
                  <Columns2 size={14} /> 并排对照 ({checkedIds.length}/2)
                </button>
                <button
                  type="button"
                  disabled={checkedIds.length < 2}
                  onClick={handleMergeSelectedRuns}
                >
                  <GitMerge size={14} /> 同配置拼卷合并
                </button>
              </div>
            </div>

            {recordNotice && <div className="wh-alert info">{recordNotice}</div>}

            {!store.summaries.length ? (
              <div className="empty">
                还没有 Harness 运行记录。先在「独立运行台」跑一次离线演示或真实模型测试吧。
              </div>
            ) : (
              <div className="wh-table-wrap">
                <table className="wh-table">
                  <thead>
                    <tr>
                      <th aria-label="选择" />
                      <th>运行名称 / 模型</th>
                      <th>场景</th>
                      <th>级别 / 并发</th>
                      <th>得分</th>
                      <th>轮次 / 工具</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {store.summaries.map((s) => (
                      <tr key={s.id} className={selectedRunId === s.id ? 'selected' : ''}>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={'选择 ' + s.name}
                            checked={checkedIds.includes(s.id)}
                            onChange={() => toggleChecked(s.id)}
                          />
                        </td>
                        <td>
                          <button
                            type="button"
                            className="wh-link-btn"
                            onClick={() => handleInspect(s.id)}
                          >
                            <b>{s.name}</b>
                          </button>
                          <small className="wh-muted block">
                            {s.model} · 指纹 {s.harnessFingerprint.slice(0, 8)} · {formatDate(s.updated)}
                          </small>
                        </td>
                        <td>{s.scenarioTitle}</td>
                        <td>
                          <span className="wh-pill accent">{s.tier}</span>{' '}
                          <span className="wh-pill">×{s.maxToolCallsPerTurn}</span>
                        </td>
                        <td>
                          <b>
                            {s.score}/{s.maxScore || 100}
                          </b>
                        </td>
                        <td>
                          {s.turns} 轮 / {s.toolCalls} 次
                        </td>
                        <td>
                          <div className="wh-row-btns">
                            <button
                              type="button"
                              className="square ghost"
                              aria-label="导出 JSON"
                              onClick={() => handleExportSingle(s.id)}
                            >
                              <Download size={14} />
                            </button>
                            <button
                              type="button"
                              className="square ghost"
                              aria-label="删除记录"
                              onClick={() => {
                                store.deleteRun(s.id)
                                setCheckedIds((prev) => prev.filter((x) => x !== s.id))
                                if (selectedRunId === s.id) {
                                  setSelectedRunId('')
                                  setInspectedRun(null)
                                }
                              }}
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {compareRuns && (
            <section className="panel wh-card">
              <div className="wh-section-head">
                <h3>双记录并排对照</h3>
                <button type="button" onClick={() => setCompareRuns(null)}>
                  关闭对照
                </button>
              </div>
              <div className="wh-compare-grid">
                {compareRuns.map((r) => {
                  const totalTurns = r.cases.reduce((a, c) => a + c.usage.turns, 0)
                  const totalTools = r.cases.reduce((a, c) => a + c.usage.toolCalls, 0)
                  const totalJs = r.cases.reduce((a, c) => a + c.usage.jsCalls, 0)
                  const totalMemo = r.cases.reduce((a, c) => a + c.usage.memoryOps, 0)
                  const totalVfs = r.cases.reduce((a, c) => a + c.usage.vfsOps, 0)
                  return (
                    <div key={r.id} className="wh-compare-col">
                      <h4>{r.name}</h4>
                      <div className="wh-run-tags">
                        <span className="wh-pill accent">{r.manifest.tier}</span>
                        <span className="wh-pill">并发 {r.budgets.maxToolCallsPerTurn}</span>
                        <span className="wh-pill">
                          得分 {r.score}/{r.maxScore || 100}
                        </span>
                      </div>
                      <ul className="wh-compare-stats">
                        <li>
                          <span>场景</span>
                          <b>{r.scenarioTitle}</b>
                        </li>
                        <li>
                          <span>总轮次 / 工具调用</span>
                          <b>
                            {totalTurns} 轮 / {totalTools} 次
                          </b>
                        </li>
                        <li>
                          <span>
                            <Cpu size={13} /> JS / <Database size={13} /> 记忆 / <FolderTree size={13} /> 文件
                          </span>
                          <b>
                            {totalJs} / {totalMemo} / {totalVfs}
                          </b>
                        </li>
                      </ul>
                      <div className="wh-compare-turns">
                        {r.cases[0]?.turns.map((t) => (
                          <div key={t.index} className="wh-mini-turn">
                            <b>#{t.index}</b>
                            <span>
                              {t.toolCalls.length
                                ? t.toolCalls.map((tc) => tc.name).join(', ')
                                : t.status}
                            </span>
                            <small>{t.durationMs}ms</small>
                          </div>
                        ))}
                      </div>
                    </div>
                  )
                })}
              </div>
            </section>
          )}

          {inspectedRun && !compareRuns && (
            <section className="panel wh-card">
              <TraceViewer run={inspectedRun} />
            </section>
          )}
        </div>
      )}

      {tab === 'backup' && (
        <div className="wh-backup-layout">
          <section className="panel wh-card">
            <div className="wh-section-head">
              <h3>浏览器存储健康与整库备份导出</h3>
              <span className={'wh-backup-pill ' + (store.persisted ? 'ok' : 'warn')}>
                {store.persisted ? '已获持久化配额' : '浏览器常规配额（建议定期导出）'}
              </span>
            </div>

            <div className="wh-backup-stats">
              <div className="wh-stat-box">
                <small>Harness 记录</small>
                <b>{store.summaries.length}</b>
              </div>
              <div className="wh-stat-box">
                <small>「我的实验」记录</small>
                <b>{lib.records.length}</b>
              </div>
              <div className="wh-stat-box">
                <small>距上次备份新增</small>
                <b>{store.unsavedCount}</b>
              </div>
              <div className="wh-stat-box">
                <small>上次备份时间</small>
                <b>{formatDate(store.lastBackupAt)}</b>
              </div>
            </div>

            <div className="wh-backup-controls">
              <label className="wh-inline-check">
                <input
                  type="checkbox"
                  checked={includeLocalInBackup}
                  onChange={(e) => setIncludeLocalInBackup(e.target.checked)}
                />
                <span>同时打包「我的实验」中的历史记录（BlackBox / MRBench / HTML / Poker）</span>
              </label>
              <button type="button" className="primary" onClick={handleExportZip}>
                <Download size={15} /> 导出整库备份（.zip）
              </button>
            </div>
          </section>

          <section className="panel wh-card">
            <div className="wh-section-head">
              <h3>跨浏览器导入与无损合并</h3>
              <small className="wh-muted">支持 .zip 备份包或单条 .json，自动按哈希去重</small>
            </div>

            <label className="drop wh-drop">
              <Upload size={18} />
              <b>选择备份包（.zip 或 .json）以预览合并计划</b>
              <small>自动识别新增、完全重复与冲突记录，确认前不会覆盖本地数据</small>
              <input
                type="file"
                accept=".zip,.json"
                onChange={(e) => handlePickBackupFile(e.target.files?.[0])}
              />
            </label>

            {backupError && (
              <div className="wh-alert bad" role="alert">
                {backupError}
              </div>
            )}
            {backupNotice && <div className="wh-alert info">{backupNotice}</div>}

            {mergePlan && (
              <div className="wh-merge-preview">
                <div className="wh-merge-bar">
                  <div className="wh-run-tags">
                    <span className="wh-pill accent">新增 {mergePlan.newCount}</span>
                    <span className="wh-pill">完全一致 {mergePlan.identicalCount}</span>
                    <span className={'wh-pill ' + (mergePlan.conflictCount ? 'bad' : '')}>
                      冲突 {mergePlan.conflictCount}
                    </span>
                  </div>
                  <div className="wh-merge-actions">
                    <label>
                      <span>冲突策略</span>
                      <select
                        value={conflictStrategy}
                        onChange={(e) => setConflictStrategy(e.target.value as ConflictStrategy)}
                      >
                        <option value="keep_newer">保留较新版本</option>
                        <option value="keep_both">保留两份（副本）</option>
                        <option value="overwrite">用导入覆盖本地</option>
                        <option value="skip">跳过冲突项</option>
                      </select>
                    </label>
                    <button type="button" className="primary" onClick={handleApplyBackupMerge}>
                      <RefreshCw size={14} /> 确认执行合并
                    </button>
                  </div>
                </div>

                <div className="wh-table-wrap">
                  <table className="wh-table">
                    <thead>
                      <tr>
                        <th>状态</th>
                        <th>分类</th>
                        <th>名称</th>
                        <th>摘要指纹</th>
                      </tr>
                    </thead>
                    <tbody>
                      {mergePlan.items.map((item, idx) => (
                        <tr key={idx}>
                          <td>
                            <span
                              className={
                                'wh-badge ' +
                                (item.status === 'new'
                                  ? 'ok'
                                  : item.status === 'conflict'
                                    ? 'warn'
                                    : '')
                              }
                            >
                              {item.status === 'new'
                                ? '新增'
                                : item.status === 'identical'
                                  ? '已存在'
                                  : '冲突'}
                            </span>
                          </td>
                          <td>{item.incoming.scope === 'harness' ? 'Harness' : item.incoming.kind}</td>
                          <td>{item.incoming.name}</td>
                          <td>
                            <code>{item.incoming.digest.slice(0, 10)}</code>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  )
}
