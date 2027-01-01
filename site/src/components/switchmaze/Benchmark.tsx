import { useEffect, useState } from 'react'
import { Bot, ChevronLeft, ChevronRight } from 'lucide-react'
import { levels, mazeStats } from '../../../../packages/engine/switchmaze/score.ts'
import {
  benchUrl,
  label,
  pct,
  runData,
  type Answer,
  type Benchmark,
  type Item,
  type ScoredRun,
} from '../../lib/data'
import { Method, Tabs } from '../ui'
import type { Start } from '../Experiments'
import { MazeViewer } from './MazeViewer'
import './benchmark.css'

const mechanics = { all: '全部', normal: '普通开关', release: '含松发' }
const tiers = Object.values(levels)
const number = (id: string) => id.slice(-2)
const title = (q: Item) =>
  number(q.id) + ' · ' + q.difficulty + ' · ' + (q.variant === 'release' ? '松发' : '普通')

function mark(r: Answer) {
  if (!r.maze) return label(r.status)
  if (r.correct) return r.maze.score === 100 ? '100 分' : r.maze.score.toFixed(2) + ' 分'
  if (r.maze.deadStep)
    return (r.maze.hidden ? '隐蔽死局' : '被困') + ' · ' + r.maze.deadStep + ' 步'
  return r.status === 'incorrect'
    ? r.maze.message.includes('撞墙')
      ? '撞墙'
      : '未通关'
    : label(r.status)
}

