import { useEffect, useMemo, useRef, useState } from 'react'
import { Bot, ChevronLeft, ChevronRight, ArrowUpRight } from 'lucide-react'
import type { QuestionCatalog } from '@llmbench/questions'
import { base, benchUrl, label, load, type Benchmark, type Item } from '../lib/data'
import { loadBank, asRun } from '../lib/live'
import type { Library } from '../lib/local'
import { useModelLabels } from '../lib/model'
import { isSpatialReport, spatialBanks, spatialTitle, type SpatialBanks } from '../lib/spatial'
import { BenchmarkCrumb, Intro, Method, Tabs } from './ui'
import { QuestionPanel } from './Cases'
import type { Start } from './Experiments'
import { useModelTestLink } from './ModelTest'
import LocalGuide from './LocalGuide'
import './spatial.css'

async function readSpatial({ main, extra, ids }: SpatialBanks) {
  const [bank, more, catalog] = await Promise.all([
    loadBank(main),
    loadBank(extra),
    load<QuestionCatalog>(base + 'data/questions/catalog.json'),
  ])
  const metadata = new Map(catalog.questions.map((q) => [q.source, q]))
  const rows = [bank, more].flatMap((data, i) => {
    const b = i ? extra : main
    return data.questions.map((q, index) => {
      const meta = metadata.get([b.id, b.dataset, q.id].join('/'))
      if (!meta) throw Error('缺少题目资料')
      const code = i ? q.title!.split(' ')[0] : 'MR-' + String(index + 1).padStart(2, '0')
      const title = i ? q.title! : code + ' ' + label(q.ability!)
      const item: Item = {
        ...q,
        title,
        difficulty: 'Lv.' + meta.difficulty,
        answer: data.keys[q.id].answer,
      }
      return { b, item, code, meta }
    })
  })
  if (rows.length !== ids.length || rows.some((row, i) => row.item.id !== ids[i]))
    throw Error('题库顺序不一致')
  return rows
}
type Row = Awaited<ReturnType<typeof readSpatial>>[number]

