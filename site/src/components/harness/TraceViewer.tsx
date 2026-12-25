import { useEffect, useMemo, useRef, useState } from 'react'
import {
  CheckCircle2,
  ChevronRight,
  XCircle,
  Database,
  FolderTree,
  FileCode2,
  ListChecks,
  Lock,
  ArrowRight,
} from 'lucide-react'
import { resolveContext } from '../../../../packages/engine/harness/context.ts'
import { fileVersion, replayFiles } from '../../../../packages/engine/harness/trace/index.ts'
import type {
  ContextSnapshot,
  HarnessCaseRun,
  HarnessRunRecord,
  ResolvedContext,
  SelfTestAssertion,
  TaskContent,
  Termination,
  TurnTrace,
  VfsFile,
} from '../../../../packages/engine/harness/types.ts'
import './trace.css'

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
  context_overflow: '上下文超出容量',
}

const answerLabels = { text: '最终文本', submit: 'submit 工具', checkpoint: '超时恢复的暂存答案' }
const strategies = { full: '完整历史', window: '滑动窗口', budget: '字节预算', stateless: '无状态' }
const exclusions = {
  reset: '主动重置',
  compact: '主动压缩',
  window: '超出窗口',
  budget: '超出预算',
  stateless: '无状态',
}
const size = (bytes: number) => bytes.toLocaleString('zh-CN') + ' B'
const passed = (c: HarnessCaseRun) => c.grade?.passed && c.selfTest?.passed !== false

function Code({ value }: { value: unknown }) {
  const [open, setOpen] = useState(false)
  const text = typeof value === 'string' ? value : (JSON.stringify(value, null, 2) ?? '')
  const long = text.length > 8000
  return (
    <>
      <pre className="wh-pre code">{long && !open ? text.slice(0, 8000) + '\n…' : text}</pre>
      {long && (
        <button
          className="wh-trace-more"
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? '收起' : '显示完整内容'}
        </button>
      )}
    </>
  )
}

