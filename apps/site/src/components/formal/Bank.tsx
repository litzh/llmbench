import { useEffect, useRef, useState } from 'react'
import {
  ArrowUpRight,
  Bot,
  Box,
  Boxes,
  ChevronLeft,
  ChevronRight,
  FileText,
  List,
  Route,
  Search,
} from 'lucide-react'
import { prompt as boxPrompt } from '@llmbench/blackbox/protocol'
import type { Task } from 'rotation/family'
import { assets, base, benchUrl, type Benchmark, type Item } from '../../lib/data'
import { formalProjects, formalProjectUrl } from '../../lib/formal'
import {
  loadFormalQuestions,
  resolveFormalQuestion,
  type FormalQuestion,
} from '../../lib/formalQuestions'
import type { Library } from '../../lib/local'
import { inputNames, taskOptions, modes, type InputMode } from '../../lib/spatial'
import { Dialog, Method, Tabs } from '../ui'
import { CopyText } from '../WorkPrompt'
import LiveSetup from '../Live'
import { MazeViewer } from '../switchmaze/MazeViewer'
import SingleBox from '../blackbox/SingleBox'
import { puzzles } from '../blackbox/registry'
import { QuestionPanel } from '../Cases'
import { StructureTry } from '../StructureTry'
import Records from './Records'

const icons = { switchmaze: Route, blackbox: Box, 'mrbench-structures': Boxes }
const tabs = { question: '题目', records: '测试记录', method: '评测说明' }
type Props = { b: Benchmark; lib: Library }

export default function FormalBank({ b, lib }: Props) {
  const [rows, setRows] = useState<FormalQuestion[]>()
  const [error, fail] = useState('')
  useEffect(() => {
    let ignore = false
    loadFormalQuestions(b).then(
      (items) => {
        if (!ignore) setRows(items)
      },
      (err) => {
        if (!ignore) fail(String(err))
      },
    )
    return () => {
      ignore = true
    }
  }, [b])
  return (
    <div className="fc-bank">
      <div className="fc-bar">
        <a href={base}>
          <ChevronLeft />
          正式测试
        </a>
        <div className="fc-projects" role="group" aria-label="切换正式项目">
          {formalProjects.map(({ id, name }) => {
            const Icon = icons[id]
            return (
              <a
                key={id}
                href={formalProjectUrl(id)}
                aria-current={b.id === id ? 'page' : undefined}
              >
                <Icon />
                {name}
              </a>
            )
          })}
        </div>
        <a href={benchUrl(b.id === 'mrbench-structures' ? 'mrbench' : b.id)}>
          专项工作台
          <ArrowUpRight />
        </a>
      </div>
      {error ? (
        <p role="alert">{error}</p>
      ) : rows ? (
        <Browser b={b} lib={lib} rows={rows} />
      ) : (
        <p role="status">正在加载题库…</p>
      )}
    </div>
  )
}

