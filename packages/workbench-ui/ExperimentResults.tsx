import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  ChartNoAxesColumn,
  Check,
  CopyPlus,
  Download,
  FileClock,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ScanLine,
  Settings2,
  Square,
} from 'lucide-react'
import type {
  Experiments,
  ExperimentDetail,
  Evaluation,
  TestRun,
  ResultRow,
} from './experimentTypes.ts'
import { compareResults } from '@llmbench/experiments'
import { inferPreset } from 'web-harness'
import { Dialog } from 'web-harness/ui/Dialog'
import { ChatThread } from 'web-harness/ui/ChatThread'
import TraceViewer, { Code, type FocusTurn } from 'web-harness/ui/TraceViewer'
import ManualDriver, { Content } from 'web-harness/ui/ManualDriver'
import { pct, timestamp, useAction, problem } from './ExperimentControls.tsx'
import { runModes } from 'web-harness/ui/RunComparison'

function label(profile: TestRun['profile']) {
  const tier = inferPreset(profile.config)
  return (
    (profile.mode === 'live' ? profile.model : runModes[profile.mode]) +
    ' · ' +
    (tier === 'custom' ? '自定义' : tier)
  )
}

const runs = {
  ready: '就绪',
  running: '运行中',
  completed: '已结束',
  aborted: '已中止',
  interrupted: '意外中断',
  paused: '已暂停',
}
const statuses = {
  running: '运行中',
  submitted: '已交卷',
  zero: '计零分',
  unavailable: '执行失败',
  aborted: '已中止',
  interrupted: '已中断',
}
const sources = {
  local: '本地评分',
  imported: '原始记录 · 未验证',
  verified: '已复判',
}
const received = {
  text: '最终文本',
  submit: '交卷工具',
  checkpoint: '暂存恢复',
}
function status(row: ResultRow) {
  const ev = row.evaluation
  if (ev?.source === 'imported') return '未验证'
  if (ev?.error) return '待复判'
  if (row.status === 'submitted' && ev?.grade) return ev.grade.passed ? '通过' : '未通过'
  return statuses[row.status]
}
function marks(evaluation?: Evaluation) {
  return evaluation?.grade ? evaluation.grade.score + ' / ' + evaluation.grade.maxScore : '—'
}
const elapsed = (seconds: number) =>
  seconds < 1 ? Math.round(seconds * 1000) + ' ms' : seconds.toFixed(1) + ' 秒'

function Summary({ stats }: { stats: [string, string | number][] }) {
  return (
    <div className="wh-ex-stats">
      {stats.map(([name, value]) => (
        <div key={name}>
          <small>{name}</small>
          <strong>{value}</strong>
        </div>
      ))}
    </div>
  )
}

