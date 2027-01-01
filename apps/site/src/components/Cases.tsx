import { useEffect, useLayoutEffect, useState } from 'react'
import { ChevronRight, ChevronLeft, ZoomIn, Clock3, Eye, FileText, Play } from 'lucide-react'
import { Dialog, Badge } from './ui'
import { assets, label, sec, type Answer, type Benchmark, type Item } from '../lib/data'
import { bucket, bucketNames, type Column } from '../lib/compare'
import type { Start } from './Experiments'
import { readDrawings } from 'rotation/drawings'
import { ProjectionView } from 'rotation/ui/projection'
import './projections.css'

function Result({ a, name }: { a: Answer; name: string }) {
  const [open, show] = useState(false)
  return (
    <div className="panel answer">
      <h3>
        <Badge name={name} />
        {name}
      </h3>
      <div className="row">
        <strong>
          {a.predicted?.join(', ') ??
            (a.iou != null ? 'IoU ' + a.iou.toFixed(2) : a.response?.slice(0, 40) || '—')}
        </strong>
        <span className={'pill ' + (a.correct ? 'teal' : 'red')}>
          {a.correct ? '✓ ' : '× '}
          {label(a.status)}
        </span>
      </div>
      {a.parts && (
        <p>
          {Object.entries(a.parts)
            .map(
              ([k, ok]) =>
                ((
                  ({ count: '方块数', bends: '直角拐点', match: '辨识' }) as Record<string, string>
                )[k] || k) + (ok ? ' ✓' : ' ×'),
            )
            .join(' · ')}
        </p>
      )}
      {a.difference && <p>误选类型 · {a.difference}</p>}
      <div className="row">
        <small>
          <Clock3 />
          {sec(a.seconds)} {a.checkpoints && ' · ' + a.checkpoints.length + ' 次检查点'}
        </small>
        <button className="text" onClick={() => show(true)}>
          {a.checkpoints ? '回答与时间线' : '查看回答'}
          <ChevronRight />
        </button>
      </div>
      {open && (
        <Dialog title={name} close={() => show(false)}>
          <h3>{a.recovered ? '超时恢复答案' : '最终回答'}</h3>
          <pre>{a.response || label(a.status)}</pre>
          {a.checkpoints && (
            <>
              <h3>检查点时间线</h3>
              <div className="timeline">
                <p>0 s　开始作答</p>
                {a.checkpoints.map((c, i) => (
                  <p key={i}>
                    {sec(c.elapsed_seconds)}　
                    {c.answer == null ? (
                      '查询时间'
                    ) : (
                      <>
                        暂存 · {c.valid ? (c.correct ? '正确' : '错误') : '无效'}
                        <code>{c.answer}</code>
                      </>
                    )}
                  </p>
                ))}
                <p>
                  {sec(a.seconds)}　{label(a.status)}
                </p>
              </div>
              <small>正误来自离线复核，作答时模型无法获得反馈。</small>
            </>
          )}
        </Dialog>
      )}
    </div>
  )
}
function Diagram({ q, b, zoom }: { q: Item; b: Benchmark; zoom: () => void }) {
  const file = assets(b, q.image!)
  const count = ['combined', 'discrimination'].includes(q.ability || '')
    ? 5
    : ['chirality', 'rotation'].includes(q.ability || '')
      ? 2
      : 1
  if (
    count === 1 ||
    !['diagnostic-v1', 'projection-v1', 'authored-v1', 'structures-v1'].includes(b.dataset)
  )
    return (
      <button className="questionImg" onClick={zoom}>
        <img alt="原始题图" src={file} />
      </button>
    )
  // Rotation composites are 542 px wide. Keep both 256 px views together.
  const labels = count === 5 ? ['目标', 'A', 'B', 'C', 'D'] : ['A', 'B']
  return (
    <div className={'views views' + count}>
      {labels.map((name, row) => (
        <button className="objectView" key={name} onClick={zoom}>
          <b>{name}</b>
          <span className="pair">
            {[10, 276].map((x) => (
              <span
                key={x}
                style={{
                  backgroundImage: `url(${file})`,
                  backgroundSize: `211.719% ${(296 * count + 10) / 2.56}%`,
                  backgroundPosition: `${(x * 100) / 286}% ${((row * 296 + 40) * 100) / (count * 296 - 246)}%`,
                }}
              />
            ))}
          </span>
        </button>
      ))}
    </div>
  )
}
export default function Cases({
  b,
  items,
  suite,
  columns,
  initial,
  start,
}: {
  b: Benchmark
  items: Item[]
  suite?: string
  columns: Column[]
  initial: { ability: string; filter: string }
  start: Start
}) {
  const [ability, A] = useState(initial.ability),
    [level, L] = useState(''),
    [group, G] = useState(initial.filter)
  const structured = b.id === 'mrbench-structures'
  const [id, select] = useState(() => {
    const requested = new URLSearchParams(location.search).get('case') || ''
    return structured
      ? (items.find((q) => q.pairId === requested.toLowerCase())?.id ?? requested)
      : requested
  })

  const [missing, setMissing] = useState(() => !!id && !items.some((q) => q.id === id))
  const filtered = items.filter(
    (q) =>
      (!ability || q.ability === ability) &&
      (!level || level === q.difficulty) &&
      (!group || bucket(columns, q.id) === Number(group)),
  )
  const q = filtered.find((x) => x.id === id) ?? filtered[0]
  const index = filtered.indexOf(q)
  function move(next: Item) {
    if (!next) return
    const url = new URL(location.href)
    if (suite) {
      url.searchParams.set('bank', '1')
      url.searchParams.set('suite', suite)
    }
    setMissing(false)
    url.searchParams.set('case', structured ? next.pairId!.toUpperCase() : next.id)
    history.replaceState(null, '', url)
    select(next.id)
  }
  // Keep deep links and the visible selection in sync before the first paint.
  useLayoutEffect(() => {
    const url = new URL(location.href)
    if (suite && (id || url.searchParams.has('suite'))) {
      url.searchParams.set('bank', '1')
      url.searchParams.set('suite', suite)
    }
    if (id && q?.id !== id) {
      url.searchParams.delete('case')
      select('')
    }
    if (url.href !== location.href) history.replaceState(null, '', url)
  }, [id, q?.id, suite])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        document.querySelector('dialog[open]') ||
        (e.target as Element).matches('select,input,textarea') ||
        e.altKey ||
        e.metaKey
      )
        return
      if (e.key === 'ArrowLeft') move(filtered[index - 1])
      if (e.key === 'ArrowRight') move(filtered[index + 1])
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  useEffect(() => {
    const active = document.querySelector<HTMLElement>('.numbers .active'),
      nums = active?.parentElement
    if (active && nums) {
      nums.scrollLeft = active.offsetLeft - nums.clientWidth / 2 + active.clientWidth / 2
      nums.scrollTop = active.offsetTop - nums.clientHeight / 2 + active.clientHeight / 2
    }
  }, [q])
  const options = (field: 'difficulty' | 'ability') =>
    [...new Set(items.map((q) => q[field]).filter(Boolean))].map((k) => (
      <option value={k} key={k}>
        {label(k!)}
      </option>
    ))
  function clear() {
    A('')
    G('')
    L('')
  }

  return (
    <>
      {missing && <p role="status">链接中的题目不在当前范围，已返回本组第一题。</p>}
      <div className="caseFilters">
        {options('ability').length > 0 && (
          <select value={ability} aria-label="能力" onChange={(e) => A(e.target.value)}>
            <option value="">全部能力</option>
            {options('ability')}
          </select>
        )}
        {options('difficulty').length > 0 && (
          <select value={level} aria-label="难度" onChange={(e) => L(e.target.value)}>
            <option value="">全部难度</option>
            {options('difficulty')}
          </select>
        )}
        {columns.length === 2 && (
          <select value={group} aria-label="表现" onChange={(e) => G(e.target.value)}>
            <option value="">全部表现</option>
            {bucketNames(columns).map((name, i) => (
              <option key={i} value={i}>
                {name}
              </option>
            ))}
          </select>
        )}
        {(ability || level || group) && (
          <button className="text" onClick={clear}>
            清除筛选
          </button>
        )}
        <span className="actions push">
          {filtered.length > 1 && (b.scoring !== 'mrbench' || b.dataset === 'structures-v1') && (
            <button
              className="compact"
              onClick={() =>
                start(
                  b,
                  filtered.map((q) => q.id),
                )
              }
            >
              测试所选 {filtered.length} 题
            </button>
          )}
          <button
            className="square"
            disabled={index <= 0}
            onClick={() => move(filtered[index - 1])}
            aria-label="上一题"
          >
            <ChevronLeft />
          </button>
          <b>
            {index + 1} / {filtered.length}
          </b>
          <button
            className="square"
            disabled={index >= filtered.length - 1}
            onClick={() => move(filtered[index + 1])}
            aria-label="下一题"
          >
            <ChevronRight />
          </button>
        </span>
      </div>
      {!q ? (
        <div className="empty">
          没有匹配的题目<button onClick={clear}>显示全部</button>
        </div>
      ) : (
        <div className="casegrid">
          <aside className="caseNav panel">
            <div className="row">
              <b>题号</b>
              <small>{filtered.length} 题</small>
            </div>
            <div className="numbers">
              {filtered.map((x) => (
                <button
                  key={x.id}
                  onClick={() => move(x)}
                  className={q.id === x.id ? 'active' : ''}
                >
                  {['authored-v1', 'structures-v1'].includes(b.dataset) && x.title
                    ? x.title.split(' ')[0]
                    : String(items.indexOf(x) + 1).padStart(2, '0')}
                  <span>
                    {columns.map((c) => (
                      <i
                        key={c.run.id}
                        className={c.data.results[x.id].correct ? 'pass' : 'fail'}
                      />
                    ))}
                  </span>
                </button>
              ))}
            </div>
            {columns.length > 0 && (
              <small>
                圆点依次对应模型答卷
                <br />
                绿色正确，红色未答对
              </small>
            )}
          </aside>
          <div className="qarea">
            <QuestionPanel b={b} q={q} number={items.indexOf(q) + 1} start={start} />
            <div className="two answergrid">
              {columns.map((c) => (
                <Result key={c.run.id + q.id} a={c.data.results[q.id]} name={c.run.name} />
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  )
}

export function QuestionPanel({
  b,
  q,
  number,
  embedded,
  start,
}: {
  b: Benchmark
  q: Item
  number?: number
  embedded?: boolean
  start: Start
}) {
  const [dialog, show] = useState('')
  const lines = q.prompt.split('\n')
  return (
    <>
      <section className="panel question">
        {!embedded && (
          <>
            <div className="row">
              <h3>
                {number && !['structures-v1', 'authored-v1'].includes(b.dataset) && (
                  <small>#{number}</small>
                )}
                {q.title || label(q.ability || '')}{' '}
                {b.dataset === 'authored-v1' && (
                  <span className="pill">{label(q.ability || '')}</span>
                )}
                {q.difficulty && <span className="pill">{label(q.difficulty)}</span>}
              </h3>
              {q.image && (
                <button className="square" aria-label="放大图片" onClick={() => show('原始题图')}>
                  <ZoomIn />
                </button>
              )}
            </div>
            <p className="verbatim">
              {b.dataset === 'structures-v1'
                ? q.prompt.split('\n\n')[0]
                : q.image || q.modality === 'dsl'
                  ? lines.slice(0, lines[1]?.startsWith('A.') ? 2 : 1).join('\n')
                  : q.prompt}
            </p>
          </>
        )}
        {q.modality === 'dsl' && (
          <>
            <small>按投影 DSL 重绘，模型只收到文本。可在完整提示词中查看坐标。</small>
            <div className="projection-grid">
              {readDrawings(q.prompt).map(({ label, view, dsl }) => (
                <figure key={label + view}>
                  <figcaption>
                    {label} · {view}
                  </figcaption>
                  <ProjectionView dsl={dsl} title={label + ' 视图 ' + view} />
                </figure>
              ))}
            </div>
          </>
        )}
        {q.modality === 'both' && <small>模型同时收到以下题图和完整提示词中的投影 DSL。</small>}
        {q.image && <Diagram b={b} q={q} zoom={() => show('原始题图')} />}
        <div className="row">
          <div className="actions">
            {!embedded && (
              <button className="text" onClick={() => show('原始提示词')}>
                <FileText />
                完整提示词
              </button>
            )}
            {embedded && q.image && (
              <button className="text" onClick={() => show('原始题图')}>
                <ZoomIn />
                放大图片
              </button>
            )}
            <button className="text" onClick={() => show('参考答案')}>
              <Eye />
              查看答案
            </button>
          </div>
          {!embedded && (b.scoring !== 'mrbench' || b.dataset === 'structures-v1') && (
            <button className="compact" onClick={() => start(b, [q.id])}>
              <Play />
              测试本题
            </button>
          )}
        </div>
      </section>
      {dialog && (
        <Dialog title={dialog} close={() => show('')} kind="wide">
          {dialog === '原始题图' ? (
            <img className="zoom" src={assets(b, q.image!)} alt="原始题图" />
          ) : (
            <pre>{dialog === '原始提示词' ? q.prompt : q.answer}</pre>
          )}
        </Dialog>
      )}
    </>
  )
}
