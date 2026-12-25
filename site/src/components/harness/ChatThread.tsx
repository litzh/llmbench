import { useEffect, useRef, useState, type RefObject } from 'react'
import {
  ArrowUp,
  ArrowDown,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Copy,
  Database,
  FileText,
  Layers,
  LoaderCircle,
  Paperclip,
  ScanLine,
  Square,
  Terminal,
  X,
  SlidersHorizontal,
  Box,
  FlaskConical,
} from 'lucide-react'
import type {
  HarnessCaseRun,
  HarnessRunRecord,
  TaskContent,
  TurnTrace,
} from '../../../../packages/engine/harness/index.ts'
import { Code, Results, type FocusTurn } from './TraceViewer'
import type { ChatSetup, SettingsTab } from './ChatSettings'
import { historyLabels } from './HarnessConfigPanel'
import { runModes } from './RunComparison'

function inline(text: string) {
  return text
    .split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g)
    .map((part, i) =>
      i % 2 === 0 ? (
        part
      ) : part.startsWith('`') ? (
        <code key={i}>{part.slice(1, -1)}</code>
      ) : (
        <strong key={i}>{part.slice(2, -2)}</strong>
      ),
    )
}

function CopyButton({ text }: { text: string }) {
  const [state, setState] = useState('')
  return (
    <button
      className="ghost"
      title={state || '复制内容'}
      aria-label="复制内容"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text)
          setState('已复制')
        } catch {
          setState('请手动复制')
        }
        setTimeout(() => setState(''), 1600)
      }}
    >
      {state || <Copy size={14} />}
    </button>
  )
}

