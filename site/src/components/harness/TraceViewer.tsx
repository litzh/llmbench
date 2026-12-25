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
  TurnTrace,
} from '../../../../packages/engine/harness/types.ts'

function formatJson(val: unknown, maxLen = 1800): string {
  try {
    const s = typeof val === 'string' ? val : JSON.stringify(val, null, 2)
    if (!s) return ''
    return s.length > maxLen ? s.slice(0, maxLen) + '\n…（已截断显示）' : s
  } catch {
    return String(val)
  }
}

function CaseTraceView({ c }: { c: HarnessCaseRun }) {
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
  const visibleFacts = activeTurn
    ? c.facts.filter((f) => f.turn <= activeTurn.index)
    : c.facts
  const vfsEntries = Object.entries(c.vfs)
  const currentFilePath =
    selectedFile && c.vfs[selectedFile] ? selectedFile : vfsEntries[0]?.[0] || ''

  return (
    <div className="wh-case">
      <div className="wh-case-bar">
        <div className="wh-case-title">
          <strong>{c.title}</strong>
          <span className={'wh-badge ' + (c.grade?.passed ? 'ok' : c.state === 'running' ? 'run' : 'warn')}>
            {c.state === 'running'
              ? '运行中…'
              : c.grade
                ? `${c.grade.score}/${c.grade.maxScore}`
                : c.state}
          </span>
          <span className="wh-pill">阶段：{c.phase}</span>
        </div>
        <div className="wh-case-metrics">
          <span>
            <Layers size={14} /> {c.usage.turns} 轮
          </span>
          <span>
            <Terminal size={14} /> {c.usage.toolCalls} 次工具
          </span>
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
          {c.usage.input != null && (
            <span>
              Token {c.usage.input.toLocaleString('zh-CN')} / {(c.usage.output ?? 0).toLocaleString('zh-CN')}
            </span>
          )}
        </div>
      </div>

      {c.error && (
        <div className="wh-alert bad" role="alert">
          {c.error}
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
                    {turn.toolCalls.length > 1 && (
                      <span className="wh-pill accent">并发批次</span>
                    )}
                  </div>
                  <small className="wh-muted">
                    {turn.durationMs}ms
                    {turn.attempt.input != null
                      ? ` · ${turn.attempt.input}/${turn.attempt.output ?? 0} tok`
                      : ''}
                  </small>
                </div>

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
                      <div key={tc.id} className={'wh-call ' + (tc.ok ? 'ok' : 'bad')}>
                        <div className="wh-call-head">
                          <code>{tc.name}</code>
                          <span className={'wh-badge ' + (tc.ok ? 'ok' : 'bad')}>
                            {tc.ok ? 'OK' : 'ERR'}
                          </span>
                          <small className="wh-muted">{tc.durationMs}ms</small>
                        </div>
                        <details>
                          <summary>参数与返回</summary>
                          <div className="wh-call-io">
                            <div>
                              <small className="wh-muted">Arguments</small>
                              <pre className="wh-pre code">
                                {formatJson(tc.parsedArgs ?? tc.arguments, 1000)}
                              </pre>
                            </div>
                            <div>
                              <small className="wh-muted">{tc.ok ? 'Result' : 'Error'}</small>
                              <pre className="wh-pre code">
                                {tc.ok ? formatJson(tc.output, 1200) : tc.error}
                              </pre>
                            </div>
                          </div>
                        </details>
                        {tc.memoryDeltas && tc.memoryDeltas.length > 0 && (
                          <div className="wh-deltas">
                            {tc.memoryDeltas.map((d, i) => (
                              <span key={i} className="wh-delta memo">
                                <Database size={12} />
                                {d.source === 'js' ? 'JS→L2 ' : 'L2 '}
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
                ['memory', `L2 记忆 (${memoryEntries.length})`, Database],
                ['facts', `事实表 (${visibleFacts.length})`, ListChecks],
                ['vfs', `L4 文件 (${vfsEntries.length})`, FolderTree],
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
            {activeTurn && (
              <div className="wh-snap-note">
                当前快照：第 <b>#{activeTurn.index}</b> 轮结束时
              </div>
            )}

            {inspectorTab === 'memory' && (
              memoryEntries.length ? (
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
                <p className="wh-muted">该轮次暂无 L2 结构化键值记录。</p>
              )
            )}

            {inspectorTab === 'facts' && (
              visibleFacts.length ? (
                <div className="wh-kv-list">
                  {visibleFacts.map((f) => (
                    <div key={f.id} className="wh-kv-card">
                      <div className="wh-kv-key">
                        <b>#{f.id}</b> <code>{f.tool}</code>
                        <small className="wh-muted">轮次 #{f.turn} · {f.atMs}ms</small>
                      </div>
                      <pre className="wh-pre code">
                        {formatJson({ input: f.input, output: f.output }, 900)}
                      </pre>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="wh-muted">尚未记录只读事实条目。</p>
              )
            )}

            {inspectorTab === 'vfs' && (
              vfsEntries.length ? (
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
              )
            )}

            {inspectorTab === 'grade' && (
              <div className="wh-kv-list">
                {c.submission !== undefined && (
                  <div className="wh-kv-card">
                    <div className="wh-kv-key">
                      <b>正式提交（submit）</b>
                    </div>
                    <pre className="wh-pre code">{formatJson(c.submission, 2400)}</pre>
                  </div>
                )}
                {c.checkpoint && (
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

export default function TraceViewer({ run }: { run: HarnessRunRecord }) {
  const [caseId, setCaseId] = useState(run.cases[0]?.caseId || '')
  const activeCase = run.cases.find((c) => c.caseId === caseId) ?? run.cases[0]

  return (
    <div className="wh-trace-wrap">
      <div className="wh-run-summary">
        <div>
          <h3>{run.name}</h3>
          <div className="wh-run-tags">
            <span className="wh-pill accent">{run.manifest.tier}</span>
            <span className="wh-pill">并发上限 {run.budgets.maxToolCallsPerTurn}</span>
            <span className="wh-pill">{run.mode === 'demo' ? '离线演示' : `${run.model} (${run.api})`}</span>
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
        <CaseTraceView key={run.id + ':' + activeCase.caseId} c={activeCase} />
      ) : (
        <p className="wh-muted">正在初始化运行环境…</p>
      )}
    </div>
  )
}
