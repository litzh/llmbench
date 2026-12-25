import { useState } from 'react'
import type { HarnessRunRecord } from '../../../../packages/engine/harness/index.ts'
import { inferPreset } from '../../../../packages/engine/harness/index.ts'
import { presetFromRun } from '../../lib/harnessPresets'
import { ConfigDiff } from './HarnessPresets'

export const runModes = { demo: '离线演示', manual: '手动调试', live: '真实模型' }

function configOf(record: HarnessRunRecord) {
  try {
    return presetFromRun(record).config
  } catch {
    return null
  }
}

export default function RunComparison({
  runs,
  onClose,
}: {
  runs: [HarnessRunRecord, HarnessRunRecord]
  onClose: () => void
}) {
  const byMessage = runs.some((r) => r.chat)
  const cases = new Map(
    runs.flatMap((run) =>
      run.cases.map(
        (c, i) =>
          [byMessage ? String(i + 1) : c.caseId, byMessage ? '按顺序对照' : c.title] as const,
      ),
    ),
  )
  const inBoth = [...cases.keys()].find((id) =>
    runs.every((run) => run.cases.some((c) => c.caseId === id)),
  )
  const [caseId, setCaseId] = useState(
    byMessage ? '1' : (inBoth ?? runs[0].cases[0]?.caseId ?? runs[1].cases[0]?.caseId ?? ''),
  )
  const [phase, setPhase] = useState('')
  const [turn, setTurn] = useState('')
  const selected = runs.map((run) =>
    byMessage ? run.cases[Number(caseId) - 1] : run.cases.find((c) => c.caseId === caseId),
  )
  const turns = selected.flatMap((c) => c?.turns ?? [])
  const phases = [...new Set(turns.map((t) => t.phase).filter(Boolean))]
  const indices = [
    ...new Set(turns.filter((t) => !phase || t.phase === phase).map((t) => t.index)),
  ].sort((a, b) => a - b)
  const configs = runs.map((r) => r.chat?.messages[Number(caseId) - 1]?.config ?? configOf(r))
  const [left, right] = configs
  return (
    <section className="panel wh-card">
      <div className="wh-section-head">
        <h3>双记录并排对照</h3>
        <button type="button" onClick={onClose}>
          关闭对照
        </button>
      </div>
      {left && right && <ConfigDiff label="配置对照（左 → 右）" before={left} after={right} />}
      <div className="wh-budget-grid">
        <label>
          <span>{byMessage ? '对照消息序号' : '对照题号'}</span>
          <select
            value={caseId}
            onChange={(e) => {
              setCaseId(e.target.value)
              setPhase('')
              setTurn('')
            }}
          >
            {[...cases].map(([id, title]) => (
              <option key={id} value={id}>
                {id} · {title}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>对照阶段</span>
          <select
            value={phase}
            onChange={(e) => {
              setPhase(e.target.value)
              setTurn('')
            }}
          >
            <option value="">全部阶段</option>
            {phases.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>对照轮次</span>
          <select value={turn} onChange={(e) => setTurn(e.target.value)}>
            <option value="">全部轮次</option>
            {indices.map((n) => (
              <option key={n} value={n}>
                #{n}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="wh-compare-grid">
        {runs.map((r, index) => {
          const c = selected[index]
          const message = r.chat?.messages[Number(caseId) - 1]
          const tier = message ? inferPreset(message.config) : r.manifest.tier
          const filtered = c?.turns.filter(
            (t) => (!phase || phase === t.phase) && (!turn || Number(turn) === t.index),
          )
          return (
            <div key={r.id} className="wh-compare-col">
              <h4>{r.name}</h4>
              <small className="wh-muted">
                {runModes[r.mode]} · {message?.options.model ?? r.model} · {r.scenarioTitle}
              </small>
              <div className="wh-run-tags">
                <span className="wh-pill accent">{tier === 'custom' ? '自定义' : tier}</span>
                <span className="wh-pill">
                  每轮最多调用数 {(message?.config.limits ?? r.budgets).maxToolCallsPerTurn}
                </span>
                {!r.chat && (
                  <span className="wh-pill">
                    总分 {r.score}/{r.maxScore || '—'}
                  </span>
                )}
              </div>
              {!c ? (
                <p className="wh-muted">此记录中没有对应内容。</p>
              ) : (
                <>
                  <ul className="wh-compare-stats">
                    <li>
                      <span>{c.title}</span>
                      {!r.chat && (
                        <b>{c.grade ? c.grade.score + '/' + c.grade.maxScore : '未判分'}</b>
                      )}
                    </li>
                    <li>
                      <span>终止原因</span>
                      <b>{c.termination ?? c.state}</b>
                    </li>
                    <li>
                      <span>轮次 / 工具调用</span>
                      <b>
                        {c.usage.turns} 轮 / {c.usage.toolCalls} 次
                      </b>
                    </li>
                    <li>
                      <span>JS / 记忆 / 文件</span>
                      <b>
                        {c.usage.jsCalls} / {c.usage.memoryOps} / {c.usage.vfsOps}
                      </b>
                    </li>
                  </ul>
                  {r.chat && c.finalText && <pre className="wh-pre">{c.finalText}</pre>}
                  <div className="wh-compare-turns">
                    {!filtered?.length && <small className="wh-muted">没有匹配的轮次。</small>}
                    {filtered?.map((t) => (
                      <details key={t.index}>
                        <summary className="wh-mini-turn">
                          <b>
                            #{t.index} {t.phase}
                          </b>
                          <span>
                            {t.toolCalls.length
                              ? t.toolCalls.map((tc) => tc.name).join(', ')
                              : t.status}
                          </span>
                          <small>{t.durationMs}ms</small>
                        </summary>
                        <pre className="wh-pre">
                          {JSON.stringify(
                            { content: t.content, error: t.error, calls: t.toolCalls },
                            null,
                            2,
                          )}
                        </pre>
                      </details>
                    ))}
                  </div>
                </>
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}
