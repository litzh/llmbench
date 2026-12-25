import { useEffect, useMemo, useState } from 'react'
import {
  ArrowRight,
  BookMarked,
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  ImageIcon,
  BookmarkPlus,
  Search,
  X,
  Trash2,
  FileText,
  ScanSearch,
} from 'lucide-react'
import type { Experiments, TestPlan } from '../../lib/experimentTypes'
import type { HarnessConfig } from '../../../../packages/engine/harness/types.ts'
import { QuestionPreview, SaveDialog, useAction } from './ExperimentControls'

const pageSize = 50

export function QuestionBank({
  ex,
  config,
  ids,
  change,
  configure,
  plan,
  scores,
}: {
  ex: Experiments
  config: HarnessConfig
  ids: string[]
  change: (ids: string[]) => void
  configure: (ids: string[], manual?: boolean) => void
  plan: (value: TestPlan) => void
  scores: (ids: string[]) => void
}) {
  const [search, setSearch] = useState('')
  const [level, setLevel] = useState('')
  const [kind, setKind] = useState('')
  const [tag, setTag] = useState('')
  const [state, setState] = useState('')
  const [page, setPage] = useState(1)
  const [preview, setPreview] = useState('')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState('')
  const { act, busy, error } = useAction()
  const counts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const row of ex.rows) counts.set(row.questionId, (counts.get(row.questionId) ?? 0) + 1)
    return counts
  }, [ex.rows])
  useEffect(() => setPage(1), [search, level, kind, tag, state])
  const questions = ex.catalog?.questions ?? []
  const tags = Array.from(new Set(questions.flatMap((q) => q.tags))).sort()
  const selected = new Set(ids)
  const query = search.trim().toLowerCase()
  const numbers = query.split(/[\s，、,;；]+/)
  const grouped = numbers.length > 1 && numbers.every((n) => /^q\d+$/.test(n))
  const filtered = questions.filter(
    (q) =>
      (!level || String(q.difficulty) === level) &&
      (!kind ||
        (kind === 'image'
          ? q.hasImages
          : kind === 'text'
            ? !q.hasImages && q.type === 'static'
            : q.type === kind)) &&
      (!tag || q.tags.includes(tag)) &&
      (!state ||
        (state === 'selected'
          ? selected.has(q.id)
          : state === 'done'
            ? counts.has(q.id)
            : !counts.has(q.id))) &&
      (grouped
        ? numbers.includes(q.id.toLowerCase())
        : [q.id, q.title, ...q.tags].join(' ').toLowerCase().includes(query)),
  )
  const total = Math.max(1, Math.ceil(filtered.length / pageSize))
  const current = Math.min(page, total)
  const visible = filtered.slice((current - 1) * pageSize, current * pageSize)
  const all = !!visible.length && visible.every((q) => selected.has(q.id))
  function select(idsToChange: string[], checked: boolean) {
    const batch = new Set(idsToChange)
    change(checked ? Array.from(new Set([...ids, ...batch])) : ids.filter((id) => !batch.has(id)))
  }
  const sets = [...(ex.catalog?.sets ?? []), ...ex.sets]
  function reset() {
    setKind('')
    setTag('')
    setSearch('')
    setState('')
    setLevel('')
    setPage(1)
  }
  function load(ids: string[], name: string) {
    change(ids)
    reset()
    setState('selected')
    setSaved('已载入「' + name + '」')
  }
  const names = new Set(questions.map((q) => q.id))
  const missing = ids.filter((id) => !names.has(id))
  return (
    <>
      <div className="wh-ex-scroll">
        <div className="wh-ex-page">
          <div className="wh-ex-title">
            <div>
              <h2>选择题目</h2>
              <p>共 {questions.length} 道题 · 每题使用独立上下文和工具环境</p>
            </div>
            <div className="wh-ex-actions">
              <select
                aria-label="载入题组"
                value=""
                disabled={!sets.length}
                onChange={(e) => {
                  const set = sets[Number(e.target.value)]
                  if (set) load(set.questions, set.title)
                }}
              >
                <option value="" disabled>
                  载入题组
                </option>
                {sets.map((s, i) => (
                  <option key={i} value={i}>
                    {s.title} · {s.questions.length} 题
                  </option>
                ))}
              </select>
              {!!ex.plans.length && (
                <select
                  aria-label="载入测试方案"
                  value=""
                  onChange={(e) => {
                    const item = ex.plans[Number(e.target.value)]
                    if (item) plan(item)
                  }}
                >
                  <option value="" disabled>
                    载入测试方案
                  </option>
                  {ex.plans.map((p, i) => (
                    <option key={p.id} value={i}>
                      {p.title} · {p.questions.length} 题
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>
          {(!!ex.sets.length || !!ex.plans.length) && (
            <details className="wh-ex-library">
              <summary>我的题组与方案 · {ex.sets.length + ex.plans.length}</summary>
              {[
                ...ex.sets.map((item) => ({ item, kind: 'set' }) as const),
                ...ex.plans.map((item) => ({ item, kind: 'plan' }) as const),
              ].map(({ item, kind }) => (
                <div className="wh-ex-actions" key={item.id}>
                  <BookMarked size={14} />
                  <button
                    className="text"
                    onClick={() =>
                      kind === 'plan' ? plan(item) : load(item.questions, item.title)
                    }
                  >
                    {item.title}
                  </button>
                  <small className="wh-muted">
                    {kind === 'plan' ? '测试方案' : '个人题组'} · {item.questions.length} 题
                  </small>
                  <button
                    className="ghost square"
                    aria-label={'移除 ' + item.title}
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm('删除「' + item.title + '」？已保存的作答不受影响。'))
                        void act(() =>
                          kind === 'plan' ? ex.removePlan(item.id) : ex.removeSet(item.id),
                        )
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </details>
          )}
          {!!saved && (
            <p className="wh-ex-success" role="status">
              <Check size={15} />
              {saved}
            </p>
          )}
          {error && (
            <p className="wh-alert bad" role="alert">
              {error}
            </p>
          )}
          <div className="wh-ex-filters">
            <div className="wh-search">
              <Search size={16} />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onPaste={(e) => {
                  // A one-line input otherwise joins Q0001 and Q0002 on separate lines.
                  const pasted = e.clipboardData
                    .getData('text')
                    .toUpperCase()
                    .split(/[\s，、,;；]+/)
                    .filter(Boolean)
                  if (pasted.length < 2 || !pasted.every((id) => /^Q\d+$/.test(id))) return
                  e.preventDefault()
                  const unique = Array.from(new Set(pasted))
                  reset()
                  setSearch(unique.join(' '))
                  select(unique, true)
                  setSaved('已加入粘贴的 ' + unique.length + ' 个题号')
                }}
                aria-label="搜索题目"
                placeholder="搜索标题、标签或粘贴题号"
              />
              {search && (
                <button aria-label="清空题目搜索" className="ghost" onClick={() => setSearch('')}>
                  <X size={14} />
                </button>
              )}
            </div>
            <select aria-label="题型" value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="">全部题型</option>
              <option value="text">文字题</option>
              <option value="image">图片题</option>
              <option value="blackbox">黑盒题</option>
            </select>
            <select aria-label="标签" value={tag} onChange={(e) => setTag(e.target.value)}>
              <option value="">全部标签</option>
              {tags.map((t) => (
                <option key={t}>{t}</option>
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
            <select aria-label="作答状态" value={state} onChange={(e) => setState(e.target.value)}>
              <option value="">全部状态</option>
              <option value="todo">未测试</option>
              <option value="done">已测试</option>
              <option value="selected">仅看已选</option>
            </select>
          </div>
          {!!missing.length && (
            <p role="alert" className="wh-alert bad">
              当前题库缺少 {missing.join('、')}。
              <button onClick={() => select(missing, false)}>移除缺失题目</button>
            </p>
          )}
          <div className="wh-q-list">
            <div className="wh-q-row wh-q-captions">
              <input
                type="checkbox"
                aria-label="全选当前页"
                checked={all}
                disabled={!visible.length}
                ref={(el) => {
                  if (el) el.indeterminate = !all && visible.some((q) => selected.has(q.id))
                }}
                onChange={(e) =>
                  select(
                    visible.map((q) => q.id),
                    e.target.checked,
                  )
                }
              />
              <span>题目 · {filtered.length}</span>
              <span className="wh-q-level">难度</span>
              <span>历史</span>
              <span></span>
            </div>
            {visible.map((q) => {
              const Icon = q.type === 'blackbox' ? ScanSearch : q.hasImages ? ImageIcon : FileText
              return (
                <div className={'wh-q-row' + (selected.has(q.id) ? ' chosen' : '')} key={q.id}>
                  <input
                    id={'select-' + q.id}
                    type="checkbox"
                    aria-label={'选择 ' + q.id}
                    checked={selected.has(q.id)}
                    onChange={(e) => select([q.id], e.target.checked)}
                  />
                  <label htmlFor={'select-' + q.id}>
                    <span
                      className={
                        'wh-q-icon ' + (q.type === 'blackbox' ? 'box' : q.hasImages ? 'image' : '')
                      }
                    >
                      <Icon size={17} />
                    </span>
                    <span>
                      <b>{q.title}</b>
                      <small>
                        <code>{q.id}</code>
                        {q.type === 'blackbox' ? '黑盒' : q.hasImages ? '图片' : '文字'} ·{' '}
                        {q.tags.join(' / ') || '未分类'}
                      </small>
                    </span>
                  </label>
                  <span
                    className="wh-q-level"
                    aria-label={'难度 ' + (q.difficulty ?? '未定')}
                    title={'难度 ' + (q.difficulty ?? '未定')}
                  >
                    {q.difficulty
                      ? [1, 2, 3, 4, 5].map((n) => (
                          <i className={n <= q.difficulty! ? 'lit' : ''} key={n} />
                        ))
                      : '—'}
                  </span>
                  {counts.has(q.id) ? (
                    <button
                      className="text"
                      aria-label={'查看 ' + q.id + ' 历史成绩'}
                      onClick={() => scores([q.id])}
                    >
                      {counts.get(q.id)} 次
                    </button>
                  ) : (
                    <span className="wh-muted">—</span>
                  )}
                  <button
                    className="ghost square"
                    aria-label={'预览 ' + q.id}
                    title="查看题面"
                    onClick={() => setPreview(q.id)}
                  >
                    <Eye size={16} />
                  </button>
                </div>
              )
            })}
            {!visible.length && (
              <div className="wh-ex-empty">
                {!ex.catalog ? (
                  '正在读取题库…'
                ) : (
                  <>
                    没有匹配的题目
                    <button className="text" onClick={reset}>
                      重置筛选
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
          {total > 1 && (
            <div className="wh-ex-actions">
              <button onClick={() => setPage(current - 1)} disabled={current === 1}>
                <ChevronLeft size={14} />
              </button>
              {current} / {total}
              <button onClick={() => setPage(current + 1)} disabled={current === total}>
                <ChevronRight size={14} />
              </button>
              <button
                className="text"
                onClick={() =>
                  select(
                    filtered.map((q) => q.id),
                    true,
                  )
                }
              >
                选择全部 {filtered.length} 道匹配题目
              </button>
            </div>
          )}
        </div>
      </div>
      <div className="wh-ex-bottom">
        <div className="wh-ex-actions">
          <b>已选 {ids.length} 题</b>
          {!!ids.length && (
            <button
              className="text"
              onClick={() => {
                change([])
                setSaved('')
                if (state === 'selected') setState('')
              }}
            >
              清空
            </button>
          )}
          <span className="wh-ex-grow" />
          <button
            className="compact"
            disabled={!ids.length || !!missing.length}
            onClick={() => setSaving(true)}
          >
            <BookmarkPlus size={15} />
            保存题组
          </button>
          <button
            className="primary"
            disabled={!ids.length || !!missing.length}
            onClick={() => configure(ids)}
          >
            配置并测试
            <ArrowRight size={16} />
          </button>
        </div>
      </div>
      {saving && (
        <SaveDialog
          title="保存题组"
          initial=""
          save={async (name) => {
            await ex.saveSet(ids, name)
            setSaved('已保存题组「' + name + '」')
          }}
          close={() => setSaving(false)}
        />
      )}
      {preview && (
        <QuestionPreview
          ex={ex}
          id={preview}
          config={config}
          close={() => setPreview('')}
          select={(manual) => configure([preview], manual)}
        />
      )}
    </>
  )
}
