import { useMemo, useState } from 'react'
import {
  CheckCircle2,
  XCircle,
  Clock,
  Cpu,
  Database,
  FolderTree,
  FileCode2,
  Layers,
  ListChecks,
  Terminal,
  Sparkles,
  Lock,
  ChevronDown,
  ChevronRight,
} from 'lucide-react'
import type {
  HarnessCaseRun,
  HarnessRunRecord,
  Termination,
  TurnTrace,
} from '../../../../packages/engine/harness/types.ts'

const terminationLabels: Record<Termination, string> = {
  submitted: '交卷成功',
  text: '收到最终文本',
  timeout: '单题超时',
  aborted: '已中止',
  request_timeout: '请求超时',
  request_error: '请求失败',
  protocol_error: '协议错误',
  truncated: '回复被截断',
  invalid_answer: '答案格式错误',
  missing_submission: '未交卷',
  stage_incomplete: '必要阶段未完成',
  turn_limit: '轮次用尽',
  tool_limit: '工具额度用尽',
  consecutive_errors: '连续失败',
  demo_exhausted: '演示脚本结束',
  task_error: '题目执行异常',
}

const answerLabels = { text: '最终文本', submit: 'submit 工具', checkpoint: '超时恢复的暂存答案' }

function formatJson(val: unknown, maxLen = 1800): string {
  try {
    const s = typeof val === 'string' ? val : JSON.stringify(val, null, 2)
    if (!s) return ''
    return s.length > maxLen ? s.slice(0, maxLen) + '\n…（已截断显示）' : s
  } catch {
    return String(val)
  }
}