function CheckList({ checks }: { checks: SelfTestAssertion[] }) {
  return (
    <div className="wh-check-list">
      {checks.map((check, i) => (
        <div key={i} className={'wh-check-item ' + (check.passed ? 'ok' : 'bad')}>
          {check.passed ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
          <span>
            {check.turn != null && <small>第 {check.turn} 轮 · </small>}
            <b>{check.name}</b>
            {check.detail && ' · ' + check.detail}
          </span>
        </div>
      ))}
    </div>
  )
}

function Results({ c }: { c: HarnessCaseRun }) {
  const checking = c.state === 'running' && c.selfTest?.passed
  return (
    <>
      {c.error && (
        <div className="wh-alert bad" role="alert">
          {c.error}
        </div>
      )}
      {c.gradingError && (
        <div className="wh-alert bad" role="alert">
          判分失败 · {c.gradingError}
        </div>
      )}
      {c.grade && (
        <div className={'wh-grade-banner ' + (c.grade.passed ? 'ok' : 'warn')}>
          <div className="wh-grade-head">
            {c.grade.passed ? <CheckCircle2 size={16} /> : <XCircle size={16} />}
            <strong>答案判分 · {c.grade.summary}</strong>
          </div>
          {!!c.grade.checks.length && <CheckList checks={c.grade.checks} />}
        </div>
      )}
      {c.selfTest && (
        <details
          className={'wh-self-test ' + (checking ? 'run' : c.selfTest.passed ? 'ok' : 'bad')}
          open={!c.selfTest.passed}
        >
          <summary className="wh-grade-head">
            {!checking && (c.selfTest.passed ? <CheckCircle2 size={16} /> : <XCircle size={16} />)}
            <strong>自测断言{checking ? ' · 进行中' : c.selfTest.passed ? '通过' : '失败'}</strong>
            <small>
              {c.selfTest.checks.filter((check) => check.passed).length} /{' '}
              {c.selfTest.checks.length}
            </small>
            <ChevronRight size={16} className="wh-check-expand" />
          </summary>
          <CheckList
            checks={c.selfTest.checks.toSorted((a, b) => Number(a.passed) - Number(b.passed))}
          />
        </details>
      )}
    </>
  )
}

function Timeline({
  turns,
  current,
  select,
}: {
  turns: TurnTrace[]
  current: TurnTrace
  select: (turn: TurnTrace) => void
}) {
  const selected = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const item = selected.current
    const list = item?.parentElement
    if (!item || !list) return
    // Keep the selection in the timeline viewport without scrolling the document.
    const box = item.getBoundingClientRect()
    const frame = list.getBoundingClientRect()
    if (box.top < frame.top || box.bottom > frame.bottom) list.scrollTop += box.top - frame.top
    if (box.left < frame.left || box.right > frame.right) list.scrollLeft += box.left - frame.left
  }, [current.index])
  return (
    <section className="wh-timeline" aria-label="解题轨迹时间线">
      <div className="wh-section-head">
        <h4>执行轨迹</h4>
        <small>{turns.length} 轮</small>
      </div>
      <div className="wh-turn-list">
        {turns.map((turn) => (
          <button
            type="button"
            key={turn.index}
            ref={turn.index === current.index ? selected : undefined}
            aria-label={'选择第 ' + turn.index + ' 轮'}
            aria-pressed={turn.index === current.index}
            className={'wh-turn ' + (turn.index === current.index ? 'selected' : '')}
            onClick={() => select(turn)}
          >
            <span className="wh-turn-head">
              <span className="wh-turn-num">#{turn.index}</span>
              {turn.phase && <span>{turn.phase}</span>}
              <small className="wh-muted">{turn.durationMs} ms</small>
            </span>
            {turn.toolCalls.length > 1 && (
              <span className="wh-pill accent">有序批次 ×{turn.toolCalls.length}</span>
            )}
            {turn.status === 'error' && <span className="wh-badge bad">异常</span>}
            {turn.status === 'final' && <span className="wh-badge ok">最终输出</span>}
            {turn.toolCalls.map((tc, i) => (
              <span className="wh-trace-call" key={i}>
                <span className="wh-call-head">
                  <code>{tc.name}</code>
                  <span className={'wh-badge ' + (tc.skipped ? 'warn' : tc.ok ? 'ok' : 'bad')}>
                    {tc.skipped ? '已跳过' : tc.ok ? 'OK' : '失败'}
                  </span>
                </span>
                {tc.memoryDeltas?.map((d, j) => (
                  <span key={'m' + j} className="wh-delta memo">
                    <Database size={12} />
                    {d.source === 'js' ? 'JS→记忆 ' : '记忆 '}
                    {d.op} <code>{d.key}</code>
                  </span>
                ))}
                {tc.vfsDeltas?.map((d, j) => (
                  <span key={'f' + j} className="wh-delta vfs">
                    <FileCode2 size={12} /> VFS {d.op} <code>{d.path}</code>
                  </span>
                ))}
              </span>
            ))}
          </button>
        ))}
      </div>
    </section>
  )
}

function Material({ item }: { item: TaskContent }) {
  if (item.type !== 'image') return <Code value={item.type === 'text' ? item.text : item.value} />
  if (!/^image\/(?:png|jpe?g|webp|gif)$/i.test(item.mimeType)) {
    return <p className="wh-muted">图片格式不支持预览 · {item.mimeType}</p>
  }
  return (
    <img
      className="wh-trace-image"
      loading="lazy"
      alt="题目图片"
      src={'data:' + item.mimeType + ';base64,' + item.data.replace(/^data:[^,]+,/, '')}
    />
  )
}