export function BatchPage({
  ex,
  run,
  busy,
  view,
  copy,
  bind,
  repeat,
  compare,
}: {
  ex: Experiments
  run: TestRun
  busy: boolean
  view: (attemptId: string) => void
  copy: () => void
  bind: () => void
  repeat: (ids?: string[]) => void
  compare: () => void
}) {
  const controls = ex.activityFor?.(run.id) ?? ex
  const active = controls.active?.runId === run.id ? controls.active : undefined
  const rows = ex.rows.filter((r) => r.runId === run.id)
  const byId = new Map<string, ResultRow[]>()
  for (const row of rows) {
    const list = byId.get(row.questionId) ?? []
    list.push(row)
    byId.set(row.questionId, list)
  }
  const ids = run.questions.map((q) => q.id)
  const group = compareResults([run], rows, ids, 'mean', run.questions)[0]
  const cells = Object.values(group?.cells ?? {})
  const done = rows.filter((row) => row.status !== 'running')
  const progress = new Set(done.map((row) => row.questionId)).size
  const missing = ids.filter((id) => !byId.has(id))
  const failed = ids.filter((id) =>
    ['unavailable', 'interrupted', 'aborted'].includes(byId.get(id)?.[0]?.status ?? ''),
  )
  const pending = active && controls.pending
  const tokens = done.filter((r) => r.usage.input != null && r.usage.output != null)
  const live = active && rows.find((row) => row.id === active.attemptId)
  const [history, setHistory] = useState(false)
  const scroll = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (pending) scroll.current?.scrollTo(0, 0)
  }, [pending?.view.caseId])
  const batchControls = active ? (
    <>
      <button className="compact" disabled={active.pausing} onClick={controls.pause}>
        <Pause size={14} />
        {active.pausing ? '本题结束后暂停' : '暂停'}
      </button>
      <button className="danger compact" onClick={controls.stop}>
        <Square size={14} />
        中止
      </button>
    </>
  ) : (
    <>
      {!run.imported && !!missing.length && (
        <button className="primary" disabled={busy} onClick={() => repeat()}>
          <Play size={14} />
          继续测试
        </button>
      )}
      {!run.imported && !!failed.length && (
        <button className="compact" disabled={busy} onClick={() => repeat(failed)}>
          <RotateCcw size={14} />
          补测失败项
        </button>
      )}
      {!run.imported && run.profile.mode === 'live' && (
        <button className="compact" disabled={busy} onClick={bind}>
          <Settings2 size={14} />
          恢复连接
        </button>
      )}
      <button className="compact" disabled={busy} onClick={copy}>
        <CopyPlus size={15} />
        复制配置
      </button>
      {!!done.length && (
        <button className="compact" disabled={busy} onClick={compare}>
          <ChartNoAxesColumn size={15} />
          比较成绩
        </button>
      )}
    </>
  )
  return (
    <div className="wh-ex-scroll" ref={scroll}>
      <div className="wh-ex-page">
        <div className="wh-ex-title">
          <div>
            <h2>{run.title}</h2>
            <p>
              {label(run.profile)} · 每题 {run.profile.config.limits.timeoutSeconds} 秒 ·{' '}
              {timestamp(run.created)}
            </p>
          </div>
          <div className="wh-ex-actions">{batchControls}</div>
        </div>
        {ex.activityFor && run.profile.mode === 'live' && !run.imported && (
          <p className="wh-muted">此处仅控制当前批次。要控制整个实验，请前往「测试任务」。</p>
        )}
        <div className="wh-ex-progress">
          <small>
            {run.imported
              ? '导入批次 · 只读'
              : active?.pausing
                ? '等待暂停'
                : active
                  ? '运行中'
                  : runs[run.state]}{' '}
            {live?.questionId}
          </small>
          <progress value={progress} max={ids.length} aria-label="批次进度" />
          <b>
            {progress} / {ids.length}
          </b>
        </div>
        {pending && (
          <section className="wh-ex-stack" key={pending.view.caseId}>
            <div className="wh-ex-content">
              <Content parts={pending.view.context.content} />
            </div>
            <ManualDriver key={pending.view.turn} {...pending} />
          </section>
        )}
        <Summary
          stats={[
            [
              '已计分均分',
              cells.length ? pct(cells.reduce((n, c) => n + c.score, 0) / cells.length) : '—',
            ],
            ['计分覆盖', cells.length + ' / ' + ids.length],
            [
              '平均耗时',
              done.length
                ? elapsed(done.reduce((sum, r) => sum + r.elapsedSeconds, 0) / done.length)
                : '—',
            ],
            [
              '已报告 Token',
              tokens.length
                ? tokens
                    .reduce((sum, r) => sum + r.usage.input! + r.usage.output!, 0)
                    .toLocaleString()
                : '—',
            ],
          ]}
        />
        <div className="wh-ex-actions">
          <h3>逐题作答</h3>
          <small className="wh-muted">{rows.length} 次</small>
          <span className="wh-ex-grow" />
          {rows.length > byId.size && (
            <label>
              <input
                type="checkbox"
                checked={history}
                onChange={(e) => setHistory(e.target.checked)}
              />
              显示每次作答
            </label>
          )}
        </div>
        <div className="wh-ex-table wh-ex-batch-table">
          <table>
            <thead>
              <tr>
                <th>题目</th>
                <th>状态</th>
                <th>得分</th>
                <th>耗时</th>
                <th>工具</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {run.questions.flatMap((q) => {
                const list = byId.get(q.id) ?? []
                if (!list.length)
                  return [
                    <tr key={q.id}>
                      <th>
                        <code>{q.id}</code> {q.title}
                      </th>
                      <td colSpan={5} className="wh-muted">
                        未开始
                      </td>
                    </tr>,
                  ]
                return list.slice(0, history ? undefined : 1).map((row, i) => (
                  <tr key={row.id}>
                    <th>
                      <code>{q.id}</code> {q.title}
                      {list.length > 1 && <small>第 {list.length - i} 次</small>}
                    </th>
                    <td>
                      <span
                        className={
                          'wh-ex-status ' +
                          row.status +
                          (row.evaluation?.grade?.passed ? ' passed' : '')
                        }
                      >
                        {status(row)}
                      </span>
                    </td>
                    <td>{marks(row.evaluation)}</td>
                    <td>{elapsed(row.elapsedSeconds)}</td>
                    <td>{row.usage.toolCalls}</td>
                    <td>
                      <button
                        className="text"
                        disabled={!!pending}
                        aria-label={'查看 ' + q.id + (i ? ' 第 ' + (list.length - i) + ' 次' : '')}
                        onClick={() => view(row.id)}
                      >
                        查看
                      </button>
                    </td>
                  </tr>
                ))
              })}
            </tbody>
          </table>
        </div>
        <p className="wh-muted">
          同一题多次可计分作答取平均，再按题等权。未验证的导入成绩不参与均分。
        </p>
        <details>
          <summary>本批次配置 · {run.profile.id.slice(0, 10)}</summary>
          <Code value={run.profile} />
        </details>
      </div>
    </div>
  )
}

