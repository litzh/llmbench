import { useState, type SubmitEvent } from 'react'
import { Check, FileText } from 'lucide-react'
import type { SessionView } from '@llmbench/local/store'
import { request } from './api'

const toStr = (v?: number | string) => (v === undefined || v === null ? '' : String(v))

export function MetricsFormCard({
  s,
  refresh,
  notify,
}: {
  s: SessionView
  refresh: () => void
  notify: (info: string) => void
}) {
  const [open, setOpen] = useState(!s.model)
  const [model, setModel] = useState(s.model ?? '')
  const [effort, setEffort] = useState(s.effort ?? '')
  const [tool, setTool] = useState(s.tool ?? '')
  const [humanInterventions, setHumanInterventions] = useState(
    toStr(s.execution?.human_interventions),
  )
  const [turns, setTurns] = useState(toStr(s.execution?.turns))
  const [modelSeconds, setModelSeconds] = useState(toStr(s.usage?.model_seconds))
  const [elapsedSeconds, setElapsedSeconds] = useState(toStr(s.usage?.elapsed_seconds))
  const [modelCalls, setModelCalls] = useState(toStr(s.usage?.model_calls))
  const [toolCalls, setToolCalls] = useState(toStr(s.usage?.tool_calls))
  const [inputTokens, setInputTokens] = useState(toStr(s.usage?.input_tokens))
  const [cachedTokens, setCachedTokens] = useState(toStr(s.usage?.cached_input_tokens))
  const [cacheWriteTokens, setCacheWriteTokens] = useState(toStr(s.usage?.cache_write_tokens))
  const [outputTokens, setOutputTokens] = useState(toStr(s.usage?.output_tokens))
  const [reasoningTokens, setReasoningTokens] = useState(toStr(s.usage?.reasoning_tokens))
  const [totalTokens, setTotalTokens] = useState(toStr(s.usage?.total_tokens))
  const [costUsd, setCostUsd] = useState(toStr(s.usage?.cost_usd))
  const [note, setNote] = useState(s.usage?.note ?? '')
  const [saving, setSaving] = useState(false)

  async function save(e: SubmitEvent) {
    e.preventDefault()
    setSaving(true)
    try {
      const usage: Record<string, number | string> = {}
      const addNum = (key: string, val: string) => {
        if (val.trim() !== '') usage[key] = Number(val)
      }
      addNum('model_seconds', modelSeconds)
      addNum('elapsed_seconds', elapsedSeconds)
      addNum('model_calls', modelCalls)
      addNum('tool_calls', toolCalls)
      addNum('input_tokens', inputTokens)
      addNum('cached_input_tokens', cachedTokens)
      addNum('cache_write_tokens', cacheWriteTokens)
      addNum('output_tokens', outputTokens)
      addNum('reasoning_tokens', reasoningTokens)
      addNum('total_tokens', totalTokens)
      addNum('cost_usd', costUsd)
      if (note.trim()) usage.note = note.trim()

      const execution: Record<string, number> = {}
      if (turns.trim() !== '') execution.turns = Number(turns)
      if (humanInterventions.trim() !== '')
        execution.human_interventions = Number(humanInterventions)

      await request('/' + s.id + '/metadata', {
        model: model.trim() || null,
        effort: effort.trim() || null,
        tool: tool.trim() || null,
        usage: Object.keys(usage).length ? usage : null,
        execution: Object.keys(execution).length ? execution : null,
      })
      notify('已保存测试信息与用量，收录时将自动带入')
      setOpen(false)
      refresh()
    } catch (e) {
      notify((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const savedSummary = [
    s.usage?.model_seconds !== undefined && `模型耗时 ${s.usage.model_seconds}s`,
    s.execution?.human_interventions !== undefined &&
      `人工干预 ${s.execution.human_interventions} 次`,
    s.usage?.total_tokens !== undefined &&
      `总 Token ${s.usage.total_tokens.toLocaleString('zh-CN')}`,
  ].filter(Boolean) as string[]

  return (
    <section className="panel lm-workflow">
      <div className="am-line">
        <div>
          <h2>
            <FileText />
            测试信息与用量记录
          </h2>
          {savedSummary.length > 0 && (
            <div className="lm-chips lm-session-meta">
              {savedSummary.map((item) => (
                <span key={item}>{item}</span>
              ))}
            </div>
          )}
        </div>
        <button className="am-secondary" type="button" onClick={() => setOpen(!open)}>
          {open ? '收起表单' : '填写 / 编辑'}
        </button>
      </div>
      {open && (
        <div className="lm-stage">
          <form className="lm-pub-form" onSubmit={save}>
            <div className="lm-pub-grid">
              <label>
                模型名称
                <input
                  list="registered-models"
                  placeholder="可选，如 claude-4-5-sonnet"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                />
              </label>
              <label>
                思考档位
                <input
                  placeholder="可选，如 high / medium"
                  value={effort}
                  onChange={(e) => setEffort(e.target.value)}
                />
              </label>
              <label>
                Harness / 工具信息
                <input
                  placeholder="可选，如 Claude Code 1.x"
                  value={tool}
                  onChange={(e) => setTool(e.target.value)}
                />
              </label>
              <label>
                用户干预次数
                <input
                  type="number"
                  min={0}
                  step={1}
                  placeholder="不含发题与收尾"
                  value={humanInterventions}
                  onChange={(e) => setHumanInterventions(e.target.value)}
                />
              </label>
              <label>
                模型调用耗时（秒）
                <input
                  type="number"
                  min={0}
                  step="any"
                  placeholder="不含工具耗时"
                  value={modelSeconds}
                  onChange={(e) => setModelSeconds(e.target.value)}
                />
              </label>
              <label>
                总 Token
                <input
                  type="number"
                  min={0}
                  step={1}
                  placeholder="可选"
                  value={totalTokens}
                  onChange={(e) => setTotalTokens(e.target.value)}
                />
              </label>
              <label>
                输入 Token（未命中缓存）
                <input
                  type="number"
                  min={0}
                  step={1}
                  placeholder="可选"
                  value={inputTokens}
                  onChange={(e) => setInputTokens(e.target.value)}
                />
              </label>
              <label>
                缓存命中 Token
                <input
                  type="number"
                  min={0}
                  step={1}
                  placeholder="可选"
                  value={cachedTokens}
                  onChange={(e) => setCachedTokens(e.target.value)}
                />
              </label>
              <label>
                输出 Token（含推理）
                <input
                  type="number"
                  min={0}
                  step={1}
                  placeholder="可选"
                  value={outputTokens}
                  onChange={(e) => setOutputTokens(e.target.value)}
                />
              </label>
            </div>
            <details className="lm-usage-more">
              <summary>更多可选字段（缓存写入、推理 Token、调用次数、总耗时、费用与备注）</summary>
              <div className="lm-pub-grid" style={{ marginTop: 10 }}>
                <label>
                  缓存写入 Token
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={cacheWriteTokens}
                    onChange={(e) => setCacheWriteTokens(e.target.value)}
                  />
                </label>
                <label>
                  其中推理 Token
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={reasoningTokens}
                    onChange={(e) => setReasoningTokens(e.target.value)}
                  />
                </label>
                <label>
                  交互轮数（turns）
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={turns}
                    onChange={(e) => setTurns(e.target.value)}
                  />
                </label>
                <label>
                  模型调用次数
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={modelCalls}
                    onChange={(e) => setModelCalls(e.target.value)}
                  />
                </label>
                <label>
                  工具调用次数
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={toolCalls}
                    onChange={(e) => setToolCalls(e.target.value)}
                  />
                </label>
                <label>
                  端到端总耗时（秒）
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={elapsedSeconds}
                    onChange={(e) => setElapsedSeconds(e.target.value)}
                  />
                </label>
                <label>
                  费用 USD
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={costUsd}
                    onChange={(e) => setCostUsd(e.target.value)}
                  />
                </label>
                <label style={{ gridColumn: 'span 2' }}>
                  统计来源 / 口径备注
                  <input
                    placeholder="可选"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                  />
                </label>
              </div>
            </details>
            <div className="am-actions">
              <button className="am-primary" disabled={saving}>
                <Check />
                {saving ? '保存中…' : '保存到会话记录'}
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  )
}
