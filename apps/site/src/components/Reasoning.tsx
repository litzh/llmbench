import { useEffect, useState } from 'react'
import { ArrowRight, ChevronRight, Clock3 } from 'lucide-react'
import {
  benchUrl,
  label,
  pct,
  protocolName,
  runData,
  sec,
  type Benchmark,
  type Item,
  type Run,
  type ScoredRun,
} from '../lib/data'
import { useModelLabels } from '../lib/model'
import { complete, type Library } from '../lib/local'
import { bucket, bucketNames, type Column } from '../lib/compare'
import { Badge, Dialog, Method, Tabs } from './ui'
import Review from './Review'
import { UsageRows } from './RunDetails'
import Cases from './Cases'
import type { Start } from './Experiments'

interface Props {
  b: Benchmark
  items: Item[]
  lib: Library
  start: Start
}
const match = (x: Run, y: Run) =>
  x.protocol === y.protocol && x.timeout_seconds === y.timeout_seconds && x.suite === y.suite
const runTitle = (r: Run) =>
  (r.local ? '本地 · ' : '公开 · ') +
  r.name +
  ' · ' +
  protocolName[r.protocol] +
  ' · ' +
  r.date +
  ' · ' +
  r.id.slice(0, 6)
function Stats({ col, ids, index }: { col: Column; ids: string[]; index: number }) {
  const { modelLabel } = useModelLabels()
  const { run, data } = col
  const usage = run.protocol === 'external' ? undefined : run.usage
  const [open, set] = useState(false)
  const rows = ids.map((id) => data.results[id])
  const correct = rows.filter((r) => r.correct).length,
    valid = rows.filter((r) => r.valid).length
  const times = rows.map((r) => r.seconds).sort((a, b) => a - b),
    n = times.length
  const median = (times[Math.floor((n - 1) / 2)] + times[Math.floor(n / 2)]) / 2
  const api = rows.filter((r) => r.status === 'api_error').length
  return (
    <section className={'panel stat ' + (index ? 'violet' : 'blue')}>
      <div className="row">
        <h3>
          <Badge name={run.name} />
          {run.name}
        </h3>
        <button className="text" onClick={() => set(true)}>
          详情
          <ChevronRight />
        </button>
      </div>
      <div className="row values">
        <div>
          <strong>{pct(correct, n)}</strong>
          <small>
            {correct} / {n} 正确
          </small>
        </div>
        <div>
          <b>
            {valid}/{n}
          </b>
          <small>有效回答</small>
        </div>
        <div>
          <b>{sec(median)}</b>
          <small>中位耗时</small>
        </div>
      </div>
      <div className="meter">
        <div style={{ width: pct(correct, n) }} />
      </div>
      <small>
        {api} 次接口错误 · {n - valid - api} 次其他无效回答{' '}
        {usage && n === run.total && ' · ' + usage.requests + ' 次请求'}
      </small>
      {run.suite.startsWith('combined-') && (
        <p className="structure-summary">
          三问全对 {correct}/{n} · 方块数 {rows.filter((r) => r.parts?.count).length}/{n} · 直角拐点{' '}
          {rows.filter((r) => r.parts?.bends).length}/{n} · 辨识{' '}
          {rows.filter((r) => r.parts?.match).length}/{n}
        </p>
      )}
      {open && (
        <Dialog title={run.name} close={() => set(false)}>
          <p>完整试验 · {run.date}</p>
          <dl>
            <dt>试验 ID</dt>
            <dd>{run.id}</dd>
            <dt>协议</dt>
            <dd>
              {protocolName[run.protocol]} · {run.timeout_seconds} 秒
            </dd>
            {run.config && (
              <>
                <dt>模型</dt>
                <dd>{modelLabel(run.config)}</dd>
              </>
            )}
            <dt>答对</dt>
            <dd>
              {run.correct} / {run.total}
            </dd>
            {usage && (
              <>
                <dt>请求数</dt>
                <dd>{usage.requests}</dd>
                <dt>未计量请求</dt>
                <dd>{usage.unmetered_requests}</dd>
                <UsageRows run={run} />
              </>
            )}
          </dl>
          <Review data={data} />
        </Dialog>
      )}
    </section>
  )
}
function Summary({
  columns,
  questions,
  browse,
}: {
  columns: Column[]
  questions: Item[]
  browse: (filter?: string, ability?: string) => void
}) {
  const ids = questions.map((q) => q.id)
  const abilities = [...new Set(questions.map((q) => q.ability).filter(Boolean))]
  return (
    <>
      <div className="two">
        {columns.map((col, i) => (
          <Stats key={col.run.id} col={col} ids={ids} index={i} />
        ))}
      </div>
      <div className="row section">
        <h2>{columns.length === 2 ? '答题差异' : '试验明细'}</h2>
        <button className="text" onClick={() => browse()}>
          浏览全部
          <ArrowRight />
        </button>
      </div>
      {columns.length === 2 && (
        <div className="buckets panel">
          {bucketNames(columns).map((s, i) => {
            const n = ids.filter((id) => bucket(columns, id) === i).length
            return (
              <button key={i} disabled={!n} onClick={() => browse(String(i))}>
                <span>
                  <big>{n}</big>
                  <span>{s}</span>
                </span>
                <ChevronRight />
              </button>
            )
          })}
        </div>
      )}
      {columns.every((c) => c.data.checkpoint && c.run.total === ids.length) && (
        <>
          <div className="section row">
            <h2>限时回放</h2>
            <small>各时点可得分的题数</small>
          </div>
          <div className="panel budget">
            {columns.map(({ data, run }, j) => (
              <div key={run.id} className={j ? 'violet' : 'blue'}>
                <b>{run.name}</b>
                <div className="times">
                  {data.checkpoint!.budget_curve.map((t) => (
                    <div key={t.seconds}>
                      <b>{t.correct}</b>
                      <span style={{ height: t.accuracy * 110 }} />
                      {t.seconds}s
                    </div>
                  ))}
                </div>
                <small>
                  暂存覆盖率 {pct(data.checkpoint!.checkpoint_coverage)} · 首次有效答案{' '}
                  {data.checkpoint!.first_answer_seconds == null
                    ? '—'
                    : sec(data.checkpoint!.first_answer_seconds)}
                  （中位数）
                </small>
              </div>
            ))}
          </div>
        </>
      )}
      {abilities.length > 0 && (
        <>
          <div className="section row">
            <h2>分项正确率</h2>
            <div className="legend">
              {columns.map(({ run }, j) => (
                <span key={run.id} className={j ? 'violet' : 'blue'}>
                  {run.name}
                </span>
              ))}
            </div>
          </div>
          <div className="panel breakdown">
            {abilities.map((a) => {
              const sub = questions.filter((q) => q.ability === a)
              return (
                <button key={a} onClick={() => browse('', a)}>
                  <strong>{label(a!)}</strong>
                  {columns.map(({ run, data }, j) => {
                    const correct = sub.filter((q) => data.results[q.id].correct).length
                    return (
                      <span className={'bars ' + (j ? 'violet' : 'blue')} key={run.id}>
                        <span className="meter">
                          <span style={{ width: pct(correct, sub.length) }} />
                        </span>
                        <span>
                          {correct}/{sub.length}
                        </span>
                      </span>
                    )
                  })}
                  <ChevronRight />
                </button>
              )
            })}
          </div>
        </>
      )}
    </>
  )
}