function Grade({ evaluation }: { evaluation: Evaluation }) {
  const { grade } = evaluation
  const metrics = grade?.metrics
  return (
    <div className="wh-ex-stack">
      <small className="wh-muted">
        {sources[evaluation.source]} · {timestamp(evaluation.created)} · {evaluation.graderVersion}
      </small>
      {evaluation.error && (
        <p className="wh-alert bad" role="alert">
          {evaluation.error}
        </p>
      )}
      {grade && (
        <div className={'wh-grade-banner ' + (grade.passed ? 'ok' : 'warn')}>
          <div className="wh-grade-head">
            <strong>
              {marks(evaluation)} · {grade.summary}
            </strong>
          </div>
          <div className="wh-check-list">
            {grade.checks.map((item, i) => (
              <div key={i} className={'wh-check-item ' + (item.passed ? 'ok' : 'bad')}>
                {item.passed ? <Check size={14} /> : <AlertCircle size={14} />}
                <span>
                  <b>{item.name}</b> {item.detail}
                </span>
              </div>
            ))}
          </div>
          {metrics && (
            <div className="wh-tags">
              {metrics.queries != null && <span className="wh-tag">查询 {metrics.queries} 次</span>}
              {metrics.accuracy != null && (
                <span className="wh-tag">正确率 {pct(metrics.accuracy)}</span>
              )}
              {metrics.programTotal != null && (
                <span className="wh-tag">
                  程序复测 {metrics.programPassed} / {metrics.programTotal}
                </span>
              )}
            </div>
          )}
        </div>
      )}
      {evaluation.programSkipped && (
        <small>程序尚未复测。需包含程序源码才可在隔离环境重新评分。</small>
      )}
    </div>
  )
}

