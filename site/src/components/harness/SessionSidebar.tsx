import { useWorkbench } from '../../lib/workbenchHost'
import {
  Layers,
  PenTool,
  BookCheck,
  Plug,
  SlidersHorizontal,
  Library,
  PanelsTopLeft,
} from 'lucide-react'
import { useState, useRef, useEffect, useMemo } from 'react'
import {
  ChevronDown,
  Columns2,
  Database,
  FlaskConical,
  MessageSquare,
  Plus,
  Search,
  Files,
  X,
  Ellipsis,
  TextCursorInput,
  Trash2,
  CopyPlus,
  Download,
  ListChecks,
  MessageSquarePlus,
  CheckCircle2,
  AlertCircle,
  Square,
  SquareCheck,
  FlaskRound,
  CircleDashed,
  Settings2,
  LibraryBig,
  ChartNoAxesColumn,
  ClipboardList,
} from 'lucide-react'
import { builtinScenarios } from '../../../../packages/engine/harness/index.ts'
import type { HarnessRunSummary } from '../../lib/harnessStore'
import type { Experiments } from '../../lib/experimentTypes'
import type { DeskView } from './ExperimentDesk'

export type RowAction = 'edit' | 'duplicate' | 'delete' | 'export'

export function RecordMenu({ action }: { action: (key: RowAction) => void }) {
  return (
    <div className="wh-floating-list wh-actions-menu">
      <button onClick={() => action('edit')}>
        <TextCursorInput size={16} />
        重命名
      </button>
      <button onClick={() => action('duplicate')}>
        <CopyPlus size={16} />
        复制配置并新建
      </button>
      <button onClick={() => action('export')}>
        <Download size={16} />
        导出 JSON
      </button>
      <button className="danger" onClick={() => action('delete')}>
        <Trash2 size={16} />
        删除记录
      </button>
    </div>
  )
}

export function usePopup() {
  const [popup, setPopup] = useState('')
  useEffect(() => {
    if (!popup) return
    function close(event: Event) {
      if (
        event.target instanceof Element &&
        !event.target.closest('.wh-popover:has(.wh-floating-list)')
      )
        setPopup('')
    }
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') setPopup('')
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', escape)
    }
  }, [popup])
  return { popup, setPopup, toggle: (id: string) => setPopup(popup === id ? '' : id) }
}

function group(ts: number) {
  const day = new Date(ts)
  const now = new Date()
  if (day.toDateString() === now.toDateString()) return '今天'
  now.setDate(now.getDate() - 1)
  if (day.toDateString() === now.toDateString()) return '昨天'
  now.setDate(now.getDate() - 6)
  return day >= now ? '过去 7 天' : '更早'
}