export default function Reasoning({ b, items, lib, start }: Props) {
  const { modelLabel } = useModelLabels()
  const query = new URLSearchParams(location.search)
  const browseBank = query.has('bank')
  const local = lib.records.find(
    (r) => r.id === query.get('local') && r.benchmark === b.id && r.hash === b.hash,
  )
  const replay = local?.kind === 'replay' ? local : null
  const [selection, select] = useState<string[]>([])
  const source = browseBank
    ? undefined
    : (b.runs.find((r) => r.id === (selection[0] || replay?.source || query.get('run'))) ??
      b.runs[0])
  const scope = (run: Run) => run.ids ?? b.suites.find((s) => s.id === run.suite)!.ids
  // Published input IDs and results stay separate. Only join corresponding
  // questions for the comparison view, including non-contiguous selections.
  const pairs = new Map(items.flatMap((q) => (q.pairId ? [[q.id, q.pairId] as const] : [])))
  const pair = (id: string) => pairs.get(id) ?? id
  const comparisonIds = (r: Run) => new Map(scope(r).map((id) => [pair(id), id]))
  const suiteTitle = (r: Run) => b.suites.find((s) => s.id === r.suite)?.title ?? r.suite
  const overlaps = (a: Run, c: Run, all = false) => {
    if (a.id === c.id || a.protocol !== c.protocol || a.timeout_seconds !== c.timeout_seconds)
      return false
    if (a.suite !== c.suite && !pairs.size) return false
    if (b.dataset === 'structures-v1' && a.suite.split('-')[0] !== c.suite.split('-')[0])
      return false
    const available = comparisonIds(c)
    const contains = (id: string) => available.has(pair(id))
    return all ? scope(a).every(contains) : scope(a).some(contains)
  }
  const peers = source ? b.runs.filter((r) => overlaps(source, r)) : []
  const compareId = selection[1] || query.get('compare')
  // A one-question trial must not silently narrow a full report to one question.
  const other =
    compareId === '-'
      ? undefined
      : (peers.find((r) => r.id === compareId) ??
        peers.find((r) => source && overlaps(source, r, true)))
  const [view, tab] = useState(query.has('case') || !source ? 'cases' : 'summary')
  const [initial, filters] = useState({ filter: '', ability: '' })
  const [data, setData] = useState<Record<string, ScoredRun>>({})
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    setError('')
    const selected = [source, other].filter((r): r is Run => !!r && !r.local)
    if (!selected.length) return
    Promise.all(selected.map(async (r) => [r.id, await runData<ScoredRun>(b, r.id)] as const))
      .then((pairs) => {
        if (active) setData(Object.fromEntries(pairs))
      })
      .catch(() => {
        if (active) setError('答卷加载失败，请刷新重试。')
      })
    return () => {
      active = false
    }
  }, [b, source, other])
  const columns = [source, other]
    .filter((r): r is Run => !!(r && (r.local || data[r.id])))
    .map((run) => ({ run, data: run.local ?? data[run.id] }))
  const [emptySuite, chooseSuite] = useState(() => {
    const current = query.get('case')
    const requested = b.suites.find((s) => s.id === query.get('suite'))
    if (requested && (!current || requested.ids.includes(current))) return requested.id
    return (
      b.suites.find((s) => current && s.ids.includes(current))?.id ??
      requested?.id ??
      b.suites[0].id
    )
  })
  function changeSuite(id: string) {
    const url = new URL(location.href)
    url.searchParams.set('bank', '1')
    url.searchParams.set('suite', id)
    url.searchParams.delete('case')
    history.replaceState(null, '', url)
    chooseSuite(id)
  }
  const suite = b.suites.find((s) => s.id === (source?.suite || emptySuite)) ?? b.suites[0]
  const localRange =
    replay && source?.id === replay.source && complete(replay, lib.now) > 0 ? replay : null
  const aligned = other && comparisonIds(other)
  const ids = localRange
    ? localRange.ids.slice(0, complete(localRange, lib.now))
    : source
      ? scope(source).filter((id) => !aligned || aligned.has(pair(id)))
      : suite.ids
  if (localRange && columns[0]?.run.id === localRange.source)
    columns[0] = { run: columns[0].run, data: { results: localRange.values } }
  if (pairs.size && aligned && columns.length === 2) {
    const secondary = columns[1].data
    columns[1].data = {
      ...secondary,
      results: Object.fromEntries(ids.map((id) => [id, secondary.results[aligned.get(pair(id))!]])),
    }
    for (const col of columns) {
      const suffix = ' · ' + suiteTitle(col.run)
      if (!col.run.name.endsWith(suffix)) col.run = { ...col.run, name: col.run.name + suffix }
    }
  }
  const selectedIDs = new Set(ids)
  const questions = items.filter((q) => selectedIDs.has(q.id))
  function browse(filter = '', ability = '') {
    filters({ filter, ability })
    tab('cases')
  }
  function switchView(next: string) {
    filters({ filter: '', ability: '' })
    tab(next)
    if (next !== 'cases') {
      const url = new URL(location.href)
      url.searchParams.delete('case')
      history.replaceState(null, '', url)
    }
  }
  function change(run: Run, second?: string) {
    select([run.id, second || ''])
    filters({ filter: '', ability: '' })
    const params = new URLSearchParams({ run: run.id })
    if (second) params.set('compare', second)
    const current = new URLSearchParams(location.search).get('case')
    if (view === 'cases' && current) params.set('case', current)
    history.replaceState(null, '', benchUrl(b.id) + '?' + params)
  }
  const groups = b.runs.filter((r, i) => b.runs.findIndex((x) => match(x, r)) === i)
  const ready = !source || columns.length === (other ? 2 : 1)
  return (
    <>
      <Tabs
        items={
          source
            ? { summary: '结果对比', cases: '逐题浏览', method: '评测说明' }
            : { cases: '逐题浏览', method: '评测说明' }
        }
        value={view}
        change={switchView}
      />
      {view === 'method' ? (
        <Method b={b} />
      ) : (
        <>
          {browseBank && (
            <a className="text" href={benchUrl(b.id)}>
              返回试验结果 <ArrowRight />
            </a>
          )}
          {!source && b.suites.length > 1 && (
            <div className="caseFilters bankFilter">
              <select
                value={suite.id}
                aria-label="浏览题组"
                onChange={(e) => changeSuite(e.target.value)}
              >
                {b.suites.map((s) => (
                  <option value={s.id} key={s.id}>
                    {s.title} · {s.ids.length} 题
                  </option>
                ))}
              </select>
            </div>
          )}
          {source?.local && (
            <div className="banner">
              本地试验 · {source.config && modelLabel(source.config)} ·{' '}
              {other ? ids.length + ' 道共同题目' : ids.length + ' 道已完成题目'}
            </div>
          )}
          {localRange && (
            <div className="banner">
              本地回放 · {localRange.name} · {ids.length} 道共同题目
              <a href={benchUrl(b.id)} className="push">
                退出回放
              </a>
            </div>
          )}
          {source && (
            <div className="row toolbar">
              <div className="actions">
                <span className="mute">协议</span>
                <div className="switch">
                  {groups.map((r) => (
                    <button
                      key={r.id}
                      onClick={() => change(r)}
                      className={match(source, r) ? 'active' : ''}
                    >
                      {protocolName[r.protocol]}
                      {groups.some((g) => g.id !== r.id && g.protocol === r.protocol)
                        ? ' · ' + r.suite + ' · ' + r.timeout_seconds + 's'
                        : ''}
                    </button>
                  ))}
                </div>
              </div>
              <a className="text" href={benchUrl(b.id) + '?bank=1'}>
                完整题库 <ArrowRight />
              </a>
              <small>
                <Clock3 />
                {suite.title} · 每题 {source.timeout_seconds} 秒 · {ids.length} 题
              </small>
            </div>
          )}
          {source && b.runs.length > 1 && (
            <div className="caseFilters compareSelect">
              {(peers.length ? [source, other] : [source]).map((r, i) => (
                <select
                  aria-label={'对比试验 ' + (i + 1)}
                  key={i}
                  value={r?.id ?? '-'}
                  onChange={(e) => {
                    if (i === 1) return change(source, e.target.value)
                    const next = b.runs.find((r) => r.id === e.target.value)!
                    change(
                      next,
                      compareId === '-' ? '-' : other?.id === next.id ? source.id : undefined,
                    )
                  }}
                >
                  {i === 1 && <option value="-">仅看本次</option>}
                  {(i === 0 ? b.runs : peers).map((r) => (
                    <option key={r.id} value={r.id}>
                      {pairs.size ? suiteTitle(r) + ' · ' : ''}
                      {runTitle(r)}
                    </option>
                  ))}
                </select>
              ))}
            </div>
          )}
          {pairs.size > 0 && source && other && source.suite !== other.suite && (
            <p className="banner">
              {suiteTitle(source)} 与 {suiteTitle(other)} 按同一道题配对，共 {ids.length}{' '}
              题。逐题页展示第一组的题面。
            </p>
          )}
          {error ? (
            <p role="alert">{error}</p>
          ) : !ready ? (
            <p>正在读取答卷…</p>
          ) : view === 'summary' ? (
            <Summary columns={columns} questions={questions} browse={browse} />
          ) : (
            <Cases
              key={[suite.id, source?.id, other?.id, initial.ability, initial.filter].join(':')}
              b={b}
              items={questions}
              suite={source ? undefined : suite.id}
              columns={columns}
              initial={initial}
              start={start}
            />
          )}
        </>
      )}
    </>
  )
}
