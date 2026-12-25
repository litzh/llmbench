import { useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react'
import type { ToolDefinition } from '../../../../packages/engine/chat.ts'
import type {
  HarnessConfig,
  HarnessScenario,
  ManualDecision,
  ManualView,
  TaskContent,
} from '../../../../packages/engine/harness/index.ts'

interface PendingInput {
  view: ManualView
  submit: (decision: ManualDecision) => void
}

export function useManualDriver() {
  const [pending, setPending] = useState<PendingInput | null>(null)
  function manual(view: ManualView, signal: AbortSignal) {
    return new Promise<ManualDecision>((resolve, reject) => {
      signal.throwIfAborted()
      const input: PendingInput = {
        view,
        submit: (decision) => {
          signal.removeEventListener('abort', cancel)
          clear()
          resolve(decision)
        },
      }
      function clear() {
        setPending((value) => (value === input ? null : value))
      }
      function cancel() {
        clear()
        reject(signal.reason)
      }
      signal.addEventListener('abort', cancel, { once: true })
      setPending(input)
    })
  }
  return { pending, manual }
}

export function Content({ parts }: { parts: TaskContent[] }) {
  return parts.map((part, index) =>
    part.type === 'image' ? (
      <img
        key={index}
        alt={'题面图片 ' + (index + 1)}
        src={'data:' + part.mimeType + ';base64,' + part.data}
      />
    ) : (
      <pre key={index} className="wh-pre">
        {part.type === 'text' ? part.text : JSON.stringify(part.value, null, 2)}
      </pre>
    ),
  )
}

export function TaskPreview({
  scenario,
  capabilities,
  expanded,
}: {
  scenario: HarnessScenario
  capabilities: HarnessConfig['capabilities']
  expanded?: boolean
}) {
  const tasks = useMemo(
    () =>
      scenario.cases.map((task) => {
        try {
          const { input, phase } = task.createSession({ ...capabilities })
          return {
            ...task,
            content: [...input.content, ...(phase.material ?? [])],
            assets: input.assets,
          }
        } catch {
          return { ...task, content: [], assets: undefined }
        }
      }),
    [scenario, capabilities],
  )
  return (
    <details className="wh-advanced wh-task-preview" open={expanded}>
      <summary>查看题面 · {tasks.map((t) => t.id).join('、')}</summary>
      {tasks.map((task) => (
        <div key={task.id}>
          <h4>{task.title}</h4>
          <Content parts={task.content} />
          {!task.content.length && <small>当前配置无法预览题面。</small>}
          {task.assets?.map((asset) => (
            <details key={asset.name}>
              <summary>
                {asset.name} ·{' '}
                {[asset.model && '模型', asset.javascript && '脚本'].filter(Boolean).join('、')}可读
              </summary>
              <pre className="wh-pre">{asset.content}</pre>
            </details>
          ))}
        </div>
      ))}
    </details>
  )
}

// Seed only required fields. Full argument validation belongs to the executor so that
// intentional mistakes can exercise the same rejection paths as model calls.
function example(schema: unknown): unknown {
  if (!schema || typeof schema !== 'object') return null
  const s = schema as Record<string, unknown>
  if ('const' in s) return s.const
  if (Array.isArray(s.enum)) return s.enum[0]
  if (Array.isArray(s.anyOf)) return example(s.anyOf[0])
  if (s.type === 'array')
    return typeof s.minItems === 'number' && s.minItems > 0 && s.minItems <= 24
      ? Array.from({ length: s.minItems }, () => example(s.items))
      : []
  if (s.type === 'string') return ''
  if (s.type === 'boolean') return false
  if (s.type === 'integer' || s.type === 'number') return s.minimum ?? 0
  if (s.type === 'object') {
    const properties = s.properties as Record<string, unknown> | undefined
    const keys = Array.isArray(s.required) ? s.required : []
    return Object.fromEntries(keys.map((key) => [key, example(properties?.[key])]))
  }
  return null
}

function makeCall(tool: ToolDefinition) {
  return { name: tool.name, args: JSON.stringify(example(tool.parameters) ?? {}, null, 2) }
}

export default function ManualDriver({ view, submit }: PendingInput) {
  const { budget, context, environment } = view
  const { tools, snapshot } = context
  const canText = view.mode === 'text' || view.mode === 'auto'
  const canCall = tools.length > 0 && view.maxCalls > 0
  const [calls, setCalls] = useState(() => (canCall ? [makeCall(tools[0])] : []))
  const [textMode, setTextMode] = useState(!canCall)
  const [text, setText] = useState('')
  const [error, setError] = useState('')

  function move(index: number, delta: number) {
    const next = [...calls]
    const [call] = next.splice(index, 1)
    next.splice(index + delta, 0, call)
    setCalls(next)
    setError('')
  }

  function execute() {
    if (textMode) {
      if (canText && text.trim()) submit({ text })
      return
    }
    const batch = []
    for (const [index, call] of calls.entries()) {
      let args
      try {
        args = JSON.parse(call.args)
      } catch {}
      if (!args || typeof args !== 'object' || Array.isArray(args)) {
        setError('第 ' + (index + 1) + ' 个调用的参数必须是合法的 JSON 对象。')
        return
      }
      batch.push({ name: call.name, arguments: args })
    }
    if (batch.length) submit({ calls: batch })
  }

  return (
    <section className="panel wh-card wh-manual" aria-label="手动调试输入">
      <div className="wh-section-head">
        <h3>
          第 {view.turn} 轮 · {view.title}
        </h3>
        <span className="wh-pill accent">{view.phase} · 等待输入</span>
      </div>
      <div className="wh-tags">
        <span className="wh-tag">剩余 {(budget.remainingMs / 1000).toFixed(1)} 秒</span>
        <span className="wh-tag">后续 {budget.remainingTurns} 轮</span>
        <span className="wh-tag">工具余量 {budget.remainingCalls}</span>
        <span className="wh-tag">JS 余量 {budget.remainingJsCalls}</span>
        <span className="wh-tag">本轮最多调用 {view.maxCalls} 次</span>
      </div>
      <details className="wh-advanced">
        <summary>
          当前上下文 · {snapshot.inputBytes} 字节 · 保留轮次{' '}
          {snapshot.includedTurns.join('、') || '无'}
        </summary>
        <pre className="wh-pre">{snapshot.systemPrompt}</pre>
        <Content parts={context.content} />
        <pre className="wh-pre code">
          {JSON.stringify(
            {
              memory: context.memory,
              history: context.history,
              summary: snapshot.summary,
              tools,
              sections: snapshot.sections,
              exclusions: snapshot.exclusions,
            },
            null,
            2,
          )}
        </pre>
      </details>
      <details className="wh-advanced">
        <summary>
          轮初环境 · 记忆 {Object.keys(environment.memory).length} · 事实 {environment.facts.length}{' '}
          · 文件 {Object.keys(environment.vfs).length}
        </summary>
        <pre className="wh-pre code">{JSON.stringify({ budget, ...environment }, null, 2)}</pre>
      </details>
      <div className="wh-mode-switch" role="group" aria-label="手动输入方式">
        {canCall && (
          <button
            type="button"
            className={!textMode ? 'active' : ''}
            aria-pressed={!textMode}
            onClick={() => {
              setTextMode(false)
              setError('')
            }}
          >
            工具批次
          </button>
        )}
        {canText && (
          <button
            type="button"
            className={textMode ? 'active' : ''}
            aria-pressed={textMode}
            onClick={() => {
              setTextMode(true)
              setError('')
            }}
          >
            最终文本
          </button>
        )}
      </div>
      {textMode ? (
        <label className="wh-manual-field">
          <span>最终答案</span>
          <textarea
            placeholder="按题面要求填写完整答案"
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={6}
          />
        </label>
      ) : (
        <>
          {calls.map((call, index) => {
            const tool = tools.find((t) => t.name === call.name)!
            function replace(value: typeof call) {
              setError('')
              setCalls(calls.map((c, i) => (i === index ? value : c)))
            }
            return (
              <div className="wh-manual-call" key={index}>
                <div className="wh-launch-row">
                  <b>#{index + 1}</b>
                  <select
                    aria-label={'工具 ' + (index + 1)}
                    value={call.name}
                    onChange={(e) =>
                      replace(makeCall(tools.find((t) => t.name === e.target.value)!))
                    }
                  >
                    {tools.map((t) => (
                      <option key={t.name} value={t.name}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="square"
                    disabled={!index}
                    aria-label={'上移调用 ' + (index + 1)}
                    onClick={() => move(index, -1)}
                  >
                    <ArrowUp size={15} />
                  </button>
                  <button
                    type="button"
                    className="square"
                    disabled={index === calls.length - 1}
                    aria-label={'下移调用 ' + (index + 1)}
                    onClick={() => move(index, 1)}
                  >
                    <ArrowDown size={15} />
                  </button>
                  <button
                    type="button"
                    className="square"
                    disabled={calls.length === 1}
                    aria-label={'移除调用 ' + (index + 1)}
                    onClick={() => {
                      setCalls(calls.filter((_, i) => i !== index))
                      setError('')
                    }}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
                <details>
                  <summary>{tool.description} · 参数结构</summary>
                  <pre className="wh-pre code">{JSON.stringify(tool.parameters, null, 2)}</pre>
                </details>
                <textarea
                  rows={4}
                  aria-label={'调用参数 ' + (index + 1)}
                  spellCheck={false}
                  value={call.args}
                  onChange={(e) => replace({ ...call, args: e.target.value })}
                />
              </div>
            )
          })}
        </>
      )}
      {error && (
        <div className="wh-alert bad" role="alert">
          {error}
        </div>
      )}
      <div className="wh-launch-row">
        {!textMode && (
          <button
            type="button"
            disabled={calls.length >= view.maxCalls}
            onClick={() => setCalls([...calls, makeCall(tools[0])])}
          >
            <Plus size={14} />
            添加调用
          </button>
        )}
        <button
          type="button"
          className="primary"
          disabled={textMode ? !canText || !text.trim() : !calls.length}
          onClick={execute}
        >
          {textMode ? '提交最终文本' : '执行本轮'}
        </button>
      </div>
    </section>
  )
}