export default function SwitchMaze({
  b,
  items,
  start,
}: {
  b: Benchmark
  items: Item[]
  start: Start
}) {
  const query = new URLSearchParams(location.search)
  const [view, setView] = useState(
    query.has('case') || query.has('bank') || !b.runs.length ? 'cases' : 'results',
  )
  const [current, select] = useState(query.get('case') || '')
  const [target, choose] = useState(query.get('run') || '')
  const [mechanic, filter] = useState('all')
  const [level, setLevel] = useState('')
  const [result, setResult] = useState('')
  const [data, save] = useState<Record<string, ScoredRun>>({})
  const [error, fail] = useState(false)

  useEffect(() => {
    let live = true
    const remote = b.runs.filter((r) => !r.local)
    Promise.all(remote.map(async (r) => [r.id, await runData<ScoredRun>(b, r.id)] as const))
      .then((pairs) => {
        if (live) save(Object.fromEntries(pairs))
      })
      .catch(() => {
        if (live) fail(true)
      })
    return () => {
      live = false
    }
  }, [b])

  const columns = b.runs.flatMap((run) => {
    const sheet = run.local ?? data[run.id]
    return sheet ? [{ ...run, results: sheet.results }] : []
  })
  // For a partial run compare only the questions actually answered in that run.
  const selected = columns.find((r) => r.id === target)
  const scope = items.filter(
    (q) => (mechanic === 'all' || q.variant === mechanic) && (!selected || selected.results[q.id]),
  )
  const rows = columns
    .map((r) => {
      const answered = scope.filter((q) => r.results[q.id])
      const stats = (group: Item[]) => mazeStats(group.map((q) => r.results[q.id]))
      return {
        ...r,
        total: stats(answered),
        tier: tiers.map((t) => stats(answered.filter((q) => q.difficulty === t))),
      }
    })
    .sort((a, b) => b.total.total - a.total.total || b.total.average - a.total.average)
  const shown = scope.filter((q) => {
    if (level && q.difficulty !== level) return false
    const records = columns.map((r) => r.results[q.id]).filter(Boolean)
    if (result === 'split') return records.some((a) => a.correct) && records.some((a) => !a.correct)
    const focus = selected ? [selected.results[q.id]] : records
    if (result === 'dead') return focus.some((a) => a.maze?.deadStep)
    if (result === 'hidden') return focus.some((a) => a.maze?.hidden)
    if (result === 'failed') return focus.some((a) => !a.correct)
    return true
  })
  const question = shown.find((q) => q.id === current) ?? shown[0]
  const idx = shown.indexOf(question)
  const answer = question && selected?.results[question.id]
  const ready = columns.length === b.runs.length
  function navigate(next: string, run = target, id = current) {
    choose(run)
    select(id)
    setView(next)
    if (next === 'cases' && view !== next) {
      // A click low in the answer matrix would otherwise leave the board above the viewport.
      if (target !== run) setResult('')
      document.querySelector('.sm-bench')?.scrollIntoView({ block: 'start' })
    }
  }

  const shownId = question?.id
  useEffect(() => {
    if (!ready) return
    const url = new URL(benchUrl(b.id), location.origin)
    if (target) url.searchParams.set('run', target)
    if (view === 'cases') {
      if (shownId) url.searchParams.set('case', shownId)
      if (!target) url.searchParams.set('bank', '1')
    }
    history.replaceState(null, '', url)
  }, [b.id, ready, target, view, shownId])

  return (
    <div className="sm-bench">
      <Tabs
        items={{ results: '结果对比', cases: '逐题浏览', method: '评测说明' }}
        value={view}
        change={(next) => navigate(next, target, question?.id)}
      />
      {view === 'method' ? (
        <Method b={b} />
      ) : (
        <>
          <div className="sm-filter">
            <div className="switch">
              {Object.entries(mechanics).map(([id, name]) => (
                <button
                  key={id}
                  aria-pressed={id === mechanic}
                  className={id === mechanic ? 'active' : ''}
                  onClick={() => {
                    filter(id)
                    setResult('')
                  }}
                >
                  {name}
                </button>
              ))}
            </div>
            <select
              aria-label="选择答卷"
              value={target}
              onChange={(e) => {
                setResult('')
                navigate(view, e.target.value, question?.id)
              }}
            >
              <option value="">{view === 'cases' ? '手动试玩 · 完整题库' : '全部实验'}</option>
              {b.runs.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.local ? '本地 · ' : ''}
                  {r.name} · {r.total} 题
                </option>
              ))}
            </select>
          </div>
          {error ? (
            <p role="alert">部分实验加载失败，请刷新重试。仍可手动试玩。</p>
          ) : (
            !ready && <p>正在读取答卷…</p>
          )}
          {view === 'results' && (
            <>
              <div className="sm-summary panel">
                <div className="sm-heading">
                  <h3>分档成绩</h3>
                  <small>通过率 · 通过数 / 作答数 · 均分</small>
                </div>
                <div className="sm-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>模型</th>
                        {[...tiers, '合计'].map((t) => (
                          <th key={t}>{t}</th>
                        ))}
                        <th>死局 / 其中隐蔽</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr key={r.id} className={r.id === target ? 'sm-selected' : ''}>
                          <th>
                            <button
                              className="text"
                              onClick={() => {
                                setLevel('')
                                setResult('')
                                navigate(
                                  'cases',
                                  r.id,
                                  scope.find((q) => r.results[q.id])?.id ?? '',
                                )
                              }}
                            >
                              {r.name}
                            </button>
                            <small>
                              {r.local ? '本地实验' : r.config ? 'API 实验' : '独立会话'} · {r.date}
                            </small>
                          </th>
                          {[...r.tier, r.total].map((g, i) => (
                            <td key={i}>
                              {g.total ? (
                                <>
                                  <b>{pct(g.passed, g.total)}</b>
                                  <div className="sm-bar">
                                    <i style={{ width: pct(g.passed, g.total) }} />
                                  </div>
                                  <small>
                                    {g.passed}/{g.total} · {g.average.toFixed(2)}
                                  </small>
                                </>
                              ) : (
                                '—'
                              )}
                            </td>
                          ))}
                          <td>
                            {r.total.total ? (
                              <>
                                <b>
                                  {r.total.dead} / {r.total.hidden}
                                </b>
                                <small>{r.total.continued} 份在死局后仍有移动</small>
                              </>
                            ) : (
                              '—'
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p>
                  {selected
                    ? '按所选实验已作答的题目对比，各行只计有记录的题。'
                    : '各行按已作答的题目统计，未测试的题目不计入分母。'}
                  失败记零分，最短路线得 100 分。隐蔽死局指仍有合法移动，但终点已经不可达。
                </p>
              </div>
              <div className="sm-heading">
                <h3>逐题成绩</h3>
                <small>点击成绩回放答卷，点击题号手动试玩</small>
              </div>
            </>
          )}
          <div className="sm-filter sm-choose">
            <select aria-label="筛选难度" value={level} onChange={(e) => setLevel(e.target.value)}>
              <option value="">全部难度</option>
              {tiers.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
            <select
              aria-label="筛选答题结果"
              value={result}
              onChange={(e) => setResult(e.target.value)}
            >
              <option value="">全部结果</option>
              <option value="split">模型分歧</option>
              <option value="failed">未通关</option>
              <option value="dead">不可逆死局</option>
              <option value="hidden">隐蔽死局</option>
            </select>
            <button
              className="text"
              onClick={() => {
                filter('all')
                setLevel('')
                setResult('')
                navigate(view, '', question?.id)
              }}
            >
              重置筛选
            </button>
            <button
              className="compact push"
              disabled={!shown.length}
              onClick={() =>
                start(
                  b,
                  shown.map((q) => q.id),
                )
              }
            >
              <Bot />
              测试筛选结果 · {shown.length} 题
            </button>
          </div>
          {!question ? (
            <div className="empty">当前筛选下没有题目。</div>
          ) : view === 'cases' ? (
            <>
              <div className="sm-filter sm-picker">
                <button
                  className="square"
                  aria-label="上一题"
                  disabled={!idx}
                  onClick={() => navigate('cases', target, shown[idx - 1].id)}
                >
                  <ChevronLeft />
                </button>
                <select
                  aria-label="选择迷宫"
                  value={question.id}
                  onChange={(e) => navigate('cases', target, e.target.value)}
                >
                  {shown.map((q) => (
                    <option value={q.id} key={q.id}>
                      {title(q)}
                    </option>
                  ))}
                </select>
                <button
                  className="square"
                  aria-label="下一题"
                  disabled={idx === shown.length - 1}
                  onClick={() => navigate('cases', target, shown[idx + 1].id)}
                >
                  <ChevronRight />
                </button>
                <small>
                  {idx + 1} / {shown.length}
                </small>
                <button className="compact push" onClick={() => start(b, [question.id])}>
                  <Bot />
                  测试本题
                </button>
              </div>
              {answer && !answer.maze && (
                <p role="status">该题未收到可计分的终答（{label(answer.status)}），计 0 分。</p>
              )}
              <MazeViewer
                question={question}
                model={selected?.name}
                answer={answer?.maze ? (answer.response ?? '') : undefined}
              />
            </>
          ) : (
            <div className="sm-scroll sm-matrix panel">
              <table>
                <thead>
                  <tr>
                    <th>题号 · 难度 · 机关</th>
                    {rows.map((r) => (
                      <th key={r.id}>
                        {r.local ? '本地 · ' : ''}
                        {r.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((q) => (
                    <tr key={q.id}>
                      <th>
                        <button className="text" onClick={() => navigate('cases', '', q.id)}>
                          {title(q)}
                        </button>
                      </th>
                      {rows.map((r) => {
                        const a = r.results[q.id]
                        return (
                          <td key={r.id}>
                            {a ? (
                              <button
                                className={a.correct ? 'pass' : a.maze?.deadStep ? 'lost' : ''}
                                aria-label={r.name + ' 第 ' + number(q.id) + ' 题 ' + mark(a)}
                                onClick={() => navigate('cases', r.id, q.id)}
                              >
                                {mark(a)}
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
          )}
        </>
      )}
    </div>
  )
}