export default function SessionSidebar({
  items,
  busy,
  current,
  create,
  load,
  action,
  manage,
  close,
  compare,
  merge,
  settings,
  presets,
  desk,
  experiments,
  navigate,
}: {
  items: HarnessRunSummary[]
  busy: boolean
  current?: string
  create: (id?: string) => void
  load: (id: string) => void
  action: (id: string, key: RowAction) => void
  manage: () => void
  close: () => void
  compare: (ids: string[]) => void
  merge: (ids: string[]) => void
  settings: () => void
  presets: () => void
  desk?: DeskView
  experiments: Experiments
  navigate: (view?: DeskView) => void
}) {
  const local = useWorkbench()
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<string[] | null>(null)
  const { popup, setPopup, toggle } = usePopup()
  const scroll = useRef<HTMLDivElement>(null)
  const [above, setAbove] = useState(false)
  const query = search.trim().toLowerCase()
  const matches = (...parts: string[]) => parts.some((s) => s.toLowerCase().includes(query))
  const progress = useMemo(() => {
    const completed = new Map<string, Set<string>>()
    for (const row of experiments.rows) {
      if (row.status === 'running') continue
      const tested = completed.get(row.runId) ?? new Set<string>()
      tested.add(row.questionId)
      completed.set(row.runId, tested)
    }
    return completed
  }, [experiments.rows])
  const batches = selected
    ? []
    : experiments.runs.filter(
        (r) =>
          !query ||
          matches(r.title, r.profile.model) ||
          r.questions.some((q) => matches(q.id, q.title)),
      )
  const filtered = [
    ...items.filter((r) => matches(r.name, r.model, r.scenarioTitle)),
    ...batches,
  ].sort((a, b) => b.updated - a.updated)
  function open(view: DeskView) {
    setPopup('')
    setSelected(null)
    navigate(view)
  }
  function start(id?: string) {
    setPopup('')
    setSelected(null)
    setSearch('')
    create(id)
  }
  function choose(id: string) {
    setPopup('')
    if (selected)
      setSelected(selected.includes(id) ? selected.filter((key) => key !== id) : [...selected, id])
    else load(id)
  }
  const ids = selected?.filter((id) => items.some((r) => r.id === id)) ?? []
  const canMerge = ids.length >= 2 && !items.some((r) => ids.includes(r.id) && r.chat)
  return (
    <aside className="wh-sidebar" aria-label="对话历史">
      <div className="wh-side-top">
        <div className="wh-new wh-popover">
          <button className="primary" disabled={busy} onClick={() => start()}>
            <Plus size={17} />
            新建对话
          </button>
          <button
            className="primary"
            disabled={busy}
            aria-label="从测试项目新建"
            aria-expanded={popup === 'projects'}
            onClick={() => toggle('projects')}
          >
            <ChevronDown size={16} />
          </button>
          {popup === 'projects' && (
            <div className="wh-floating-list wh-project-menu">
              <button onClick={() => start()}>
                <MessageSquarePlus size={16} />
                自由对话
              </button>
              <button onClick={() => open({ page: 'bank' })}>
                <LibraryBig size={16} />
                从题库选择
              </button>
              <small>引擎自测项目</small>
              {builtinScenarios.map((s) => (
                <button key={s.id} onClick={() => start(s.id)}>
                  <FlaskRound size={15} />
                  {s.title}
                </button>
              ))}
            </div>
          )}
        </div>
        <button className="ghost square wh-mobile-close" aria-label="关闭对话列表" onClick={close}>
          <X size={17} />
        </button>
      </div>
      <div className="wh-desk-links">
        <button
          className="ghost"
          disabled={busy}
          aria-pressed={desk?.page === 'bank' || desk?.page === 'plan'}
          onClick={() => open({ page: 'bank' })}
        >
          <LibraryBig size={16} />
          题库
        </button>
        {local && (
          <button
            className="ghost"
            disabled={busy}
            aria-pressed={desk?.page === 'local' && desk.section === 'matrix'}
            onClick={() => open({ page: 'local', section: 'matrix' })}
          >
            <Layers size={16} />
            测试任务{local.count > 0 && <b>{local.count}</b>}
          </button>
        )}
        <button
          className="ghost"
          disabled={busy}
          aria-pressed={desk?.page === 'scores'}
          onClick={() => open({ page: 'scores' })}
        >
          <ChartNoAxesColumn size={16} />
          成绩与比较
        </button>
        {local && (
          <>
            <button
              className="ghost"
              disabled={busy}
              aria-pressed={desk?.page === 'local' && desk.section === 'workshop'}
              onClick={() => open({ page: 'local', section: 'workshop' })}
            >
              <PenTool size={16} />
              题目工坊
            </button>
            <button
              className="ghost"
              disabled={busy}
              aria-pressed={desk?.page === 'local' && desk.section === 'admission'}
              onClick={() => open({ page: 'local', section: 'admission' })}
            >
              <BookCheck size={16} />
              成绩收录
            </button>
            <button
              className="ghost"
              disabled={busy}
              onClick={() => location.assign('/?special=1')}
            >
              <PanelsTopLeft size={16} />
              专项评测
            </button>
          </>
        )}
      </div>
      <div className="wh-search">
        <Search size={16} />
        <input
          aria-label="搜索对话"
          placeholder="搜对话、题号或模型"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {search && (
          <button className="ghost" aria-label="清空搜索" onClick={() => setSearch('')}>
            <X size={14} />
          </button>
        )}
      </div>
      <div className="wh-side-label">
        <span>{selected ? '已选 ' + ids.length + ' 条对话' : '历史记录'}</span>
        <button className="ghost" disabled={busy} onClick={() => setSelected(selected ? null : [])}>
          {selected ? (
            '取消'
          ) : (
            <>
              <ListChecks size={15} />
              多选
            </>
          )}
        </button>
      </div>
      <div className="wh-history" ref={scroll}>
        {!filtered.length && (
          <div className="wh-history-empty">
            <MessageSquare size={21} />
            {search ? '没有匹配的对话' : '还没有对话记录'}
          </div>
        )}
        {filtered.map((r, i) => {
          const title = group(r.updated)
          const date = (!i || title !== group(filtered[i - 1].updated)) && (
            <small className="wh-day">{title}</small>
          )
          if ('questions' in r) {
            const active = desk?.page === 'run' && r.id === desk.id
            return (
              <div key={r.id}>
                {date}
                <div className={'wh-history-item' + (active ? ' active' : '')}>
                  <button
                    className="wh-record wh-batch-record"
                    title={r.title + ' · ' + r.profile.model}
                    aria-current={active ? 'true' : undefined}
                    disabled={busy}
                    onClick={() => open({ page: 'run', id: r.id })}
                  >
                    <ClipboardList size={15} />
                    <span>{r.title}</span>
                    <small>
                      {progress.get(r.id)?.size ?? 0}/{r.questions.length}
                    </small>
                  </button>
                </div>
              </div>
            )
          }
          const Icon = r.chat
            ? MessageSquare
            : r.state === 'failed' || (r.maxScore > 0 && r.passedCases !== r.totalCases)
              ? AlertCircle
              : r.mode === 'demo' && r.state === 'completed'
                ? CheckCircle2
                : FlaskConical
          return (
            <div key={r.id}>
              {date}
              <div
                className={
                  'wh-history-item wh-popover' +
                  (current === r.id || ids.includes(r.id) ? ' active' : '')
                }
              >
                <button
                  className="wh-record"
                  title={r.name + ' · ' + (r.chat ? r.model : r.scenarioTitle)}
                  aria-pressed={selected ? ids.includes(r.id) : undefined}
                  aria-current={current === r.id ? 'true' : undefined}
                  disabled={busy}
                  onClick={() => choose(r.id)}
                >
                  {selected ? (
                    ids.includes(r.id) ? (
                      <SquareCheck size={15} />
                    ) : (
                      <Square size={15} />
                    )
                  ) : (
                    <Icon size={15} />
                  )}
                  <span>{r.name}</span>
                  {!r.chat && !!r.maxScore && (
                    <small>
                      {r.score}/{r.maxScore}
                    </small>
                  )}
                  {r.state === 'running' && busy && current === r.id && <CircleDashed size={14} />}
                </button>
                {!selected && (
                  <button
                    className="ghost wh-record-more"
                    disabled={busy}
                    aria-label={r.name + ' 的操作'}
                    aria-expanded={popup === r.id}
                    onClick={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect()
                      setAbove(
                        (scroll.current?.getBoundingClientRect().bottom ?? innerHeight) -
                          rect.bottom <
                          193 &&
                          rect.top > (scroll.current?.getBoundingClientRect().top ?? 0) + 180,
                      )
                      toggle(r.id)
                    }}
                  >
                    <Ellipsis size={16} />
                  </button>
                )}
                {popup === r.id && (
                  <div className={above ? 'wh-open-up' : ''}>
                    <RecordMenu
                      action={(key) => {
                        setPopup('')
                        action(r.id, key)
                      }}
                    />
                  </div>
                )}
              </div>
            </div>
          )
        })}
      </div>
      {selected ? (
        <div className="wh-bulk">
          <button
            className="primary"
            disabled={busy || ids.length !== 2}
            onClick={() => {
              setSelected(null)
              compare(ids)
            }}
          >
            <Columns2 size={15} />
            并排对照
          </button>
          <button
            disabled={busy || !canMerge}
            title="合并同配置测试的题目"
            onClick={() => {
              setSelected(null)
              merge(ids)
            }}
          >
            <Files size={15} />
            合并测试
          </button>
        </div>
      ) : (
        <div className="wh-side-bottom">
          {local && (
            <>
              <button
                className="ghost"
                disabled={busy}
                aria-pressed={desk?.page === 'local' && desk.section === 'connections'}
                onClick={() => open({ page: 'local', section: 'connections' })}
              >
                <Plug size={16} />
                模型连接
              </button>
              <button className="ghost" disabled={busy} onClick={presets}>
                <Library size={16} />
                配置库
              </button>
            </>
          )}
          <button className="ghost" disabled={busy} onClick={settings}>
            <Settings2 size={16} />
            对话设置
          </button>
          <button className="ghost" disabled={busy} onClick={manage}>
            {local ? <SlidersHorizontal size={16} /> : <Database size={16} />}
            {local ? '系统与数据' : '数据管理'}
          </button>
        </div>
      )}
    </aside>
  )
}