function RequestBody({ view }: { view: ResolvedContext }) {
  const { content, tools, memory, history, protocol, snapshot } = view
  return (
    <>
      <details open>
        <summary>题面与阶段材料（{content.length}）</summary>
        {content.map((item, i) => (
          <Material key={i} item={item} />
        ))}
      </details>
      <details>
        <summary>系统提示</summary>
        <Code value={snapshot.systemPrompt} />
      </details>
      {memory !== undefined && (
        <details>
          <summary>注入的记忆</summary>
          <Code value={memory} />
        </details>
      )}
      {snapshot.summary && (
        <details open>
          <summary>保留的摘要</summary>
          <Code value={snapshot.summary} />
        </details>
      )}
      <details>
        <summary>历史消息（{history.length} 轮）</summary>
        {history.map((item, i) => (
          <div className="wh-kv-card" key={i}>
            <b>第 {snapshot.includedTurns[i]} 轮</b>
            {item.content && <Code value={item.content} />}
            {item.calls.map(({ call, result }, j) => (
              <div key={j}>
                <code>{call.name}</code> <small>{call.id}</small>
                <Code value={call.arguments} />
                <Code value={result} />
              </div>
            ))}
          </div>
        ))}
      </details>
      <details>
        <summary>可用工具（{tools.length}）</summary>
        {tools.map((tool, i) => (
          <details key={i}>
            <summary>
              <code>{tool.name}</code>
            </summary>
            <p>{tool.description}</p>
            <Code value={tool.parameters} />
          </details>
        ))}
      </details>
      {protocol !== undefined ? (
        <details>
          <summary>协议 JSON</summary>
          {snapshot.source !== 'live' && (
            <p className="wh-muted">按当前协议生成的请求预览，本轮未调用模型。</p>
          )}
          <Code value={protocol} />
        </details>
      ) : (
        <p className="wh-muted">本轮没有协议请求记录。</p>
      )}
    </>
  )
}

function ContextSize({ snapshot }: { snapshot: ContextSnapshot }) {
  return (
    <div className="wh-context-info">
      <div className="wh-run-tags">
        <span className="wh-pill accent">{strategies[snapshot.strategy]}</span>
        <span>
          文本及工具 {size(snapshot.inputBytes)}
          {snapshot.maxInputBytes > 0 && ' / ' + size(snapshot.maxInputBytes)}
        </span>
      </div>
      <div>
        图片 {snapshot.imageCount} 张 · {size(snapshot.imageBytes)}　请求体{' '}
        {size(snapshot.requestBytes)}
      </div>
      <div>保留轮次　{snapshot.includedTurns.map((i) => '#' + i).join('、') || '无'}</div>
      <div>
        移出轮次　
        {snapshot.excludedTurns
          .map((i) => {
            const why = snapshot.exclusions.find((entry) => entry.turn === i)
            return '#' + i + (why ? '（' + exclusions[why.reason] + '）' : '')
          })
          .join('、') || '无'}
      </div>
      {snapshot.paperId && <div>试卷　{snapshot.paperId}</div>}
      <details>
        <summary>各部分字节数</summary>
        {snapshot.sections.map((part, i) => (
          <div className="wh-byte-row" key={i}>
            <span>{part.name}</span>
            <b>{size(part.bytes)}</b>
          </div>
        ))}
      </details>
    </div>
  )
}

function RequestPanel({ c, turn }: { c: HarnessCaseRun; turn: TurnTrace }) {
  const snapshot = turn.context
  if (!snapshot)
    return (
      <>
        <p className="wh-muted">本轮未保存模型输入快照。</p>
        {turn.availableTools && <p>可用工具　{turn.availableTools.join('、') || '无'}</p>}
      </>
    )
  let view: ResolvedContext | undefined
  try {
    view = resolveContext(c, snapshot)
  } catch {
    // An imported record can lack attachments. The selection and byte accounting still apply.
  }
  return (
    <>
      <div className="wh-snap-note">
        轮初请求 ·{' '}
        {snapshot.source === 'live'
          ? '模型上下文'
          : snapshot.source === 'manual'
            ? '手动驱动'
            : '离线演示'}
      </div>
      <ContextSize snapshot={snapshot} />
      {view ? (
        <RequestBody view={view} />
      ) : (
        <p className="wh-alert bad">请求引用不完整，无法恢复本轮材料。</p>
      )}
    </>
  )
}