function CaseTraceView({ c, running }: { c: HarnessCaseRun; running: boolean }) {
  const [selectedTurnIdx, setSelectedTurnIdx] = useState<number | null>(null)
  const [inspectorTab, setInspectorTab] = useState<'memory' | 'facts' | 'vfs' | 'grade'>('memory')
  const [selectedFile, setSelectedFile] = useState<string>('')
  const [openReasoning, setOpenReasoning] = useState<Record<number, boolean>>({})

  const activeTurn: TurnTrace | undefined = useMemo(() => {
    if (!c.turns.length) return undefined
    if (selectedTurnIdx == null) return c.turns[c.turns.length - 1]
    return c.turns.find((t) => t.index === selectedTurnIdx) ?? c.turns[c.turns.length - 1]
  }, [c.turns, selectedTurnIdx])

  const visibleMemory = activeTurn ? activeTurn.memorySnapshot : c.memory
  const memoryEntries = Object.entries(visibleMemory)
  const visibleFacts = activeTurn ? c.facts.filter((f) => f.turn <= activeTurn.index) : c.facts
  const vfsEntries = Object.entries(c.vfs)
  const currentFilePath =
    selectedFile && c.vfs[selectedFile] ? selectedFile : vfsEntries[0]?.[0] || ''

  return (
    <div className="wh-case">
      <div className="wh-case-bar">
        <div className="wh-case-title">
          <strong>{c.title}</strong>
          <span
            className={
              'wh-badge ' + (c.grade?.passed ? 'ok' : c.state === 'running' ? 'run' : 'warn')
            }
          >
            {c.state === 'running'
              ? running
                ? '运行中…'
                : '未完成'
              : c.grade
                ? `${c.grade.score}/${c.grade.maxScore}`
                : c.state}
          </span>
          <span className="wh-pill">阶段：{c.phase}</span>
          {c.termination && (
            <span className="wh-pill">
              终止原因：{terminationLabels[c.termination] ?? c.termination}
            </span>
          )}
          {c.answerSource && (
            <span className="wh-pill">答案来源：{answerLabels[c.answerSource]}</span>
          )}
        </div>
        <div className="wh-case-metrics">
          <span>
            <Layers size={14} /> {c.usage.turns} 轮
          </span>
          <span>
            <Terminal size={14} /> {c.usage.toolCalls} 次工具
          </span>
          {!!c.usage.rejectedCalls && <span>拒绝 {c.usage.rejectedCalls} 次</span>}
          {!!c.usage.skippedCalls && <span>跳过 {c.usage.skippedCalls} 次</span>}
          <span>
            <Cpu size={14} /> {c.usage.jsCalls} 次 JS
          </span>
          <span>
            <Database size={14} /> {c.usage.memoryOps} 次记忆
          </span>
          <span>
            <FolderTree size={14} /> {c.usage.vfsOps} 次文件
          </span>
          <span>
            <Clock size={14} /> {c.elapsedSeconds.toFixed(2)}s
          </span>
          {(c.usage.input != null || c.usage.output != null) && (
            <span>
              Token {c.usage.input?.toLocaleString('zh-CN') ?? '未知'} /{' '}
              {c.usage.output?.toLocaleString('zh-CN') ?? '未知'}
              {c.usage.meteredTurns !== undefined && c.usage.meteredTurns < c.usage.turns && (
                <>
                  （完整计量 {c.usage.meteredTurns}/{c.usage.turns} 轮）
                </>
              )}
            </span>
          )}
        </div>
      </div>

      {c.error && (
        <div className="wh-alert bad" role="alert">
          {c.error}
        </div>
      )}
      {c.gradingError && (
        <div className="wh-alert bad" role="alert">
          判分失败：{c.gradingError}
        </div>
      )}

      {c.grade && (
        <div className={'wh-grade-banner ' + (c.grade.passed ? 'ok' : 'warn')}>
          <div className="wh-grade-head">
            {c.grade.passed ? <CheckCircle2 size={16} /> : <XCircle size={16} />}
            <strong>{c.grade.summary}</strong>
          </div>
          {c.grade.checks.length > 0 && (
            <div className="wh-check-list">
              {c.grade.checks.map((chk, idx) => (
                <div key={idx} className={'wh-check-item ' + (chk.passed ? 'ok' : 'bad')}>
                  {chk.passed ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
                  <span>
                    <b>{chk.name}</b>
                    {chk.detail ? `：${chk.detail}` : ''}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="wh-trace-grid">
        <section className="wh-timeline" aria-label="解题轨迹时间线">
          <div className="wh-section-head">
            <h4>执行轨迹（点击轮次同步右侧状态）</h4>
            <small>{c.turns.length} 轮</small>
          </div>
          {!c.turns.length && <p className="wh-muted">尚未产生轮次数据…</p>}
          {c.turns.map((turn) => {
            const isSelected = activeTurn?.index === turn.index
            const showReason = openReasoning[turn.index] ?? true
            return (
              <article
                key={turn.index}
                className={'wh-turn ' + (isSelected ? 'selected' : '')}
                onClick={() => setSelectedTurnIdx(turn.index)}
              >
                <div className="wh-turn-head">
                  <div className="wh-turn-id">
                    <span className="wh-turn-num">#{turn.index}</span>
                    <span className={'wh-pill ' + (turn.status === 'error' ? 'bad' : '')}>
                      {turn.status === 'tool_calls'
                        ? `工具调用 ×${turn.toolCalls.length}`
                        : turn.status === 'final'
                          ? '最终输出'
                          : '异常'}
                    </span>
                    {turn.toolCalls.length > 1 && <span className="wh-pill accent">有序批次</span>}
                  </div>
                  <small className="wh-muted">
                    {turn.durationMs}ms
                    {turn.attempt.input != null
                      ? ` · ${turn.attempt.input}/${turn.attempt.output ?? '未知'} tok`
                      : ''}
                  </small>
                </div>

                {turn.availableTools && (
                  <details>
                    <summary>
                      {turn.phase && `阶段 ${turn.phase} · `}可用工具（{turn.availableTools.length}
                      ）
                    </summary>
                    <p className="wh-muted">{turn.availableTools.join('、') || '本轮不提供工具'}</p>
                  </details>
                )}

                {turn.reasoning && (
                  <div className="wh-reasoning">
                    <button
                      type="button"
                      className="wh-reason-toggle"
                      onClick={(e) => {
                        e.stopPropagation()
                        setOpenReasoning((prev) => ({ ...prev, [turn.index]: !showReason }))
                      }}
                    >
                      {showReason ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                      <Sparkles size={13} />
                      <span>思考过程（Reasoning）</span>
                    </button>
                    {showReason && <pre className="wh-pre soft">{turn.reasoning}</pre>}
                  </div>
                )}

                {turn.content && (
                  <div className="wh-turn-content">
                    <pre className="wh-pre">{turn.content}</pre>
                  </div>
                )}

                {turn.error && <div className="wh-alert bad">{turn.error}</div>}

                {turn.toolCalls.length > 0 && (
                  <div className="wh-calls">
                    {turn.toolCalls.map((tc) => (
                      <div
                        key={tc.id}
                        className={'wh-call ' + (tc.skipped ? 'warn' : tc.ok ? 'ok' : 'bad')}
                      >
                        <div className="wh-call-head">
                          <code>{tc.name}</code>
                          <span
                            className={'wh-badge ' + (tc.skipped ? 'warn' : tc.ok ? 'ok' : 'bad')}
                          >
                            {tc.skipped ? '已跳过' : tc.ok ? 'OK' : tc.errorCode || 'ERR'}
                          </span>
                          <small className="wh-muted">{tc.durationMs}ms</small>
                        </div>
                        <details>
                          <summary>参数与返回</summary>
                          <div className="wh-call-io">
                            <div>
                              <small className="wh-muted">参数</small>
                              <pre className="wh-pre code">
                                {formatJson(tc.parsedArgs ?? tc.arguments, 1000)}
                              </pre>
                            </div>
                            <div>
                              <small className="wh-muted">
                                {tc.skipped ? '跳过原因' : tc.ok ? '返回值' : '错误'}
                              </small>
                              <pre className="wh-pre code">
                                {tc.error ?? formatJson(tc.output, 1200)}
                              </pre>
                            </div>
                          </div>
                        </details>
                        {tc.memoryDeltas && tc.memoryDeltas.length > 0 && (
                          <div className="wh-deltas">
                            {tc.memoryDeltas.map((d, i) => (
                              <span key={i} className="wh-delta memo">
                                <Database size={12} />
                                {d.source === 'js' ? 'JS→记忆 ' : '记忆 '}
                                {d.op} <code>{d.key}</code>
                              </span>
                            ))}
                          </div>
                        )}
                        {tc.vfsDeltas && tc.vfsDeltas.length > 0 && (
                          <div className="wh-deltas">
                            {tc.vfsDeltas.map((d, i) => (
                              <span key={i} className="wh-delta vfs">
                                <FileCode2 size={12} />
                                VFS {d.op} <code>{d.path}</code>
                                {d.afterSize != null ? ` (${d.afterSize}B)` : ''}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </article>
            )
          })}
        </section>

        <aside className="wh-inspector" aria-label="状态快照检查器">
          <div className="wh-inspector-tabs" role="tablist">
            {(
              [
                ['memory', `记忆 (${memoryEntries.length})`, Database],
                ['facts', `事实表 (${visibleFacts.length})`, ListChecks],
                ['vfs', `工作区文件 (${vfsEntries.length})`, FolderTree],
                ['grade', '提交详情', CheckCircle2],
              ] as const
            ).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={inspectorTab === key}
                className={inspectorTab === key ? 'active' : ''}
                onClick={() => setInspectorTab(key)}
              >
                <Icon size={14} />
                <span>{label}</span>
              </button>
            ))}
          </div>

          <div className="wh-inspector-body">
            {activeTurn && (inspectorTab === 'memory' || inspectorTab === 'facts') && (
              <div className="wh-snap-note">
                当前快照：第 <b>#{activeTurn.index}</b> 轮结束时
              </div>
            )}
            {(inspectorTab === 'vfs' || inspectorTab === 'grade') && (
              <div className="wh-snap-note">显示本题最新状态，选择轮次不会回退此视图。</div>
            )}

            {inspectorTab === 'memory' &&
              (memoryEntries.length ? (
                <div className="wh-kv-list">
                  {memoryEntries.map(([k, v]) => (
                    <div key={k} className="wh-kv-card">
                      <div className="wh-kv-key">
                        <code>{k}</code>
                      </div>
                      <pre className="wh-pre code">{formatJson(v, 1400)}</pre>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="wh-muted">该轮次暂无键值记忆。</p>
              ))}

            {inspectorTab === 'facts' &&
              (visibleFacts.length ? (
                <div className="wh-kv-list">
                  {visibleFacts.map((f) => (
                    <div key={f.id} className="wh-kv-card">
                      <div className="wh-kv-key">
                        <b>#{f.id}</b> <code>{f.tool}</code>
                        <small className="wh-muted">
                          轮次 #{f.turn} · {f.atMs}ms
                        </small>
                      </div>
                      <pre className="wh-pre code">
                        {formatJson({ input: f.input, output: f.output }, 900)}
                      </pre>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="wh-muted">尚未记录只读事实条目。</p>
              ))}

            {inspectorTab === 'vfs' &&
              (vfsEntries.length ? (
                <div className="wh-vfs-view">
                  <div className="wh-vfs-list">
                    {vfsEntries.map(([path, file]) => (
                      <button
                        key={path}
                        type="button"
                        className={'wh-vfs-item ' + (currentFilePath === path ? 'active' : '')}
                        onClick={() => setSelectedFile(path)}
                      >
                        {file.readonly ? <Lock size={13} /> : <FileCode2 size={13} />}
                        <span>{path}</span>
                        <small>{file.readonly ? '只读' : '可写'}</small>
                      </button>
                    ))}
                  </div>
                  {currentFilePath && c.vfs[currentFilePath] && (
                    <div className="wh-vfs-content">
                      <div className="wh-vfs-meta">
                        <code>{currentFilePath}</code>
                        <span>{c.vfs[currentFilePath].readonly ? '只读素材' : '工作区文件'}</span>
                      </div>
                      <pre className="wh-pre code">{c.vfs[currentFilePath].content}</pre>
                    </div>
                  )}
                </div>
              ) : (
                <p className="wh-muted">当前场景未挂载虚拟文件系统文件。</p>
              ))}

            {inspectorTab === 'grade' && (
              <div className="wh-kv-list">
                {c.submission !== undefined && (
                  <div className="wh-kv-card">
                    <div className="wh-kv-key">
                      <b>提交答案</b>
                    </div>
                    <pre className="wh-pre code">{formatJson(c.submission, 2400)}</pre>
                  </div>
                )}
                {c.recoveredEnvironment && (
                  <details className="wh-kv-card">
                    <summary>超时恢复时用于判分的暂存快照</summary>
                    <p className="wh-muted">
                      工作区面板保留运行结束时的文件。判分使用下方暂存时的版本。
                    </p>
                    <pre className="wh-pre code">{formatJson(c.recoveredEnvironment, 10000)}</pre>
                  </details>
                )}
                {c.checkpoints?.map((checkpoint, index) => (
                  <div className="wh-kv-card" key={index}>
                    <div className="wh-kv-key">
                      <b>
                        暂存 #{checkpoint.turn} · {checkpoint.atMs}ms
                      </b>
                      <span className={'wh-badge ' + (checkpoint.valid ? 'ok' : 'bad')}>
                        {checkpoint.valid ? '有效' : '无效'}
                      </span>
                    </div>
                    {checkpoint.error && <small>{checkpoint.error}</small>}
                    <pre className="wh-pre code">{formatJson(checkpoint.answer, 2400)}</pre>
                  </div>
                ))}
                {!c.checkpoints?.length && c.checkpoint && (
                  <div className="wh-kv-card">
                    <div className="wh-kv-key">
                      <b>最后暂存（checkpoint）</b>
                    </div>
                    <pre className="wh-pre code">{c.checkpoint}</pre>
                  </div>
                )}
                {c.finalText && (
                  <div className="wh-kv-card">
                    <div className="wh-kv-key">
                      <b>最终文本输出</b>
                    </div>
                    <pre className="wh-pre code">{c.finalText}</pre>
                  </div>
                )}
                {c.contentHash && (
                  <div className="wh-snap-note">
                    题目内容指纹：<code>{c.contentHash}</code>
                  </div>
                )}
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  )
}

export default function TraceViewer({
  run,
  running = false,
}: {
  run: HarnessRunRecord
  running?: boolean
}) {
  const [caseId, setCaseId] = useState(run.cases[0]?.caseId || '')
  const activeCase = run.cases.find((c) => c.caseId === caseId) ?? run.cases[0]

  return (
    <div className="wh-trace-wrap">
      <div className="wh-run-summary">
        <div>
          <h3>{run.name}</h3>
          <div className="wh-run-tags">
            <span className="wh-pill accent">
              {run.manifest.tier === 'custom' ? '自定义' : run.manifest.tier}
            </span>
            <span className="wh-pill">每轮最多 {run.budgets.maxToolCallsPerTurn} 次调用</span>
            <span className="wh-pill">
              {run.mode === 'demo' ? '离线演示' : `${run.model} (${run.api})`}
            </span>
            <span className="wh-pill">指纹 {run.harnessFingerprint.slice(0, 8)}</span>
            {run.mergedFrom?.length ? (
              <span className="wh-pill accent">合并自 {run.mergedFrom.length} 份记录</span>
            ) : null}
          </div>
        </div>
        <div className="wh-score-box">
          <b>
            {run.score} / {run.maxScore || 100}
          </b>
          <small>
            通过 {run.passedCases}/{run.cases.length} 题
          </small>
        </div>
      </div>

      {run.config && (
        <details>
          <summary>本次运行的 Harness 配置</summary>
          <pre className="wh-pre code">{formatJson(run.config, 6000)}</pre>
        </details>
      )}
      {run.cases.length > 1 && (
        <div className="wh-case-tabs">
          {run.cases.map((c) => (
            <button
              key={c.caseId}
              type="button"
              className={activeCase?.caseId === c.caseId ? 'active' : ''}
              onClick={() => setCaseId(c.caseId)}
            >
              {c.title}
              <span>{c.grade ? `${c.grade.score}分` : c.state}</span>
            </button>
          ))}
        </div>
      )}

      {activeCase ? (
        <CaseTraceView key={run.id + ':' + activeCase.caseId} c={activeCase} running={running} />
      ) : (
        <p className="wh-muted">{running ? '正在初始化运行环境…' : '本次运行未产生题目记录。'}</p>
      )}
    </div>
  )
}