// Render model output as React children. Keep markup and remote resources inert.
function ReplyText({ text }: { text: string }) {
  return (
    <div className="wh-reply-text">
      {text.split(/^```/m).map((part, i) => {
        if (i % 2) {
          const end = part.indexOf('\n')
          const code = part.slice(end + 1).replace(/\n$/, '')
          return (
            <div className="wh-code-block" key={i}>
              <div className="row">
                {end > 0 ? part.slice(0, end) : '代码'}
                <CopyButton text={code} />
              </div>
              <pre>{code}</pre>
            </div>
          )
        }
        return (
          <div key={i}>
            {part
              .trim()
              .split('\n')
              .map((line, j) => {
                const heading = line.match(/^#{1,6} (.+)/)
                return heading ? (
                  <b className="wh-reply-heading" key={j}>
                    {inline(heading[1])}
                  </b>
                ) : (
                  <span key={j}>
                    {j > 0 ? '\n' : ''}
                    {inline(line.replace(/^[-*] /, '• '))}
                  </span>
                )
              })}
          </div>
        )
      })}
    </div>
  )
}

function Turn({
  turn,
  c,
  inspect,
  selected,
}: {
  turn: TurnTrace
  c: HarnessCaseRun
  inspect: (item: FocusTurn) => void
  selected?: FocusTurn
}) {
  const show = () => inspect({ caseId: c.caseId, turn: turn.index })
  return (
    <div
      className={
        'wh-chat-turn' +
        (selected?.caseId === c.caseId && selected.turn === turn.index ? ' is-focused' : '')
      }
    >
      {turn.reasoning && (
        <details className="wh-thought">
          <summary>思考过程</summary>
          <Code value={turn.reasoning} />
        </details>
      )}
      {turn.content && <ReplyText text={turn.content} />}
      {turn.toolCalls.map((call) => {
        const data = call.parsedArgs as { key?: unknown; path?: unknown } | undefined
        const label = data?.path ?? data?.key
        return (
          <details key={call.id} className="wh-inline-tool">
            <summary
              onClick={(event) => {
                if (
                  matchMedia('(min-width: 1081px)').matches &&
                  !event.currentTarget.parentElement?.hasAttribute('open')
                )
                  show()
              }}
            >
              <ChevronRight size={14} />
              {call.ok ? (
                <Check className="wh-success" size={15} />
              ) : (
                <CircleAlert className="wh-failure" size={15} />
              )}
              <code>{call.name}</code>
              {typeof label === 'string' && <span>{label}</span>}
              <small>{call.skipped ? '跳过' : call.ok ? call.durationMs + ' ms' : '失败'}</small>
            </summary>
            <div className="wh-tool-content">
              <b>调用参数</b>
              <Code value={call.parsedArgs ?? call.arguments} />
              {call.error && <p className="wh-failure">{call.error}</p>}
              {!call.skipped && (
                <>
                  <b>工具返回</b>
                  <Code value={call.output} />
                </>
              )}
              {call.vfsDeltas?.map((d, i) => (
                <span key={i}>
                  文件 · {d.op} {d.path}
                </span>
              ))}
              {call.memoryDeltas?.map((d, i) => (
                <span key={i}>
                  记忆 · {d.op} {d.key}
                </span>
              ))}
            </div>
          </details>
        )
      })}
      <div className="wh-turn-actions">
        <button className="ghost" onClick={show} aria-label={'检查第 ' + turn.index + ' 轮'}>
          <ScanLine size={14} />第 {turn.index} 轮 · {turn.durationMs} ms
        </button>
        {turn.content && <CopyButton text={turn.content} />}
      </div>
    </div>
  )
}

function UserMessage({ content }: { content: TaskContent[] }) {
  return (
    <div className="wh-user-message">
      {content.map((part, i) =>
        part.type === 'image' ? (
          <img
            key={i}
            alt={'用户图片 ' + (i + 1)}
            src={'data:' + part.mimeType + ';base64,' + part.data}
          />
        ) : part.type === 'json' ? (
          <details key={i}>
            <summary>文件内容</summary>
            <Code value={part.value} />
          </details>
        ) : (
          <div key={i}>{part.text}</div>
        ),
      )}
    </div>
  )
}

export function ChatThread({
  run,
  running,
  waiting,
  stream,
  inspect,
  selected,
  scrollRef,
}: {
  run: HarnessRunRecord
  running: boolean
  waiting: boolean
  stream: string
  inspect: (item: FocusTurn) => void
  selected?: FocusTurn
  scrollRef: RefObject<HTMLDivElement | null>
}) {
  const stick = useRef(true)
  const [away, setAway] = useState(false)
  function end() {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }
  useEffect(() => {
    stick.current = true
    end()
  }, [run.id, run.cases.length])
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const observer = new ResizeObserver(() => {
      if (stick.current) end()
    })
    observer.observe(el)
    if (el.firstElementChild) observer.observe(el.firstElementChild)
    return () => observer.disconnect()
  }, [scrollRef])
  useEffect(() => {
    if (stick.current) end()
  }, [stream, run.updated, running, run.cases.at(-1)?.turns.length])
  return (
    <div className="wh-thread-wrap">
      <div
        ref={scrollRef}
        className="wh-transcript"
        onScroll={(e) => {
          const el = e.currentTarget
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 70
          setAway(!stick.current)
        }}
      >
        <div className="wh-thread">
          {run.cases.map((c, i) => {
            const message = run.chat?.messages[i]
            const isLast = i === run.cases.length - 1
            const turns = c.turns
            const collapse = turns.length > 5
            const turn = (t: TurnTrace) => (
              <Turn key={t.index} c={c} turn={t} inspect={inspect} selected={selected} />
            )
            return (
              <section className="wh-exchange" key={c.caseId}>
                {message ? <UserMessage content={message.content} /> : <h3>{c.title}</h3>}
                <div className="wh-agent-line">
                  <span>
                    <Bot size={17} />
                  </span>
                  {message?.options.model ?? (run.mode === 'live' ? run.model : runModes[run.mode])}
                  <small>
                    {new Date(c.startedAt).toLocaleTimeString('zh-CN', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </small>
                </div>
                {collapse && (
                  <details className="wh-earlier">
                    <summary>
                      前 {turns.length - 2} 轮 ·{' '}
                      {turns.slice(0, -2).flatMap((t) => t.toolCalls).length} 次工具调用
                    </summary>
                    {turns.slice(0, -2).map(turn)}
                  </details>
                )}
                {(collapse ? turns.slice(-2) : turns).map(turn)}
                {isLast && running && stream && <ReplyText text={stream} />}
                {(c.error || c.gradingError || c.grade || c.selfTest) && <Results c={c} />}
                {!running && c.state === 'running' && (
                  <p className="wh-alert info">上次执行未完成，已保留确认过的步骤。</p>
                )}
              </section>
            )
          })}
          {running && !waiting && !stream && (
            <div className="wh-working">
              <LoaderCircle size={16} />
              正在处理…
            </div>
          )}
        </div>
      </div>
      {away && (
        <button className="wh-scroll-bottom square" aria-label="回到最新消息" onClick={end}>
          <ArrowDown size={16} />
        </button>
      )}
    </div>
  )
}

type Attachment = { name: string; content: TaskContent }
async function readAttachment(file: File): Promise<Attachment> {
  if (/^image\/(png|jpeg|webp|gif)$/.test(file.type)) {
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result).split(',')[1])
      reader.onerror = () => reject(new Error('读取图片失败。'))
      reader.readAsDataURL(file)
    })
    return { name: file.name, content: { type: 'image', data, mimeType: file.type } }
  }
  const content = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
  if (content.includes('\0')) throw new Error('请选择文本文件或图片。')
  return { name: file.name, content: { type: 'json', value: { filename: file.name, content } } }
}

export function Composer({
  setup,
  empty,
  send,
  stop,
  running,
  settings,
  project,
}: {
  setup: ChatSetup
  empty: boolean
  send: (content: TaskContent[]) => Promise<boolean>
  stop: () => void
  running: boolean
  settings: (tab: SettingsTab) => void
  project: () => void
}) {
  const [text, setText] = useState('')
  const [files, setFiles] = useState<Attachment[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const input = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const replying = useRef(false)
  useEffect(() => {
    if (
      replying.current &&
      !running &&
      document.activeElement === document.body &&
      matchMedia('(pointer:fine)').matches
    )
      input.current?.focus({ preventScroll: true })
    replying.current = running
  }, [running])
  const { capabilities, context } = setup.config
  const tools = [
    capabilities.status,
    capabilities.memory,
    capabilities.javascript,
    capabilities.workspace,
    capabilities.contextControl,
  ].filter(Boolean).length
  useEffect(() => {
    const el = input.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight + 2, 168) + 'px'
  }, [text, empty])
  async function submit() {
    if (running || loading || (!text.trim() && !files.length)) return
    if (!setup.draft.options.model || !setup.draft.base) {
      settings('model')
      return
    }
    const content = files.map((f) => f.content)
    if (text.trim()) content.push({ type: 'text', text })
    if (await send(content)) {
      setText('')
      setFiles([])
      setError('')
    }
  }
  async function attach(list: File[]) {
    if (!list.length) return
    setError('')
    if (list.length + files.length > 6 || list.some((file) => file.size > 5 * 1024 * 1024)) {
      setError('最多添加 6 个附件，每个不超过 5 MiB。')
      return
    }
    setLoading(true)
    try {
      const next = await Promise.all(list.map(readAttachment))
      setFiles((prev) => [...prev, ...next])
    } catch {
      setError('读取失败，请选择 UTF-8 文本或 PNG、JPEG、WebP、GIF 图片。')
    } finally {
      setLoading(false)
    }
  }
  return (
    <div className="wh-composer-area">
      <div className="wh-composer">
        {error && (
          <p className="wh-failure" role="alert">
            {error}
          </p>
        )}
        {files.length > 0 && (
          <div className="wh-attachments">
            {files.map((file, i) => (
              <button
                disabled={running}
                key={i}
                aria-label={'移除 ' + file.name}
                onClick={() => setFiles(files.filter((_, index) => i !== index))}
              >
                {file.content.type === 'image' ? (
                  <img
                    alt=""
                    src={'data:' + file.content.mimeType + ';base64,' + file.content.data}
                  />
                ) : (
                  <FileText size={16} />
                )}
                <span>{file.name}</span>
                <X size={14} />
              </button>
            ))}
          </div>
        )}
        <textarea
          rows={empty ? 2 : 1}
          ref={input}
          aria-label="消息"
          placeholder={running ? '正在等待回复…' : '输入消息，或添加图片和文本文件…'}
          value={text}
          disabled={running}
          onChange={(e) => setText(e.target.value)}
          onPaste={(event) => {
            if (event.clipboardData.files.length) {
              event.preventDefault()
              void attach([...event.clipboardData.files])
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void submit()
            }
          }}
        />
        <div className="wh-composer-tools">
          <input
            hidden
            type="file"
            multiple
            aria-label="添加附件"
            ref={picker}
            accept=".txt,.js,.ts,.csv,.md,.json,.py,.css,.html,image/png,image/jpeg,image/webp,image/gif"
            onChange={(e) => {
              void attach(Array.from(e.target.files ?? []))
              e.target.value = ''
            }}
          />
          <button
            className="ghost square"
            title="添加图片或文本文件"
            aria-label="添加图片或文本文件"
            disabled={loading || running}
            onClick={() => picker.current?.click()}
          >
            <Paperclip size={17} />
          </button>
          <button
            className="ghost wh-model-btn"
            aria-label="选择模型"
            disabled={running}
            onClick={() => settings('model')}
          >
            <Box size={16} />
            <span>{setup.draft.options.model || '选择模型'}</span>
            <ChevronDown size={13} />
          </button>
          <button
            className="ghost"
            title="工具能力"
            aria-label="配置工具"
            disabled={running}
            onClick={() => settings('tools')}
          >
            <SlidersHorizontal size={16} />
            <span>工具组 {tools}</span>
          </button>
          <button
            className="ghost"
            title={historyLabels[context.strategy]}
            aria-label="配置上下文"
            disabled={running}
            onClick={() => settings('context')}
          >
            <Layers size={16} />
            <span>{historyLabels[context.strategy]}</span>
          </button>
          {running ? (
            <button className="primary square wh-submit" aria-label="停止生成" onClick={stop}>
              <Square size={14} fill="currentColor" />
            </button>
          ) : (
            <button
              className="primary square wh-submit"
              disabled={loading || (!files.length && !text.trim())}
              aria-label="发送消息"
              onClick={submit}
            >
              <ArrowUp size={20} />
            </button>
          )}
        </div>
      </div>
      {empty && (
        <div className="wh-starters">
          <button
            onClick={() => {
              setText('用 JavaScript 模拟抛硬币 10000 次，告诉我正面出现的比例。')
              input.current?.focus()
            }}
          >
            <Terminal size={15} />
            运行 JavaScript
          </button>
          <button
            onClick={() => {
              setText('请用键值记忆保存我偏好的日期格式 YYYY-MM-DD，并在之后的对话中使用。')
              input.current?.focus()
            }}
          >
            <Database size={15} />
            试试记忆
          </button>
          <button onClick={project}>
            <FlaskConical size={15} />
            选择测试项目
          </button>
        </div>
      )}
    </div>
  )
}