function ReplyPanel({ turn }: { turn: TurnTrace }) {
  return (
    <>
      <div className="wh-snap-note">
        Token 输入 {turn.attempt.input ?? '未知'} · 输出 {turn.attempt.output ?? '未知'}
        {turn.manualWaitMs != null && ' · 手动等待 ' + turn.manualWaitMs + ' ms'}
      </div>
      {turn.error && <div className="wh-alert bad">{turn.error}</div>}
      {turn.reasoning && (
        <details>
          <summary>思考过程（Reasoning）</summary>
          <Code value={turn.reasoning} />
        </details>
      )}
      {turn.content && <Code value={turn.content} />}
      {turn.toolCalls.map((tc, i) => (
        <div key={i} className={'wh-call ' + (tc.skipped ? 'warn' : tc.ok ? 'ok' : 'bad')}>
          <div className="wh-kv-key">
            <strong>
              {i + 1} · {tc.name}
            </strong>
            <small>{tc.durationMs} ms</small>
          </div>
          <small className="wh-muted">调用 ID　{tc.id}</small>
          <details open>
            <summary>参数</summary>
            <Code value={tc.parsedArgs ?? tc.arguments} />
          </details>
          {tc.error && (
            <div className="wh-alert bad">
              {tc.skipped ? '已跳过' : (tc.errorCode ?? '失败')} · {tc.error}
            </div>
          )}
          {!tc.skipped && (
            <details open>
              <summary>返回值</summary>
              <Code value={tc.output} />
            </details>
          )}
        </div>
      ))}
    </>
  )
}