export default function Spatial({
  list,
  lib,
  start,
}: {
  list: Benchmark[]
  lib: Library
  start: Start
}) {
  const banks = useMemo(() => spatialBanks(list), [list])
  const { main, extra, projection, ids } = banks
  const [rows, setRows] = useState<Row[]>([])
  const [error, fail] = useState(false)
  const [missing, setMissing] = useState(false)
  const [compare, setCompare] = useState<string[]>([])
  const [view, tab] = useState('questions')
  const [selected, setSelected] = useState<string[]>([])
  const [current, select] = useState('')
  const [ability, setAbility] = useState(''),
    [level, setLevel] = useState(''),
    [query, search] = useState(''),
    [status, setStatus] = useState('')
  const nav = useRef<HTMLDivElement>(null)
  const { localLabels } = useModelLabels()
  const launch = () => start(main, selected.length ? selected : undefined)
  useModelTestLink(true, launch)
  useEffect(() => {
    let active = true
    const params = new URLSearchParams(location.search)
    // Old result links are handled by the per-dataset report after hydration.
    if (isSpatialReport(params)) return
    select(params.get('case') || '')
    readSpatial(banks)
      .then((data) => {
        if (!active) return
        const requested = params.get('case')
        setMissing(!!requested && !data.some((r) => r.item.id === requested))
        setRows(data)
      })
      .catch(() => {
        if (active) fail(true)
      })
    return () => {
      active = false
    }
  }, [banks])
  const records = [main, extra, projection]
    .flatMap((b) => [
      ...lib.records.flatMap((r) =>
        r.kind === 'live' &&
        r.benchmark === b.id &&
        r.hash === b.hash &&
        r.experiment.predictions.length
          ? [{ b, run: asRun(r, localLabels(r).title) }]
          : [],
      ),
      ...b.runs.map((run) => ({ b, run })),
    ])
    .sort((a, b) => b.run.date.localeCompare(a.run.date))
  const tested = new Set(
    records.flatMap(({ b, run }) => {
      const suite = b.suites.find((s) => s.id === run.suite)
      const keys = run.ids ?? suite?.ids ?? []
      return keys.map((id) => banks.canonical.get(id))
    }),
  )
  const columns = records.flatMap(({ run }) => {
    if (!run.local || !compare.includes(run.id)) return []
    const answers = new Map(
      Object.entries(run.local.results).map(([id, a]) => [banks.canonical.get(id), a]),
    )
    return [{ run, answers }]
  })
  const shared = rows.filter((r) => columns.every((c) => c.answers.has(r.item.id)))
  const filtered = rows.filter(
    ({ meta, code, item: q }) =>
      (!level || level === String(meta.difficulty)) &&
      (!ability || ability === q.ability) &&
      (!status ||
        (status === 'picked'
          ? selected.includes(q.id)
          : tested.has(q.id) === (status === 'done'))) &&
      [meta.id, code, q.title, label(q.ability!)]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  )
  const row = filtered.find((r) => r.item.id === current) ?? filtered[0]
  const index = filtered.indexOf(row)
  const id = row?.item.id
  function move(next?: Item) {
    if (next) {
      setMissing(false)
      select(next.id)
    }
  }
  useEffect(() => {
    if (!rows.length) return
    const url = new URL(location.href)
    if (id && (current || ability || level || query || status || url.searchParams.has('case')))
      url.searchParams.set('case', id)
    else url.searchParams.delete('case')
    if (url.href !== location.href) history.replaceState(history.state, '', url)
    if (id && current && id !== current) select(id)
    const el = nav.current?.querySelector<HTMLElement>('.is-current')
    if (el && nav.current) {
      const n = nav.current
      n.scrollTop = el.offsetTop - (n.clientHeight - el.offsetHeight) / 2
      n.scrollLeft = el.offsetLeft - (n.clientWidth - el.offsetWidth) / 2
    }
  }, [id, current, rows, view, index, ability, level, query, status])
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        view !== 'questions' ||
        document.querySelector('dialog[open]') ||
        (e.target as Element).matches('select,input,textarea') ||
        e.altKey ||
        e.metaKey
      )
        return
      if (e.key === 'ArrowLeft') move(filtered[index - 1]?.item)
      if (e.key === 'ArrowRight') move(filtered[index + 1]?.item)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  function reset() {
    setAbility('')
    setLevel('')
    setStatus('')
    search('')
  }
  const visible = filtered.map((r) => r.item.id)
  const all = visible.length > 0 && visible.every((x) => selected.includes(x))
  function toggle(scope: string[], checked: boolean) {
    setSelected((old) => ids.filter((x) => (scope.includes(x) ? checked : old.includes(x))))
  }
  return (
    <>
      <BenchmarkCrumb b={main} />
      <Intro
        title={spatialTitle}
        desc={ids.length + ' 道题 · 从不同视角观察积木，辨认、计数与重建三维结构。'}
      >
        <button className="primary" onClick={launch}>
          <Bot />
          {selected.length ? '测试已选 ' + selected.length + ' 题' : '模型测试'}
        </button>
      </Intro>
      <Tabs
        items={{ questions: '题目', records: '成绩与比较', method: '评测说明' }}
        value={view}
        change={tab}
      />
      <div hidden={view !== 'questions'} className="spatial">
        {error ? (
          <p role="alert">题库加载失败，请刷新重试。</p>
        ) : !rows.length ? (
          <p>正在加载题目…</p>
        ) : (
          <>
            {missing && <p role="status">找不到链接中的题目，已显示完整题库。</p>}
            <div className="caseFilters">
              <input
                type="search"
                aria-label="搜索空间题"
                value={query}
                placeholder="题号、名称或能力"
                onChange={(e) => search(e.target.value)}
              />
              <select
                aria-label="能力"
                value={ability}
                onChange={(e) => setAbility(e.target.value)}
              >
                <option value="">全部能力</option>
                {[...new Set(rows.map((r) => r.item.ability!))].map((a) => (
                  <option key={a} value={a}>
                    {label(a)}
                  </option>
                ))}
              </select>
              <select aria-label="难度" value={level} onChange={(e) => setLevel(e.target.value)}>
                <option value="">全部难度</option>
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    难度 {n}
                  </option>
                ))}
              </select>
              <select aria-label="状态" value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="">全部状态</option>
                <option value="picked">已选择</option>
                <option value="done">已测试</option>
                <option value="todo">未测试</option>
              </select>
              {(ability || level || query || status) && (
                <button className="text" onClick={reset}>
                  清除筛选
                </button>
              )}
              <span className="actions push">
                <button
                  className="square"
                  aria-label="上一题"
                  disabled={index <= 0}
                  onClick={() => move(filtered[index - 1]?.item)}
                >
                  <ChevronLeft />
                </button>
                <b>
                  {index + 1} / {filtered.length}
                </b>
                <button
                  className="square"
                  aria-label="下一题"
                  disabled={index < 0 || index >= filtered.length - 1}
                  onClick={() => move(filtered[index + 1]?.item)}
                >
                  <ChevronRight />
                </button>
              </span>
            </div>
            <div className="casegrid">
              <aside className="caseNav panel">
                <div className="spatial-pick">
                  <label>
                    <input
                      type="checkbox"
                      ref={(node) => {
                        if (node)
                          node.indeterminate = !all && visible.some((x) => selected.includes(x))
                      }}
                      checked={all}
                      disabled={!visible.length}
                      onChange={(e) => toggle(visible, e.target.checked)}
                    />
                    全选当前 {filtered.length} 题
                  </label>
                  {selected.length > 0 && (
                    <button className="text" onClick={() => setSelected([])}>
                      清空 ({selected.length})
                    </button>
                  )}
                </div>
                <div className="numbers" ref={nav}>
                  {filtered.map(({ item: q, code, meta }) => (
                    <div key={q.id} className={q.id === id ? 'is-current' : ''}>
                      <input
                        type="checkbox"
                        aria-label={'选择 ' + code}
                        checked={selected.includes(q.id)}
                        onChange={(e) => toggle([q.id], e.target.checked)}
                      />
                      <button
                        className={q.id === id ? 'active' : ''}
                        aria-current={q.id === id ? 'true' : undefined}
                        onClick={() => move(q)}
                      >
                        <b>{code}</b>
                        <span>{q.title!.slice(code.length + 1)}</span>
                        <small>Lv.{meta.difficulty}</small>
                      </button>
                    </div>
                  ))}
                </div>
              </aside>
              {row ? (
                <div className="qarea">
                  <QuestionPanel
                    key={id}
                    b={row.b}
                    q={row.item}
                    start={() => start(main, [row.item.id])}
                  />
                  <div className="spatial-links">
                    <span>
                      {row.meta.id} · {row.b === main ? '支持图片与投影输入' : '仅支持原始图片'}
                    </span>
                    {row.b === main && (
                      <a
                        target="_blank"
                        rel="noopener noreferrer"
                        href={
                          benchUrl(projection.id) +
                          '?bank=1&suite=dsl&case=' +
                          banks.variants.get('dsl')!.ids[banks.original.ids.indexOf(row.item.id)]
                        }
                      >
                        预览本题投影 <ArrowUpRight size={15} />
                      </a>
                    )}
                  </div>
                </div>
              ) : (
                <div className="empty">
                  没有匹配的题目<button onClick={reset}>显示全部</button>
                </div>
              )}
            </div>
          </>
        )}
        <LocalGuide project={row?.b === extra ? 'mrbench-hard' : 'mrbench'} compact />
      </div>
      {view === 'records' && (
        <div className="section">
          {!records.length && (
            <div className="empty">
              暂无成绩。选择题目并运行模型测试后，可在这里查看答卷和比较结果。
            </div>
          )}
          {records.filter((r) => r.run.local).length > 1 && (
            <p>勾选本地成绩，按相同题目比较不同模型或输入形式。仅统计共同作答的题目。</p>
          )}
          {columns.length >= 2 &&
            (shared.length ? (
              <div className="panel spatial-compare">
                <table aria-label="共同题目成绩">
                  <thead>
                    <tr>
                      <th>共同题目 · {shared.length}</th>
                      {columns.map(({ run }) => (
                        <th key={run.id}>
                          {run.name}
                          <br />
                          <small>
                            {run.protocol} · {run.timeout_seconds}s · {run.id.slice(0, 6)}
                          </small>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {shared.map(({ item }) => (
                      <tr key={item.id}>
                        <th>
                          <button
                            className="text"
                            onClick={() => {
                              reset()
                              select(item.id)
                              tab('questions')
                            }}
                          >
                            {item.title}
                          </button>
                        </th>
                        {columns.map(({ run, answers }) => (
                          <td key={run.id}>{label(answers.get(item.id)!.status)}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <th>答对题数</th>
                      {columns.map(({ run, answers }) => (
                        <th key={run.id}>
                          {shared.filter(({ item }) => answers.get(item.id)?.correct).length} /{' '}
                          {shared.length}
                        </th>
                      ))}
                    </tr>
                  </tfoot>
                </table>
              </div>
            ) : (
              <p role="status">所选成绩没有共同题目，请调整选择。</p>
            ))}
          {records.map(({ b, run }) => (
            <div className="spatial-entry" key={b.id + run.id}>
              {run.local && (
                <input
                  type="checkbox"
                  aria-label={'比较 ' + run.name}
                  checked={compare.includes(run.id)}
                  onChange={(e) =>
                    setCompare(
                      e.target.checked
                        ? [...compare, run.id]
                        : compare.filter((id) => id !== run.id),
                    )
                  }
                />
              )}
              <a className="panel row spatial-record" href={benchUrl(b.id) + '?run=' + run.id}>
                <b>{run.name}</b>
                <span>
                  {b.id === projection.id
                    ? b.suites.find((s) => s.id === run.suite)?.title
                    : '原始图片'}{' '}
                  · {run.date} · {run.id.slice(0, 6)}
                </span>
                <span>
                  {run.correct} / {run.total} 题正确
                </span>
                <ArrowUpRight />
              </a>
            </div>
          ))}
        </div>
      )}
      {view === 'method' && (
        <div className="section">
          <p>
            题目按独立任务计数。{banks.original.ids.length} 道题可用线稿、坐标或两者组合做对照，其余{' '}
            {banks.authored.ids.length} 道使用原始图片。难度沿用题库的五级标注。
          </p>
          {[main, extra, projection].map((b) => (
            <details key={b.id}>
              <summary>{b.title}</summary>
              <Method b={b} />
            </details>
          ))}
        </div>
      )}
    </>
  )
}