function Browser({ b, lib, rows }: Props & { rows: FormalQuestion[] }) {
  const params = new URLSearchParams(location.search)
  const requested = params.get('case')
  const [id, pick] = useState(
    () => resolveFormalQuestion(rows, requested)?.id ?? (requested ? '' : rows[0]?.id),
  )
  const [query, search] = useState('')
  const [difficulty, filter] = useState('')
  const [tag, setTag] = useState('')
  const [expanded, expand] = useState(false)
  const [busy, setBusy] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const keyword = query.trim().toLowerCase()
  const filtered = rows.filter(
    (r) =>
      (!difficulty || r.difficulty === difficulty) &&
      (!tag || r.tags.includes(tag)) &&
      [r.id, r.title, r.difficulty, ...r.tags].join(' ').toLowerCase().includes(keyword),
  )
  const row = filtered.find((r) => r.id === id) ?? (id ? filtered[0] : undefined)
  const index = row ? filtered.indexOf(row) : -1
  function move(r: FormalQuestion) {
    if (!r || busy) return
    pick(r.id)
    expand(false)
  }
  function reset() {
    search('')
    filter('')
    setTag('')
    if (!id) pick(rows[0].id)
  }
  useEffect(() => {
    const current = list.current?.querySelector<HTMLElement>('[aria-current="true"]')
    if (!current || !list.current) return
    const box = list.current
    if (
      current.offsetTop < box.scrollTop ||
      current.offsetTop + current.offsetHeight > box.scrollTop + box.clientHeight
    )
      box.scrollTop = current.offsetTop - (box.clientHeight - current.offsetHeight) / 2
  }, [row, expanded, index])
  const levels = [...new Set([...rows].sort((a, b) => a.level - b.level).map((r) => r.difficulty))]
  return (
    <div className="fc-grid">
      <aside className={'fc-rail panel' + (expanded ? ' expanded' : '')}>
        <div className="fc-rail-title">
          <List />
          <h2>题目列表</h2>
          <span>{filtered.length} 题</span>
        </div>
        <button className="fc-expand" aria-expanded={expanded} onClick={() => expand(!expanded)}>
          <List />
          题目列表 · {filtered.length} 题 <span>{expanded ? '收起' : '筛选与选题'}</span>
        </button>
        <div className="fc-filters">
          <label className="fc-search">
            <Search />
            <input
              aria-label="搜索题目"
              disabled={busy}
              type="search"
              placeholder="搜索题号或题名"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          <div>
            <select
              aria-label="筛选难度"
              disabled={busy}
              value={difficulty}
              onChange={(e) => filter(e.target.value)}
            >
              <option value="">全部难度</option>
              {levels.map((level) => (
                <option key={level}>{level}</option>
              ))}
            </select>
            <select
              aria-label="筛选标签"
              disabled={busy}
              value={tag}
              onChange={(e) => setTag(e.target.value)}
            >
              <option value="">全部标签</option>
              {[...new Set(rows.flatMap((r) => r.tags))].map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="fc-list" ref={list}>
          {filtered.map((r) => (
            <button
              key={r.id}
              aria-current={r === row ? 'true' : undefined}
              disabled={busy}
              title={r.title}
              onClick={() => move(r)}
            >
              <code>{r.id}</code>
              <span>{r.title}</span>
              <small>{r.difficulty}</small>
            </button>
          ))}
          {!filtered.length && <button onClick={reset}>清空筛选</button>}
        </div>
      </aside>
      {row ? (
        <Sheet
          key={row.id}
          {...{ b, lib, row, busy, setBusy }}
          position={index + 1}
          total={filtered.length}
          prev={index > 0 ? () => move(filtered[index - 1]) : undefined}
          next={index + 1 < filtered.length ? () => move(filtered[index + 1]) : undefined}
        />
      ) : (
        <section className="fc-empty panel">
          <p role="status">{filtered.length ? '本项目中没有该题号' : '没有匹配的题目'}</p>
          <button onClick={reset}>查看全部题目</button>
        </section>
      )}
    </div>
  )
}

function stem(row: FormalQuestion, paper: Item) {
  if (paper.maze) {
    const rule =
      paper.variant === 'release'
        ? '松发开关在离开时生效。'
        : row.tags.includes('双色开关')
          ? '双色开关按各自的顺序交替触发。'
          : '踩下开关会翻转同色墙的通行状态。'
    return '从 S 出发，用尽可能少的步数到达 G。' + rule + '仅提交由 U、D、L、R 组成的移动序列。'
  }
  if (row.limit)
    return (
      paper.prompt.split('\n')[0] +
      ' 最多查询 ' +
      row.limit +
      ' 次，推断函数 F 的规律，再预测新输入的输出。'
    )
  if (paper.ability === 'combined')
    return '观察目标结构，数出单位方块和直角拐点（仅有两个面邻居且方向垂直）的数量。从 A、B、C、D 中选出可旋转平移至重合的一项，不允许镜像。'
  return paper.prompt.split('\n')[0]
}

type SheetProps = Props & {
  row: FormalQuestion
  busy: boolean
  setBusy: (v: boolean) => void
  position: number
  total: number
  prev?: () => void
  next?: () => void
}
function Sheet({ b, lib, row, busy, setBusy, position, total, prev, next }: SheetProps) {
  const [tab, change] = useState('question')
  const [showPrompt, show] = useState(false)
  const [setup, open] = useState(false)
  const [variant, choose] = useState(() => {
    const url = new URLSearchParams(location.search)
    const requested = url.get('case')?.toLowerCase()
    const v =
      url.get('variant') || [...row.variants.values()].find((q) => q.id === requested)?.variant
    return v && row.variants.has(v) ? v : 'combined-original'
  })
  const [task, mode] = variant.split('-') as [Task, InputMode]
  const paper = row.variants.get(variant) ?? row.item
  const box = b.id === 'blackbox' ? puzzles.find((p) => p.id === row.nativeId) : undefined
  const original = box ? boxPrompt(box, 600) : paper.prompt
  useEffect(() => {
    const url = new URL(location.href)
    url.searchParams.set('case', row.id)
    if (row.variants.size && variant !== 'combined-original')
      url.searchParams.set('variant', variant)
    else url.searchParams.delete('variant')
    if (url.href !== location.href) history.replaceState(null, '', url)
  }, [row, variant])
  return (
    <section className="fc-sheet panel" aria-label="单题测试">
      <header className="fc-header">
        <div className="fc-ident">
          <div>
            <code>{row.id}</code>
            <h1>{row.title}</h1>
          </div>
          <div className="fc-tags">
            <span>{row.difficulty}</span>
            {row.tags.map((t) => (
              <span key={t}>{t}</span>
            ))}
          </div>
        </div>
        <div className="fc-controls">
          <div className="fc-pager">
            <button className="square" aria-label="上一题" disabled={!prev || busy} onClick={prev}>
              <ChevronLeft />
            </button>
            <span>
              {position} / {total}
            </span>
            <button className="square" aria-label="下一题" disabled={!next || busy} onClick={next}>
              <ChevronRight />
            </button>
          </div>
          <button
            className="primary"
            disabled={busy}
            onClick={() => {
              change('question')
              open(true)
            }}
          >
            <Bot />
            {busy ? '测试中' : '测试本题'}
          </button>
        </div>
      </header>
      <div className="fc-tabs">
        <Tabs items={tabs} value={tab} change={change} />
        <div className="fc-prompt">
          <button className="compact" onClick={() => show(true)}>
            <FileText />
            完整题面
          </button>
          <CopyText key={paper.id} text={original} label="复制题目" />
        </div>
      </div>
      <div className="fc-body" hidden={tab !== 'question'}>
        <p className="fc-stem">{stem(row, paper)}</p>
        <div className="fc-stage">
          {paper.maze ? (
            <MazeViewer question={paper} embedded inactive={tab !== 'question'} />
          ) : box ? (
            <SingleBox
              b={b}
              lib={lib}
              nativeId={row.nativeId}
              code={row.id}
              setup={setup}
              closeSetup={() => open(false)}
              onBusy={setBusy}
              onNext={next}
            />
          ) : (
            <>
              <div className="fc-variants">
                <label>
                  问题
                  <select
                    aria-label="选择问题"
                    value={task}
                    onChange={(e) => choose(e.target.value + '-' + mode)}
                  >
                    {taskOptions.map(([key, title]) => (
                      <option key={key} value={key} disabled={!row.variants.has(key + '-' + mode)}>
                        {title}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  输入
                  <select
                    aria-label="选择输入"
                    value={mode}
                    onChange={(e) => choose(task + '-' + e.target.value)}
                  >
                    {modes.map((key) => (
                      <option key={key} value={key} disabled={!row.variants.has(task + '-' + key)}>
                        {inputNames[key]}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <QuestionPanel key={paper.id} b={b} q={paper} embedded start={() => open(true)} />
              {(task === 'combined' || task === 'discrimination') && (
                <StructureTry key={'try-' + paper.id} item={paper} b={b} />
              )}
            </>
          )}
        </div>
      </div>
      {tab === 'records' && <Records b={b} lib={lib} row={row} paper={paper} />}
      {tab === 'method' && <Method b={b} />}
      {showPrompt && (
        <Dialog title={row.id + ' · 完整题面'} close={() => show(false)} kind="wide">
          <CopyText text={original} label="复制题目" />
          <pre>{original}</pre>
          {paper.image && <img className="zoom" src={assets(b, paper.image)} alt="原始题图" />}
        </Dialog>
      )}
      {setup && !box && (
        <LiveSetup
          b={b}
          lib={lib}
          ids={[paper.id]}
          questionCode={row.id}
          close={() => open(false)}
        />
      )}
    </section>
  )
}
