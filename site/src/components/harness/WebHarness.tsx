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
  harnessBudgetsSchema,
  presetForTier,
  validateHarnessConfig,
  runHarnessScenario,
  exportBackupZip,
  parseBackupBytes,
  planLibraryMerge,
  applyLibraryMerge,
  canMergeHarnessRuns,
  mergeCompatibleHarnessRuns,
  wrapHarnessRecord,
  wrapLocalRecord,
  type HarnessConfig,
  type ConflictStrategy,
  type HarnessRunRecord,
  type MergePlan,
} from '../../../../packages/engine/harness/index.ts'
import { RequestError } from '../../../../packages/engine/chat.ts'
import { connection, defaults, profiles, profileStorage, type Profile } from '../../lib/connections'
import HarnessConfigPanel, { ScenarioRequirements } from './HarnessConfigPanel'
import HarnessConnection, { checkHarnessConnection, connectionDraft } from './HarnessConnection'
import type { Library, Local } from '../../lib/local'
import { useHarnessStore } from '../../lib/harnessStore'
import { Intro } from '../ui'
import { createBrowserSandbox } from './browserSandbox'
import TraceViewer from './TraceViewer'
import './harness.css'

type SubTab = 'run' | 'records' | 'backup'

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

function downloadRun(record: HarnessRunRecord) {
  const bytes = new TextEncoder().encode(JSON.stringify(record, null, 2))
  downloadBytes(
    `harness-${record.scenarioId}-${record.id.slice(0, 8)}.json`,
    bytes,
    'application/json',
  )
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
  const [config, setConfig] = useState<HarnessConfig>(() => presetForTier(scenario.recommendedTier))
  const configErrors = validateHarnessConfig(config, scenario)
  const withTools =
    config.submission.mode !== 'text' ||
    Object.values(config.capabilities).some(Boolean) ||
    scenario.cases.some((task) => task.requirements?.tools?.length)

  // Execution mode & API connection
  const [mode, setMode] = useState<'demo' | 'live'>('demo')
  const [savedProfiles, setSavedProfiles] = useState<Profile[]>([])
  const [draft, setDraft] = useState(() => connectionDraft())
  const [runTitle, setRunTitle] = useState('')
  const [checking, setChecking] = useState(false)
  const [probeNotice, setProbeNotice] = useState('')

  // Active execution state
  const [running, setRunning] = useState(false)
  const [liveRun, setLiveRun] = useState<HarnessRunRecord | null>(null)
  const [writeFailed, setWriteFailed] = useState(false)
  const [runError, setRunError] = useState('')
  const abortRef = useRef<{ controller: AbortController; live: boolean } | null>(null)
  const [merging, setMerging] = useState(false)
  const busy = running || checking || merging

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
    function sync(e: StorageEvent) {
      if (e.key !== profileStorage && e.key !== null) return
      if (abortRef.current?.live) abortRef.current.controller.abort()
      setSavedProfiles(profiles())
      setDraft(connectionDraft())
      setProbeNotice('其他页面已修改本地预设，请重新选择连接。')
    }
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener('storage', sync)
      abortRef.current?.controller.abort()
    }
  }, [])

  function resetNotice() {
    setProbeNotice('')
    setRunError('')
  }

  function validateConnection() {
    return connection(draft.base, draft.key, draft.options, [runTitle, draft.profile])
  }

  async function handleProbe() {
    if (abortRef.current) return
    resetNotice()
    const controller = new AbortController()
    abortRef.current = { controller, live: true }
    setChecking(true)
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30000)])
    try {
      const message = await checkHarnessConnection(validateConnection(), withTools, signal)
      if (!controller.signal.aborted) setProbeNotice(message)
    } catch (e) {
      if (controller.signal.aborted) return
      setRunError(
        signal.aborted
          ? '连接检测超时，请重试。'
          : e instanceof RequestError
            ? e.message + '，请核对密钥、模型及参数。'
            : e instanceof TypeError || e instanceof SyntaxError
              ? '检测失败，请检查服务地址、跨域权限和接口格式。'
              : e instanceof Error
                ? e.message
                : '连接检测失败。',
      )
    } finally {
      abortRef.current = null
      setChecking(false)
    }
  }

  async function handleStart() {
    if (abortRef.current || configErrors.length) return
    resetNotice()
    if (draft.key && runTitle.includes(draft.key)) {
      setRunError('密钥只可填写在 API Key 栏')
      return
    }
    let validated: ReturnType<typeof connection> | null = null
    if (mode === 'live') {
      try {
        validated = validateConnection()
      } catch (e) {
        setRunError(e instanceof Error ? e.message : '模型连接配置无效')
        return
      }
    }

    const controller = new AbortController()
    async function persist(record: HarnessRunRecord) {
      setLiveRun(record)
      if (!(await store.saveRun(record))) {
        setWriteFailed(true)
        controller.abort()
        throw new Error('运行记录写入失败，已停止运行。请检查浏览器存储空间。')
      }
      setWriteFailed(false)
    }
    abortRef.current = { controller, live: mode === 'live' }
    setMergePlan(null)
    setRunning(true)

    try {
      const initial = await createHarnessRun({
        scenario,
        config,
        options: validated?.options,
        mode,
        model: validated ? validated.options.model : 'demo-scripted-agent',
        api: validated ? validated.options.api : 'openai-chat',
        effort: validated ? validated.options.effort : '',
        baseUrl: validated?.base,
        name: runTitle,
      })
      await persist(initial)

      const finished = await runHarnessScenario(initial, scenario, {
        mode,
        options: validated ? validated.options : defaults,
        baseUrl: validated?.base,
        apiKey: validated?.key,
        sandbox: createBrowserSandbox(),
        signal: controller.signal,
        onRunUpdate: persist,
      })
      setLiveRun(finished)
      setSelectedRunId(finished.id)
      setInspectedRun(finished)
      setCompareRuns(null)
    } catch (e) {
      setRunError(e instanceof Error ? e.message : '运行异常终止')
    } finally {
      abortRef.current = null
      setRunning(false)
    }
  }

  function handleStop() {
    abortRef.current?.controller.abort()
  }

  async function handleInspect(id: string) {
    setSelectedRunId(id)
    setCompareRuns(null)
    const loaded = await store.loadRun(id)
    setRecordNotice(loaded ? '' : '无法加载所选记录。')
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
    if (loaded.length !== checkedIds.length) {
      setRecordNotice('部分记录无法加载，已取消合并。')
      return
    }
    const check = canMergeHarnessRuns(loaded)
    if (!check.ok) {
      setRecordNotice(check.reason || '所选记录不满足拼卷合并条件')
      return
    }
    const merged = mergeCompatibleHarnessRuns(loaded)
    if (!(await store.saveRun(merged))) {
      setRecordNotice('合并记录写入失败，原记录仍保留。')
      return
    }
    setCheckedIds([])
    setSelectedRunId(merged.id)
    setInspectedRun(merged)
    setCompareRuns(null)
    setRecordNotice(
      `已无损合并为新记录「${merged.name}」（共 ${merged.cases.length} 题，总分 ${merged.score}/${merged.maxScore}）。`,
    )
  }

  async function handleExportSingle(id: string) {
    const rec = await store.loadRun(id)
    if (!rec) {
      setRecordNotice('无法加载待导出记录。')
      return
    }
    downloadRun(rec)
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
        Promise.all((lib.records as unknown as Record<string, unknown>[]).map(wrapLocalRecord)),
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
    if (!mergePlan || busy) return
    setMerging(true)
    setBackupError('')
    setBackupNotice('')
    let harnessApplied = 0
    let localApplied = 0
    try {
      const { toUpsert, skipped, renamed } = applyLibraryMerge(mergePlan, conflictStrategy)
      for (const rec of toUpsert) {
        if (rec.scope === 'harness') {
          if (!(await store.saveRun(rec.payload as unknown as HarnessRunRecord)))
            throw new Error('Harness 记录写入失败。')
          harnessApplied++
        } else {
          if (!(await lib.update(rec.payload as unknown as Local)))
            throw new Error('我的实验记录写入失败。')
          localApplied++
        }
      }
      setBackupNotice(
        `合并完成：写入 Harness ${harnessApplied} 条、我的实验 ${localApplied} 条，跳过 ${skipped} 条${renamed ? `，保留副本 ${renamed} 条` : ''}。`,
      )
    } catch (e) {
      const reason = e instanceof Error ? e.message : '应用合并失败。'
      setBackupError(
        `${reason}已停止合并。已写入 Harness ${harnessApplied} 条、我的实验 ${localApplied} 条，请重新导入备份后再试。`,
      )
    } finally {
      setMergePlan(null)
      setMerging(false)
    }
  }

  return (
    <div className="wh-page">
      <Intro
        title="Web Harness 评测工作台"
        desc="在浏览器里组合辅助工具、设置单题预算，用离线脚本或真实模型跑题。运行轨迹保存在本机，可以回放、对照和备份。"
      >
        <div className="wh-top-status">
          {writeFailed ? (
            <span className="wh-backup-pill warn">
              <AlertTriangle size={14} />
              最新进度未保存
            </span>
          ) : store.unsavedCount > 0 ? (
            <button type="button" className="wh-backup-pill warn" onClick={() => setTab('backup')}>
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
          浏览器记录库读写失败，请检查站点权限和剩余存储空间。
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
              <small className="wh-muted">
                {builtinScenarios.length} 个场景，切换时保留当前配置
              </small>
            </div>
            <div className="wh-scenarios">
              {builtinScenarios.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className={'wh-scenario-card ' + (s.id === scenario.id ? 'active' : '')}
                  aria-pressed={s.id === scenario.id}
                  onClick={() => {
                    resetNotice()
                    setScenarioId(s.id)
                  }}
                  disabled={busy}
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
            <div className="wh-scenario-desc">
              {scenario.description}
              <ScenarioRequirements scenario={scenario} />
            </div>
          </section>

          <HarnessConfigPanel
            config={config}
            recommended={scenario.recommendedTier}
            disabled={busy}
            onChange={(next) => {
              resetNotice()
              setConfig(next)
            }}
          />

          <section className="panel wh-card">
            <div className="wh-section-head">
              <h3>3. 运行驱动与模型连接</h3>
              <div className="wh-mode-switch" role="group" aria-label="运行模式">
                <button
                  type="button"
                  disabled={busy}
                  className={mode === 'demo' ? 'active' : ''}
                  onClick={() => {
                    resetNotice()
                    setMode('demo')
                  }}
                >
                  <Sparkles size={14} /> 离线演示验证
                </button>
                <button
                  type="button"
                  disabled={busy}
                  className={mode === 'live' ? 'active' : ''}
                  onClick={() => {
                    resetNotice()
                    setMode('live')
                  }}
                >
                  <SlidersHorizontal size={14} /> 连接真实模型 API
                </button>
              </div>
            </div>

            {mode === 'demo' ? (
              <p className="wh-muted">
                内置脚本模拟模型决策，使用实际的工具、浏览器沙箱和本地存储。无需 API Key。
              </p>
            ) : (
              <>
                <HarnessConnection
                  draft={draft}
                  savedProfiles={savedProfiles}
                  disabled={busy}
                  onChange={(value) => {
                    resetNotice()
                    setDraft(value)
                  }}
                />
                <div className="wh-launch-row">
                  <button
                    type="button"
                    disabled={running || merging}
                    onClick={checking ? handleStop : handleProbe}
                  >
                    {checking ? '取消检测' : '检测连接'}
                  </button>
                  <small className="wh-muted">
                    检测会单独发送 {withTools ? '1～2' : '1'} 次{withTools ? '工具往返' : '文本'}
                    请求，不占用题目额度。
                    {!configErrors.length && (
                      <>本次运行最多请求 {scenario.cases.length * config.limits.maxTurns} 次。</>
                    )}
                    浏览器直连接口，检测和运行均可能产生费用。
                  </small>
                </div>
                {probeNotice && (
                  <div className="wh-alert info" role="status">
                    {probeNotice}
                  </div>
                )}
              </>
            )}

            {configErrors.length > 0 && (
              <div className="wh-alert bad" role="alert">
                请调整配置后再运行。
                {harnessBudgetsSchema.safeParse(config.limits).success
                  ? configErrors.join('。')
                  : '单题预算或资源上限超出允许范围，请检查标红的输入框。'}
              </div>
            )}

            <div className="wh-launch-row">
              <input
                type="text"
                className="wh-name-input"
                aria-label="运行名称"
                placeholder="可选：自定义本次运行名称（留空自动命名）"
                disabled={busy}
                value={runTitle}
                onChange={(e) => setRunTitle(e.target.value)}
              />
              {running ? (
                <button type="button" className="wh-stop-btn" onClick={handleStop}>
                  <Square size={15} /> 中止运行
                </button>
              ) : (
                <button
                  type="button"
                  className="primary"
                  disabled={busy || !!configErrors.length}
                  onClick={handleStart}
                >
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
              {writeFailed && (
                <div className="wh-launch-row">
                  <small>本次最新进度只保留在当前页面。请在重新运行或刷新页面前下载。</small>
                  <button type="button" onClick={() => downloadRun(liveRun)}>
                    <Download size={14} /> 下载未保存的记录
                  </button>
                </div>
              )}
              <TraceViewer run={liveRun} running={running} />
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
                  disabled={busy || checkedIds.length < 2}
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
                      <th>预设 / 每轮调用上限</th>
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
                            {s.model} · 指纹 {s.harnessFingerprint.slice(0, 8)} ·{' '}
                            {formatDate(s.updated)}
                          </small>
                        </td>
                        <td>{s.scenarioTitle}</td>
                        <td>
                          <span className="wh-pill accent">
                            {s.tier === 'custom' ? '自定义' : s.tier}
                          </span>{' '}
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
                              disabled={busy}
                              onClick={async () => {
                                if (!(await store.deleteRun(s.id))) {
                                  setRecordNotice('删除失败，记录仍保留。')
                                  return
                                }
                                setRecordNotice('')
                                if (compareRuns?.some((r) => r.id === s.id)) setCompareRuns(null)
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
                        <span className="wh-pill accent">
                          {r.manifest.tier === 'custom' ? '自定义' : r.manifest.tier}
                        </span>
                        <span className="wh-pill">
                          每轮最多 {r.budgets.maxToolCallsPerTurn} 次调用
                        </span>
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
                            <Cpu size={13} /> JS / <Database size={13} /> 记忆 /{' '}
                            <FolderTree size={13} /> 文件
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
              <button type="button" className="primary" disabled={busy} onClick={handleExportZip}>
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
                disabled={busy}
                accept=".zip,.json"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  void handlePickBackupFile(file)
                }}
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
                    <button
                      type="button"
                      className="primary"
                      disabled={busy}
                      onClick={handleApplyBackupMerge}
                    >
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
                          <td>
                            {item.incoming.scope === 'harness' ? 'Harness' : item.incoming.kind}
                          </td>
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