function BudgetPanel({ turn }: { turn: TurnTrace }) {
  const before = turn.budgetBefore,
    after = turn.budgetAfter
  if (!before || !after) return <p className="wh-muted">本轮未保存完整的前后预算。</p>
  const names = new Set([...Object.keys(before.toolLimits), ...Object.keys(after.toolLimits)])
  const rows = [
    ['剩余时间', before.remainingMs + ' ms', after.remainingMs + ' ms'],
    ['剩余轮次', before.remainingTurns, after.remainingTurns],
    ['工具总次数', before.remainingCalls, after.remainingCalls],
    ['JS 次数', before.remainingJsCalls, after.remainingJsCalls],
    ...Array.from(names, (name) => [
      name,
      before.toolLimits[name] ?? '—',
      after.toolLimits[name] ?? '—',
    ]),
  ]
  return (
    <table className="wh-budget-table">
      <thead>
        <tr>
          <th>剩余额度</th>
          <th>轮初</th>
          <th>轮末</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([name, a, b], i) => (
          <tr key={i}>
            <th>{name}</th>
            <td>{a}</td>
            <td>{b}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function TurnDetails({ c, turn }: { c: HarnessCaseRun; turn: TurnTrace }) {
  const [panel, setPanel] = useState<'input' | 'reply' | 'budget'>('input')
  const checks = c.selfTest?.checks.filter((check) => check.turn === turn.index)
  return (
    <section className="wh-turn-details" aria-label="轮次详情">
      <div className="wh-turn-phase">
        <strong>第 {turn.index} 轮</strong>
        {turn.phase}
        {turn.phaseAfter && turn.phaseAfter !== turn.phase && (
          <>
            <ArrowRight size={14} />
            {turn.phaseAfter}
          </>
        )}
      </div>
      <div className="wh-inspector-tabs" role="tablist" aria-label="轮次记录">
        {(
          [
            ['input', '模型输入'],
            ['reply', '回复与调用'],
            ['budget', '预算变化'],
          ] as const
        ).map(([key, label]) => (
          <button
            type="button"
            key={key}
            role="tab"
            aria-selected={panel === key}
            className={panel === key ? 'active' : ''}
            onClick={() => setPanel(key)}
          >
            {label}
          </button>
        ))}
      </div>
      <div role="tabpanel" key={turn.index} className="wh-turn-body">
        {panel === 'input' && <RequestPanel c={c} turn={turn} />}
        {panel === 'reply' && <ReplyPanel turn={turn} />}
        {panel === 'reply' && !!checks?.length && (
          <details open>
            <summary>本轮自测断言（{checks.length}）</summary>
            <CheckList checks={checks} />
          </details>
        )}
        {panel === 'budget' && <BudgetPanel turn={turn} />}
      </div>
    </section>
  )
}

function FilePanel({
  c,
  turn,
  files,
  warning,
}: {
  c: HarnessCaseRun
  turn: TurnTrace
  files: Record<string, VfsFile>
  warning?: string
}) {
  const [selected, setSelected] = useState('')
  const path = Object.hasOwn(files, selected) ? selected : Object.keys(files)[0]
  const deltas = turn.toolCalls
    .filter((tc) => tc.ok && !tc.skipped)
    .flatMap((tc) => tc.vfsDeltas ?? [])
  return (
    <div className="wh-vfs-view">
      {warning && <p className="wh-alert info">{warning}</p>}
      <div className="wh-vfs-list">
        {Object.entries(files).map(([name, file]) => (
          <button
            key={name}
            type="button"
            className={'wh-vfs-item ' + (path === name ? 'active' : '')}
            aria-pressed={path === name}
            onClick={() => setSelected(name)}
          >
            {file.readonly ? <Lock size={13} /> : <FileCode2 size={13} />}
            <span>{name}</span>
            <small>{file.readonly ? '只读' : '可写'}</small>
          </button>
        ))}
      </div>
      {path ? (
        <div className="wh-vfs-content">
          <div className="wh-vfs-meta">
            <code>{path}</code>
            <span>{files[path].readonly ? '只读素材' : '工作区文件'}</span>
          </div>
          <Code value={files[path].content} />
        </div>
      ) : (
        <p className="wh-muted">工作区内没有文件。</p>
      )}
      {!warning && !!deltas.length && (
        <div className="wh-file-history">
          <strong>本轮文件变更（{deltas.length}）</strong>
          {deltas.map((delta, i) => {
            const before = fileVersion(c, delta.beforeRef),
              after = fileVersion(c, delta.afterRef)
            return (
              <details className="wh-kv-card" key={i}>
                <summary>
                  {i + 1} · {delta.op} <code>{delta.path}</code>
                </summary>
                <small>
                  变更前 · {delta.beforeRef ? size(delta.beforeSize ?? 0) : '文件不存在'}
                </small>
                {delta.beforeRef && <Code value={before?.content ?? '缺少文件内容'} />}
                <small>
                  变更后 · {delta.op === 'delete' ? '已删除' : size(delta.afterSize ?? 0)}
                </small>
                {delta.afterRef && <Code value={after?.content ?? '缺少文件内容'} />}
              </details>
            )
          })}
        </div>
      )}
    </div>
  )
}

function SubmissionPanel({
  c,
  turn,
  latest,
}: {
  c: HarnessCaseRun
  turn: TurnTrace
  latest: boolean
}) {
  const checkpoints = c.checkpoints?.filter((cp) => cp.turn <= turn.index) ?? []
  return (
    <div className="wh-kv-list">
      {latest && c.submission !== undefined && (
        <div className="wh-kv-card">
          <b>提交答案</b>
          <Code value={c.submission} />
        </div>
      )}
      {latest && c.finalText && (
        <div className="wh-kv-card">
          <b>最终文本输出</b>
          <Code value={c.finalText} />
        </div>
      )}
      {latest && c.recoveredEnvironment && (
        <details className="wh-kv-card">
          <summary>超时恢复时用于判分的暂存快照</summary>
          <p className="wh-muted">工作区面板保留运行结束时的文件。判分使用下方暂存时的版本。</p>
          <Code value={c.recoveredEnvironment} />
        </details>
      )}
      {checkpoints.map((checkpoint, i) => (
        <div className="wh-kv-card" key={i}>
          <div className="wh-kv-key">
            <b>
              暂存 #{checkpoint.turn} · {checkpoint.atMs} ms
            </b>
            <span className={'wh-badge ' + (checkpoint.valid ? 'ok' : 'bad')}>
              {checkpoint.valid ? '有效' : '无效'}
            </span>
          </div>
          <small>
            {checkpoint.phase}
            {checkpoint.paperId && ' · 试卷 ' + checkpoint.paperId}
          </small>
          {checkpoint.error && <p>{checkpoint.error}</p>}
          <Code value={checkpoint.answer} />
        </div>
      ))}
      {latest && !checkpoints.length && c.checkpoint && (
        <div className="wh-kv-card">
          <b>最后暂存（checkpoint）</b>
          <Code value={c.checkpoint} />
        </div>
      )}
      {(!latest || c.submission === undefined) && <p className="wh-muted">截至本轮尚未交卷。</p>}
      {latest && c.grade && (
        <div className="wh-kv-card">
          <b>
            答案判分 · {c.grade.score} / {c.grade.maxScore}
          </b>
          <p>{c.grade.summary}</p>
        </div>
      )}
      {latest && c.contentHash && (
        <div className="wh-snap-note">
          题目内容指纹　<code>{c.contentHash}</code>
        </div>
      )}
    </div>
  )
}

function Inspector({ c, turn, latest }: { c: HarnessCaseRun; turn: TurnTrace; latest: boolean }) {
  const [tab, setTab] = useState<'memory' | 'facts' | 'vfs' | 'grade'>('memory')
  const memory = Object.entries(turn.memorySnapshot)
  const deltas = turn.toolCalls.flatMap((tc) => tc.memoryDeltas ?? [])
  const facts =
    turn.factCount !== undefined
      ? c.facts.slice(0, turn.factCount)
      : c.facts.filter((f) => f.turn <= turn.index)
  const { files, warning } = useMemo(() => {
    if (!c.initialFiles || !c.artifacts)
      return { files: c.vfs, warning: '旧记录没有历史文件版本，仅显示最终工作区。' }
    try {
      return { files: replayFiles(c, turn.index), warning: undefined }
    } catch {
      return { files: c.vfs, warning: '文件版本不完整，仅显示最终工作区。' }
    }
  }, [c, turn])
  return (
    <aside className="wh-inspector" aria-label="状态快照检查器">
      <div className="wh-turn-phase">
        <strong>
          {tab === 'vfs' && warning ? '最终工作区' : '第 ' + turn.index + ' 轮末状态'}
        </strong>
      </div>
      <div className="wh-inspector-tabs" role="tablist" aria-label="环境状态">
        {(
          [
            ['memory', '记忆 (' + memory.length + ')', Database],
            ['facts', '事实表 (' + facts.length + ')', ListChecks],
            ['vfs', '工作区文件 (' + Object.keys(files).length + ')', FolderTree],
            ['grade', '提交详情', CheckCircle2],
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
            <Icon size={14} />
            <span>{label}</span>
          </button>
        ))}
      </div>
      <div className="wh-inspector-body" role="tabpanel">
        {tab === 'memory' && (
          <>
            {!!deltas.length && (
              <details key={turn.index}>
                <summary>本轮记忆变更（{deltas.length}）</summary>
                {deltas.map((d, i) => (
                  <div key={i} className="wh-kv-card">
                    <code>{d.key}</code> · {d.op} · {d.source}
                    <Code value={{ before: d.before, after: d.after }} />
                  </div>
                ))}
              </details>
            )}
            {memory.map(([key, value]) => (
              <div className="wh-kv-card" key={key}>
                <div className="wh-kv-key">
                  <code>{key}</code>
                </div>
                <Code value={value} />
              </div>
            ))}
            {!memory.length && <p className="wh-muted">该轮次暂无键值记忆。</p>}
          </>
        )}
        {tab === 'facts' && (
          <>
            {facts.map((f) => (
              <div key={f.id} className="wh-kv-card">
                <div className="wh-kv-key">
                  <b>#{f.id}</b> <code>{f.tool}</code>
                  <small>
                    第 {f.turn} 轮 · {f.atMs} ms
                  </small>
                </div>
                {f.callId && <small>调用 ID　{f.callId}</small>}
                <Code value={{ input: f.input, output: f.output }} />
              </div>
            ))}
            {!facts.length && <p className="wh-muted">尚未记录只读事实条目。</p>}
          </>
        )}
        {tab === 'vfs' && <FilePanel c={c} turn={turn} files={files} warning={warning} />}
        {tab === 'grade' && <SubmissionPanel c={c} turn={turn} latest={latest} />}
      </div>
    </aside>
  )
}

function CaseTraceView({ c, running }: { c: HarnessCaseRun; running: boolean }) {
  const [selection, setSelection] = useState<number>()
  const last = c.turns.at(-1)
  const turn = c.turns.find((t) => t.index === selection) ?? last
  const latest = turn === last
  const phase = turn?.phaseAfter ?? (latest ? c.phase : turn?.phase)
  return (
    <div className="wh-case">
      <div className="wh-case-bar">
        <div className="wh-case-title">
          <strong>{c.title}</strong>
          {latest && (
            <span
              className={'wh-badge ' + (passed(c) ? 'ok' : c.state === 'running' ? 'run' : 'warn')}
            >
              {c.state === 'running'
                ? running
                  ? '运行中…'
                  : '未完成'
                : c.grade
                  ? c.grade.score + '/' + c.grade.maxScore
                  : c.state}
            </span>
          )}
          {phase && <span className="wh-pill">阶段：{phase}</span>}
          {latest && c.termination && (
            <span className="wh-pill">
              终止原因：{terminationLabels[c.termination] ?? c.termination}
            </span>
          )}
          {latest && c.answerSource && (
            <span className="wh-pill">答案来源：{answerLabels[c.answerSource]}</span>
          )}
          {!latest && (
            <button type="button" className="wh-trace-more" onClick={() => setSelection(undefined)}>
              回到最新轮
            </button>
          )}
        </div>
        <div className="wh-case-metrics">
          <b>全题累计</b>
          <span>{c.usage.turns} 轮</span>
          <span>{c.usage.toolCalls} 次工具</span>
          {!!c.usage.rejectedCalls && <span>拒绝 {c.usage.rejectedCalls} 次</span>}
          {!!c.usage.skippedCalls && <span>跳过 {c.usage.skippedCalls} 次</span>}
          <span>{c.usage.jsCalls} 次 JS</span>
          <span>{c.usage.memoryOps} 次记忆</span>
          <span>{c.usage.vfsOps} 次文件</span>
          <span>{c.elapsedSeconds.toFixed(2)} s</span>
          {(c.usage.input != null || c.usage.output != null) && (
            <span>
              Token {c.usage.input?.toLocaleString('zh-CN') ?? '未知'} /{' '}
              {c.usage.output?.toLocaleString('zh-CN') ?? '未知'}
              {c.usage.meteredTurns !== undefined &&
                c.usage.meteredTurns < c.usage.turns &&
                '（完整计量 ' + c.usage.meteredTurns + '/' + c.usage.turns + ' 轮）'}
            </span>
          )}
        </div>
      </div>
      {latest && <Results c={c} />}
      {turn ? (
        <div className="wh-trace-grid">
          <Timeline
            turns={c.turns}
            current={turn}
            select={(t) => setSelection(t === last ? undefined : t.index)}
          />
          <TurnDetails c={c} turn={turn} />
          <Inspector c={c} turn={turn} latest={latest} />
        </div>
      ) : (
        <p className="wh-muted">尚未产生轮次数据。</p>
      )}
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
              {run.mode === 'demo'
                ? '离线演示'
                : run.mode === 'manual'
                  ? '手动驱动'
                  : run.model + ' (' + run.api + ')'}
            </span>
            <span className="wh-pill">指纹 {run.harnessFingerprint.slice(0, 8)}</span>
            {!!run.mergedFrom?.length && (
              <span className="wh-pill accent">合并自 {run.mergedFrom.length} 份记录</span>
            )}
          </div>
        </div>
        <div className="wh-score-box">
          <b>
            {run.score} / {run.maxScore || 100}
          </b>
          <small>
            通过 {run.cases.filter(passed).length}/{run.cases.length} 题
          </small>
        </div>
      </div>
      {run.config && (
        <details>
          <summary>本次运行的 Harness 配置</summary>
          <Code value={run.config} />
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
              <span>{c.grade ? c.grade.score + '分' : c.state}</span>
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