export function AttemptDialog({
  ex,
  run,
  row,
  retry,
  download,
  close,
}: {
  ex: Experiments
  row: ResultRow
  run: TestRun
  retry: () => void
  download: () => void
  close: () => void
}) {
  const [detail, setDetail] = useState<ExperimentDetail>()
  const [inspect, setInspect] = useState(false)
  const [focus, setFocus] = useState<FocusTurn>()
  const [failure, setFailure] = useState('')
  const [reload, setReload] = useState(0)
  const [notice, setNotice] = useState('')
  const scroll = useRef<HTMLDivElement>(null)
  const { act, busy, error } = useAction()
  const q = run.questions.find((q) => q.id === row.questionId)
  const running = row.status === 'running'
  const canRegrade = row.status === 'submitted' || row.status === 'zero'
  const grade = row.evaluation
  const canRetry = !run.imported && !ex.busy && !busy
  useEffect(() => {
    let active = true
    setFailure('')
    ex.loadDetail(row.id)
      .then((value) => {
        if (active) setDetail(value)
      })
      .catch((e) => {
        if (active) setFailure(problem(e))
      })
    return () => {
      active = false
    }
  }, [row.id, row.status, row.usage.turns, grade?.id, reload])
  function check() {
    void act(async () => {
      await ex.regrade(row.id)
      setReload((n) => n + 1)
      setNotice('复判完成，已保存新的评分记录。')
    })
  }
  return (
    <Dialog
      title="作答详情"
      kind={inspect ? 'large wh-ex-dialog' : 'wide wh-ex-dialog'}
      close={close}
    >
      <div className="wh-ex-stack">
        <div className="wh-ex-title">
          <div>
            <h3>
              {q?.id} · {q?.title}
            </h3>
            <p>
              {label(run.profile)} · {timestamp(row.startedAt)} · {status(row)}
            </p>
          </div>
          <div className="wh-ex-actions">
            {row.hasTrace && (
              <button
                className="compact"
                aria-pressed={inspect}
                onClick={() => setInspect(!inspect)}
              >
                <ScanLine size={15} />
                {inspect ? '返回评分' : '查看轨迹'}
              </button>
            )}
            {!running && (
              <button className="compact" onClick={download}>
                <Download size={15} />
                导出作答
              </button>
            )}
          </div>
        </div>
        {(failure || error) && (
          <div className="wh-alert bad" role="alert">
            {failure || error}{' '}
            {failure && (
              <button className="compact" onClick={() => setReload((n) => n + 1)}>
                重试
              </button>
            )}
          </div>
        )}
        {!detail && !failure && <p>正在加载作答…</p>}
        {detail &&
          (inspect ? (
            <div className="wh-ex-replay">
              <ChatThread
                run={detail.record}
                running={running}
                waiting={false}
                stream=""
                selected={focus}
                scrollRef={scroll}
                inspect={setFocus}
              />
              <TraceViewer
                run={detail.record}
                focus={focus}
                select={setFocus}
                close={() => setInspect(false)}
              />
            </div>
          ) : (
            <>
              <div className="wh-tags">
                <span className="wh-tag">题目版本 {q?.version}</span>
                <span className="wh-tag">{elapsed(row.elapsedSeconds)}</span>
                <span className="wh-tag">{row.usage.turns} 轮</span>
                <span className="wh-tag">工具 {row.usage.toolCalls} 次</span>
                {row.answerSource && <span className="wh-tag">{received[row.answerSource]}</span>}
              </div>
              {detail.snapshot && (
                <details>
                  <summary>查看作答时的题面</summary>
                  <div className="wh-ex-content">
                    <Content parts={detail.snapshot.content} />
                  </div>
                </details>
              )}
              {row.error && <p className="wh-alert bad">{row.error}</p>}
              {detail.frozen.answer !== undefined && (
                <div>
                  <h3>冻结答案</h3>
                  <Code value={detail.frozen.answer} />
                </div>
              )}
              {detail.frozen.evidence !== undefined && !running && (
                <details>
                  <summary>评分证据</summary>
                  <Code value={detail.frozen.evidence} />
                </details>
              )}
              {grade && <Grade evaluation={grade} />}
              {detail.evaluations.length > 1 && (
                <details className="wh-ex-history">
                  <summary>历次评分 · {detail.evaluations.length}</summary>
                  {detail.evaluations.map((ev) => (
                    <Grade key={ev.id} evaluation={ev} />
                  ))}
                </details>
              )}
              <details>
                <summary>作答身份与配置</summary>
                <Code
                  value={{
                    id: row.id,
                    runId: run.id,
                    profile: run.profile,
                    question: q,
                    executionId: row.executionId,
                    termination: row.termination,
                    retryOf: row.retryOf,
                  }}
                />
              </details>
              {notice && (
                <p className="wh-ex-success" role="status">
                  {notice}
                </p>
              )}
              {run.imported && row.programHash && (
                <p className="wh-muted">如结果包含程序，重新评分会在独立 QuickJS 沙箱内复测。</p>
              )}
              <div className="wh-ex-actions">
                {canRegrade && (
                  <button className="compact" disabled={busy || ex.busy} onClick={check}>
                    <RefreshCw size={15} />
                    重新评分
                  </button>
                )}
                <span className="wh-ex-grow" />
                {canRetry && (
                  <button className="primary" onClick={retry}>
                    <RotateCcw size={15} />
                    再做一次
                  </button>
                )}
              </div>
            </>
          ))}
      </div>
    </Dialog>
  )
}

type Mode = TestRun['profile']['mode']

