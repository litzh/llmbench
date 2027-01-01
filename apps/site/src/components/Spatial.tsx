import { matchesDataset } from '@llmbench/engine/types'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Bot, ChevronLeft, ChevronRight, ArrowUpRight } from 'lucide-react'
import type { Task } from 'rotation/family'
import { questionLink } from '../lib/questionLinks'
import { StructureTry } from './StructureTry'
import { assets, benchUrl, label, load, type Benchmark, type Item } from '../lib/data'
import { loadBank, asRun } from '../lib/live'
import type { Library } from '../lib/local'
import { useModelLabels } from '../lib/model'
import {
  type InputMode,
  inputNames,
  taskOptions,
  modes,
  pickStructures,
  isSpatialReport,
  spatialBanks,
  spatialTitle,
  type SpatialBanks,
} from '../lib/spatial'
import { BenchmarkCrumb, Intro, Method, Tabs } from './ui'
import { QuestionPanel } from './Cases'
import type { Start } from './Experiments'
import { useModelTestLink } from './ModelTest'
import LocalGuide from './LocalGuide'
import './spatial.css'

async function readSpatial({ main, ids }: SpatialBanks) {
  const bank = await loadBank(main)
  const byStructure = new Map<string, Map<string, Item>>()
  for (const q of bank.questions) {
    const variants = byStructure.get(q.pairId!) ?? new Map<string, Item>()
    variants.set(q.variant!, { ...q, answer: bank.keys[q.id].answer })
    byStructure.set(q.pairId!, variants)
  }
  return ids.map((id) => {
    const variants = byStructure.get(id)!
    const item = variants.get('combined-original')!
    return {
      item,
      variants,
      code: id.toUpperCase(),
      tags: item.tags ?? [],
      level: item.difficulty?.slice(3),
    }
  })
}
type Archived = { id: string; source: string; target: string | null; projections?: string[] }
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
  const { main, archived, ids } = banks
  const [rows, setRows] = useState<Row[]>([])
  const [error, fail] = useState(false)
  const [notice, setNotice] = useState('')
  const [task, setTask] = useState<Task>('combined')
  const [mode, setMode] = useState<InputMode>('original')
  const [compare, setCompare] = useState<string[]>([])
  const [view, tab] = useState('questions')
  const [selected, setSelected] = useState<string[]>([])
  const [current, select] = useState('')
  const [tag, setTag] = useState(''),
    [level, setLevel] = useState(''),
    [query, search] = useState(''),
    [status, setStatus] = useState('')
  const nav = useRef<HTMLDivElement>(null)
  const { localLabels } = useModelLabels()
  const launch = () => {
    const chosen = selected.length ? selected : visible
    if (!rows.length) return start(main)
    if (!chosen.length) return
    const hasFilter =
      chosen.length !== ids.length || selected.length || task !== 'combined' || mode !== 'original'
    const suite = banks.variants.get(task + '-' + mode)
    const requested = suite?.ids.filter((id) => chosen.includes(banks.canonical.get(id)!))
    start(main, hasFilter ? (requested?.length === chosen.length ? requested : chosen) : undefined)
  }
  useModelTestLink(rows.length > 0, launch)
  useEffect(() => {
    let active = true
    const params = new URLSearchParams(location.search)
    // Old result links are handled by the per-dataset report after hydration.
    if (isSpatialReport(params)) return
    readSpatial(banks)
      .then(async (data) => {
        const requested = params.get('case')?.toLowerCase()
        let id = requested && banks.canonical.get(requested)
        let message = ''
        if (requested && !id) {
          const entries = await load<Archived[]>(assets(main, 'archive.json'))
          const old = entries.find(
            (r) =>
              r.id.toLowerCase() === requested ||
              r.source.endsWith('/' + requested) ||
              r.projections?.includes(requested),
          )
          if (old?.target) {
            id = old.target.toLowerCase()
            message = '该链接对应的历史题已归档，当前展示关联结构 ' + old.target + '。'
          } else
            message = old ? '该题缺少完整坐标，已归档。' : '找不到链接中的题目，已显示完整题库。'
        }
        if (!active) return
        const condition = requested ? banks.conditions.get(requested) : undefined
        const task = params.get('task') as Task
        const mode = params.get('input') as InputMode
        if (condition) {
          setTask(condition.task)
          setMode(condition.mode)
        }
        if (taskOptions.some(([k]) => k === task)) setTask(task)
        if (modes.includes(mode)) setMode(mode)
        setNotice(message)
        select(id || '')
        setRows(data)
      })
      .catch(() => {
        if (active) fail(true)
      })
    return () => {
      active = false
    }
  }, [banks])
  const records = [main, ...archived]
    .flatMap((b) => [
      ...lib.records.flatMap((r) =>
        r.kind === 'live' &&
        r.benchmark === b.id &&
        matchesDataset(r.experiment, b) &&
        r.experiment.predictions.length
          ? [{ b, run: asRun(r, localLabels(r).title) }]
          : [],
      ),
      ...b.runs.map((run) => ({ b, run })),
    ])
    .sort((a, b) => b.run.date.localeCompare(a.run.date))
  const tested = new Set(
    records
      .filter((r) => r.b === main)
      .flatMap(({ b, run }) => {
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
    ({ tags, code, level: difficulty, item: q }) =>
      (!level || level === difficulty) &&
      (!tag || tags.includes(tag)) &&
      (!status ||
        (status === 'picked'
          ? selected.includes(q.id)
          : tested.has(q.id) === (status === 'done'))) &&
      [code, q.title, ...tags].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  )
  const row = filtered.find((r) => r.item.id === current) ?? filtered[0]
  const index = filtered.indexOf(row)
  const id = row?.item.id
  const paper = row?.variants.get(task + '-' + mode)
  const reference = columns[0]?.run
  const activeTask = reference?.suite.split('-')[0]
  function move(next?: Item) {
    if (next) {
      setNotice('')
      select(next.id)
    }
  }
  useEffect(() => {
    if (!rows.length) return
    const url = new URL(location.href)
    if (
      id &&
      (task !== 'combined' ||
        mode !== 'original' ||
        current ||
        tag ||
        level ||
        query ||
        status ||
        url.searchParams.has('case'))
    )
      url.searchParams.set('case', id.toUpperCase())
    else url.searchParams.delete('case')
    if (task === 'combined') url.searchParams.delete('task')
    else url.searchParams.set('task', task)
    if (mode === 'original') url.searchParams.delete('input')
    else url.searchParams.set('input', mode)
    if (url.href !== location.href) history.replaceState(history.state, '', url)
    if (id && current && id !== current) select(id)
    const el = nav.current?.querySelector<HTMLElement>('.is-current')
    if (el && nav.current) {
      const n = nav.current
      n.scrollTop = el.offsetTop - (n.clientHeight - el.offsetHeight) / 2
      n.scrollLeft = el.offsetLeft - (n.clientWidth - el.offsetWidth) / 2
    }
  }, [id, current, rows, view, index, tag, level, query, status, task, mode, paper])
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
    setTag('')
    setLevel('')
    setStatus('')
    search('')
  }
  const visible = filtered.map((r) => r.item.id)
  const all = visible.length > 0 && visible.every((x) => selected.includes(x))
  function toggle(scope: string[], checked: boolean) {
    setSelected((old) => pickStructures(ids, old, scope, checked))
  }
  const scope = selected.length ? selected : visible
  const unsupported = scope.some(
    (id) => !rows.find((r) => r.item.id === id)?.variants.has(task + '-' + mode),
  )
  return (
    <>
      <BenchmarkCrumb b={main} />
      <Intro
        title={spatialTitle}
        desc={ids.length + ' 道结构题 · 同一个立体结构可以计数、辨识或重建。'}
      >
        <div className="actions">
          {scope.length > 0 && !unsupported && task === 'combined' && mode === 'original' && (
            <a
              className="bench-action"
              href={questionLink('mrbench-all', scope)}
              title="使用 Web Harness 测试综合三问，可在题库继续选题"
            >
              到题库配置 · {scope.length} 题 <ArrowUpRight size={15} />
            </a>
          )}
          <button
            className="primary"
            disabled={!scope.length || unsupported}
            onClick={launch}
            title="使用 MRBench 专项协议，可对比多种输入形式"
          >
            <Bot />
            {selected.length
              ? '测试已选 ' + selected.length + ' 题'
              : visible.length !== ids.length
                ? '测试筛选结果 ' + visible.length + ' 题'
                : '模型测试'}
          </button>
        </div>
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
            {notice && <p role="status">{notice}</p>}
            {unsupported && (
              <p role="alert">所选结构未全部支持当前作答方式，请更换作答方式或调整选择。</p>
            )}
            <div className="caseFilters">
              <input
                type="search"
                aria-label="搜索空间题"
                value={query}
                placeholder="题号、名称或标签"
                onChange={(e) => search(e.target.value)}
              />
              <select aria-label="标签" value={tag} onChange={(e) => setTag(e.target.value)}>
                <option value="">全部标签</option>
                {[...new Set(rows.flatMap((r) => r.tags))].map((a) => (
                  <option key={a} value={a}>
                    {a}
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
              {(tag || level || query || status) && (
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
                    <>
                      <button
                        className="text"
                        onClick={() => {
                          reset()
                          setStatus('picked')
                        }}
                      >
                        查看已选 ({selected.length})
                      </button>
                      <button
                        className="text"
                        onClick={() => {
                          setSelected([])
                          if (status === 'picked') setStatus('')
                        }}
                      >
                        清空
                      </button>
                    </>
                  )}
                </div>
                <div className="numbers" ref={nav}>
                  {filtered.map(({ item: q, code, level }) => (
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
                        <small>Lv.{level}</small>
                      </button>
                    </div>
                  ))}
                </div>
              </aside>
              {row ? (
                <div className="qarea">
                  <div className="spatial-controls">
                    <label>
                      问题
                      <select
                        aria-label="预览问题"
                        value={task}
                        onChange={(e) => setTask(e.target.value as Task)}
                      >
                        {taskOptions.map(([key, title]) => (
                          <option
                            key={key}
                            value={key}
                            disabled={!row.variants.has(key + '-' + mode)}
                          >
                            {title}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      输入
                      <select
                        aria-label="预览输入"
                        value={mode}
                        onChange={(e) => setMode(e.target.value as InputMode)}
                      >
                        {modes.map((key) => (
                          <option key={key} value={key}>
                            {inputNames[key]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div>
                      {row.tags.map((t) => (
                        <button
                          key={t}
                          className="pill"
                          aria-pressed={t === tag}
                          onClick={() => setTag(t === tag ? '' : t)}
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                  </div>
                  {paper ? (
                    <>
                      <QuestionPanel
                        key={paper.id}
                        b={main}
                        q={paper}
                        start={() => start(main, [paper.id])}
                      />
                      {(task === 'combined' || task === 'discrimination') && (
                        <StructureTry key={'try-' + paper.id} b={main} item={paper} />
                      )}
                    </>
                  ) : (
                    <p>本结构不支持该项问题。</p>
                  )}
                </div>
              ) : (
                <div className="empty">
                  没有匹配的题目<button onClick={reset}>显示全部</button>
                </div>
              )}
            </div>
          </>
        )}
        <LocalGuide project="mrbench-structures" compact />
      </div>
      {view === 'records' && (
        <div className="section">
          {!records.length && (
            <div className="empty">
              暂无成绩。选择题目并运行模型测试后，可在这里查看答卷和比较结果。
            </div>
          )}
          {records.filter((r) => r.run.local && r.b === main).length > 1 && (
            <p>
              勾选问题、协议和时限相同的本地成绩，比较不同模型或输入形式。仅统计共同作答的题目。
            </p>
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
              {run.local && b === main && (
                <input
                  type="checkbox"
                  aria-label={'比较 ' + run.name}
                  disabled={
                    !!reference &&
                    (run.suite.split('-')[0] !== activeTask ||
                      run.protocol !== reference.protocol ||
                      run.timeout_seconds !== reference.timeout_seconds)
                  }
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
                  {b !== main ? '归档 · ' : ''}
                  {b.suites.find((s) => s.id === run.suite)?.title} · {run.date} ·{' '}
                  {run.id.slice(0, 6)}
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
          <Method b={main} />
        </div>
      )}
    </>
  )
}