export function ScorePage({
  ex,
  initial,
  initialMode,
  view,
  pick,
  download,
}: {
  ex: Experiments
  initial?: string[]
  initialMode?: Mode
  view: (id: string) => void
  pick: () => void
  download: (ids: string[]) => void
}) {
  const byRun = useMemo(() => new Map(ex.runs.map((run) => [run.id, run])), [ex.runs])
  const [active, setActive] = useState<Mode>()
  const mode =
    active ??
    initialMode ??
    byRun.get(ex.rows.find((row) => !initial || initial.includes(row.questionId))?.runId ?? '')
      ?.profile.mode ??
    'live'
  const [metric, setMetric] = useState<'mean' | 'first'>('mean')
  const [manual, setManual] = useState<string[] | undefined>(initial)
  const [full, setFull] = useState(true)
  const [filter, setFilter] = useState('')
  const [scope, setScope] = useState('')
  const [cell, setCell] = useState<string[]>()
  const [selected, setSelected] = useState<string[]>([])
  const profiles = Array.from(
    new Map(
      ex.runs
        .filter((run) => run.profile.mode === mode)
        .map((run) => [run.profile.id, run.profile]),
    ).values(),
  )
  const records = ex.rows.filter((row) => byRun.get(row.runId)?.profile.mode === mode)
  const available = Array.from(new Set(records.map((row) => row.questionId))).sort()
  const ids = manual ?? available
  const query = filter.toLowerCase().trim()
  const matches = (id: string) =>
    [id, ex.catalog?.questions.find((q) => q.id === id)?.title]
      .join(' ')
      .toLowerCase()
      .includes(query)
  const rows = records.filter(
    (row) => ids.includes(row.questionId) && (!scope || row.profileId === scope),
  )
  const results = compareResults(ex.runs, rows, ids, metric, ex.catalog?.questions ?? [])
  const visible = results.filter((r) => !full || r.coverage === ids.length)
  const history = cell ? rows.filter((row) => cell.includes(row.id)) : rows
  const exportable = history.filter((row) => row.status !== 'running').map((row) => row.id)
  const chosen = exportable.filter((id) => selected.includes(id))
  function open(attemptId: string) {
    setCell(undefined)
    view(attemptId)
  }
  const data = (
    <div className="wh-ex-table">
      <table>
        <thead>
          <tr>
            <th>
              <input
                aria-label="选择全部作答"
                type="checkbox"
                disabled={!exportable.length}
                checked={!!exportable.length && chosen.length === exportable.length}
                onChange={(e) => setSelected(e.target.checked ? exportable : [])}
              />
            </th>
            <th>题目</th>
            <th>模型与配置</th>
            <th>成绩</th>
            <th>状态</th>
            <th>用时</th>
            <th>时间</th>
          </tr>
        </thead>
        <tbody>
          {history.map((row) => {
            const run = byRun.get(row.runId)!
            const q = run.questions.find((item) => item.id === row.questionId)
            return (
              <tr key={row.id}>
                <td>
                  <input
                    aria-label={'选择作答 ' + row.id}
                    type="checkbox"
                    disabled={row.status === 'running'}
                    checked={selected.includes(row.id)}
                    onChange={(e) =>
                      setSelected(
                        e.target.checked
                          ? [...selected, row.id]
                          : selected.filter((id) => id !== row.id),
                      )
                    }
                  />
                </td>
                <th>
                  <button className="text" onClick={() => open(row.id)}>
                    {row.questionId} · {q?.title}
                  </button>
                  <small>
                    v{q?.version} · {run.title}
                  </small>
                </th>
                <td>
                  {label(run.profile)}
                  <small>{row.profileId.slice(0, 8)}</small>
                </td>
                <td>{marks(row.evaluation)}</td>
                <td>{status(row)}</td>
                <td>{elapsed(row.elapsedSeconds)}</td>
                <td>
                  <button className="text" onClick={() => open(row.id)}>
                    {timestamp(row.startedAt)}
                  </button>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
  const exportButton = (
    <button
      className="compact"
      disabled={!exportable.length}
      onClick={() => download(chosen.length ? chosen : exportable)}
    >
      <Download size={15} />
      {chosen.length ? '导出已选 ' + chosen.length + ' 条' : '导出结果'}
    </button>
  )
  return (
    <div className="wh-ex-scroll">
      <div className="wh-ex-page">
        <div className="wh-ex-title">
          <div>
            <h2>本地成绩</h2>
            <p>
              {available.length} 道题 · {records.length} 次作答 · {profiles.length} 份配置
            </p>
          </div>
          <button className="compact" onClick={pick}>
            从题库开始测试
          </button>
        </div>
        <div className="wh-ex-choices" role="group" aria-label="成绩来源">
          {(['live', 'manual', 'demo'] as const).map((key) => (
            <button
              key={key}
              aria-pressed={mode === key}
              onClick={() => {
                setActive(key)
                setScope('')
                setManual(undefined)
                setFilter('')
                setSelected([])
              }}
            >
              {runModes[key]}
            </button>
          ))}
        </div>
        {!records.length ? (
          <div className="wh-ex-empty">
            <FileClock size={23} />
            还没有{runModes[mode]}的作答
          </div>
        ) : (
          <>
            <div className="wh-ex-filters">
              <select
                aria-label="模型与配置"
                value={scope}
                onChange={(e) => setScope(e.target.value)}
              >
                <option value="">全部模型与配置</option>
                {profiles.map((profile) => (
                  <option key={profile.id} value={profile.id}>
                    {label(profile)} · {profile.id.slice(0, 8)}
                  </option>
                ))}
              </select>
              <select
                aria-label="统计方式"
                value={metric}
                onChange={(e) => setMetric(e.target.value === 'first' ? 'first' : 'mean')}
              >
                <option value="mean">多次作答平均</option>
                <option value="first">首次计分作答</option>
              </select>
              <label>
                <input
                  type="checkbox"
                  checked={!full}
                  onChange={(e) => setFull(!e.target.checked)}
                />
                显示未完成配置
              </label>
            </div>
            <div className="wh-ex-actions">
              <b>参与比较 · {ids.length} 题</b>
              <button className="text" onClick={() => setManual(undefined)}>
                全部题目
              </button>
              <button className="text" onClick={() => setManual([])}>
                清空
              </button>
              {available.length > 10 && (
                <input
                  aria-label="查找比较题目"
                  placeholder="搜索题号或标题"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                />
              )}
            </div>
            <div className="wh-ex-pick">
              {Array.from(new Set([...available, ...ids]))
                .filter(matches)
                .map((id) => (
                  <button
                    key={id}
                    className="compact"
                    title={ex.catalog?.questions.find((q) => q.id === id)?.title}
                    aria-pressed={ids.includes(id)}
                    onClick={() =>
                      setManual(
                        ids.includes(id) ? ids.filter((q) => q !== id) : [...ids, id].sort(),
                      )
                    }
                  >
                    {id}
                  </button>
                ))}
            </div>
            {visible.length ? (
              <div className="wh-ex-table wh-ex-matrix">
                <table>
                  <thead>
                    <tr>
                      <th>模型与配置</th>
                      <th>覆盖</th>
                      <th>平均</th>
                      {ids.map((id) => (
                        <th key={id}>{id}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((r) => (
                      <tr key={r.profile.id}>
                        <th>
                          {label(r.profile)}
                          <small>{r.profile.id.slice(0, 8)}</small>
                        </th>
                        <td>
                          {r.coverage}/{ids.length}
                        </td>
                        <td>
                          <b>{pct(r.score)}</b>
                        </td>
                        {ids.map((id) => {
                          const cell = r.cells[id]
                          return (
                            <td key={id}>
                              {cell ? (
                                <button
                                  className={
                                    'wh-ex-cell ' +
                                    (cell.score === 1 ? 'perfect' : cell.score === 0 ? 'zero' : '')
                                  }
                                  onClick={() => setCell(cell.attemptIds)}
                                  aria-label={
                                    label(r.profile) +
                                    ' ' +
                                    id +
                                    ' ' +
                                    pct(cell.score) +
                                    ' · ' +
                                    cell.count +
                                    ' 次作答'
                                  }
                                >
                                  {pct(cell.score)}
                                  <small>{cell.count} 次</small>
                                </button>
                              ) : (
                                '—'
                              )}
                            </td>
                          )
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="wh-ex-empty">
                {!ids.length
                  ? '请先选择题目。'
                  : full && results.length
                    ? '尚无完整覆盖所选题目的配置。'
                    : '没有符合条件的配置。'}
                {full && !!results.length && (
                  <button className="text" onClick={() => setFull(false)}>
                    查看未完成配置
                  </button>
                )}
              </div>
            )}
            <p className="wh-muted">
              仅比较当前版本已验证的作答。先按题汇总，再逐题等权平均。选中单元格可查看每次作答。
            </p>
            <div className="wh-ex-actions">
              <h3>作答历史</h3>
              <small>{rows.length} 条</small>
              <span className="wh-ex-grow" />
              {!cell && exportButton}
            </div>
            {!cell && data}
            {cell && (
              <Dialog title="历次作答" kind="wide" close={() => setCell(undefined)}>
                <div className="wh-ex-stack">
                  <div className="wh-ex-actions">{exportButton}</div>
                  {data}
                </div>
              </Dialog>
            )}
          </>
        )}
      </div>
    </div>
  )
}
