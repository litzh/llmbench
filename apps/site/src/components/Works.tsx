import { useEffect, useRef, useState } from 'react'
import {
  BookOpen,
  ChevronRight,
  Code2,
  Columns2,
  Download,
  Expand,
  MessageSquarePlus,
  RotateCcw,
} from 'lucide-react'
import { Dialog, Tabs, Method, Sources } from './ui'
import WorkPrompt, { AdditionalPrompts } from './WorkPrompt'
import Review from './Review'
import { WorkDetails, WorkMetrics } from './RunDetails'
import {
  download,
  runData,
  type Benchmark,
  type ExternalRun,
  type Item,
  type Work,
} from '../lib/data'
import type { Library } from '../lib/local'

interface Entry extends Omit<Work, 'results'> {
  id: string
  name: string
  tag: string
  html: string
  local: boolean
  run?: ExternalRun
}
type Panel = 'source' | 'preview' | 'review' | 'details' | 'prompts'
const sandboxPolicy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; form-action 'none'; base-uri 'none'; worker-src 'none'">`
export function Preview({ work }: { work: Pick<Entry, 'html' | 'local'> }) {
  const [trusted, allow] = useState(!work.local)
  const frame = useRef<HTMLIFrameElement>(null)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (!trusted || !frame.current) return
    // Inline scripts may measure their viewport immediately. Give the sandbox a layout first.
    const observer = new ResizeObserver(([{ contentRect }]) => {
      if (contentRect.width > 0 && contentRect.height > 0) {
        observer.disconnect()
        setReady(true)
      }
    })
    observer.observe(frame.current)
    return () => observer.disconnect()
  }, [trusted])
  if (!trusted)
    return (
      <div className="locked">
        <h3>本地 HTML</h3>
        <p>沙箱会运行作品脚本，请仅预览可信文件。</p>
        <button onClick={() => allow(true)}>运行本次预览</button>
      </div>
    )
  return (
    <iframe
      ref={frame}
      loading="lazy"
      sandbox="allow-scripts"
      title="交互作品"
      referrerPolicy="no-referrer"
      srcDoc={ready ? '<!doctype html>' + sandboxPolicy + work.html : undefined}
    />
  )
}
export default function Works({ b, items, lib }: { b: Benchmark; items: Item[]; lib: Library }) {
  const query = new URLSearchParams(location.search)
  const mine = lib.records.filter((r) => r.kind === 'html' && r.benchmark === b.id && r.hash === b.hash)
  const current = mine.find((r) => r.id === query.get('local'))
  const [caseId, choose] = useState('')
  const q =
    items.find((q) => q.id === (caseId || (current?.kind === 'html' ? current.caseId : ''))) ?? items[0]
  const [publicWorks, setWorks] = useState<Entry[]>([]),
    [error, setError] = useState('')
  const [view, setView] = useState(query.has('local') ? 'compare' : 'gallery')
  const [pair, setPair] = useState([query.get('local') || query.get('run') || '', ''])
  const [blind, hide] = useState(false),
    [epoch, reset] = useState(0)
  const [modal, show] = useState<{ entry: Entry; panel: Panel } | null>(null)
  useEffect(() => {
    let active = true
    setWorks([])
    Promise.all(
      b.runs
        .filter((r): r is ExternalRun => r.protocol === 'external')
        .map(async (r) => {
          const data = await runData<Work>(b, r.id)
          return {
            id: r.id,
            name: r.name,
            tag: r.reference ? '参考实现' : r.example ? '模拟' : '参评作品',
            run: r,
            review: data.review,
            reviewTree: data.reviewTree,
            additional_prompts: data.additional_prompts,
            html: data.results[q.id].html,
            local: false,
          }
        }),
    )
      .then((list) => {
        if (active) setWorks(list)
      })
      .catch(() => {
        if (active) setError('作品数据加载失败，请刷新重试。')
      })
    return () => {
      active = false
    }
  }, [b, q.id])
  const local = mine.flatMap((r) =>
    r.kind === 'html' && r.caseId === q.id
      ? [{ id: r.id, name: r.name, tag: '本地', review: '', html: r.html, local: true }]
      : [],
  )
  const entries: Entry[] = [...publicWorks, ...local]
  const first = entries.find((x) => x.id === pair[0]) ?? entries[0]
  const second = entries.find((x) => x.id === pair[1] && x !== first) ?? entries.find((x) => x !== first)
  const focus = [first, second].filter((e): e is Entry => !!e)
  const name = (w: Entry) => (blind ? '作品 ' + (entries.indexOf(w) + 1) : w.name)
  const visible =
    view === 'compare'
      ? focus
      : entries.slice().sort((a, c) => Number(c === first) - Number(a === first))
  return (
    <>
      <Tabs
        items={{ gallery: '作品画廊', compare: '并排对比', method: '评测说明' }}
        value={view}
        change={setView}
      />
      {view === 'method' ? (
        <Method b={b} />
      ) : (
        <>
          <WorkPrompt key={q.id} b={b} items={items} q={q} choose={choose} />
          <div className="row section">
            <h2>
              {view === 'compare' ? '并排对比' : '全部作品'}{' '}
              <span className="mute">{visible.length}</span>
            </h2>
            <div className="actions">
              <label className="check">
                <input type="checkbox" checked={blind} onChange={(e) => hide(e.target.checked)} />
                隐藏名称
              </label>
              <button className="compact" onClick={() => reset(epoch + 1)}>
                <RotateCcw />
                重新加载
              </button>
            </div>
          </div>
          {error && <p role="alert">{error}</p>}
          <div className={'two works' + (q.images ? ' illustrated' : '')}>
            {visible.map((entry, i) => (
              <article className="panel work" key={entry.id} data-run={entry.id}>
                <header className="workHead">
                  <div className="row">
                    <h3>
                      {view === 'compare' ? (
                        <select
                          aria-label={'作品 ' + (i + 1)}
                          value={entry.id}
                          onChange={(e) => {
                            const next = focus.map((x) => x.id)
                            if (next.includes(e.target.value)) next.reverse()
                            else next[i] = e.target.value
                            setPair(next)
                          }}
                        >
                          {entries.map((w) => (
                            <option key={w.id} value={w.id}>
                              {name(w)}
                            </option>
                          ))}
                        </select>
                      ) : (
                        name(entry)
                      )}
                      <span
                        className={
                          'pill ' + (entry.run?.reference || entry.run?.example ? 'warm' : 'teal')
                        }
                      >
                        {blind && !entry.run?.reference ? '作品' : entry.tag}
                      </span>
                    </h3>
                    <button
                      className="square ghost"
                      aria-label="放大作品"
                      onClick={() => show({ entry, panel: 'preview' })}
                    >
                      <Expand />
                    </button>
                  </div>
                  {!blind && entry.run && !entry.run.example && (
                    <div className="workInfo">
                      <div className="row">
                        <small>{entry.run.tool || entry.run.date}</small>
                        <button className="text" onClick={() => show({ entry, panel: 'details' })}>
                          运行详情
                          <ChevronRight />
                        </button>
                      </div>
                      <WorkMetrics run={entry.run} />
                    </div>
                  )}
                  {!blind && entry.run?.reference && (
                    <div className="referenceNote">
                      <Review data={entry} />
                    </div>
                  )}
                </header>
                <Preview key={entry.id + epoch + q.id} work={entry} />
                <div className="workFoot">
                  {entry.run?.reference && <Sources b={b} />}
                  <div className="row">
                    {!blind && !!entry.additional_prompts?.length && (
                      <button className="text" onClick={() => show({ entry, panel: 'prompts' })}>
                        <MessageSquarePlus />
                        附加提示词（{entry.additional_prompts.length}）
                      </button>
                    )}
                    {entry.review && !blind && !entry.run?.reference && (
                      <button className="text" onClick={() => show({ entry, panel: 'review' })}>
                        <BookOpen />
                        详细评价
                      </button>
                    )}
                    <button className="text" onClick={() => show({ entry, panel: 'source' })}>
                      <Code2 />
                      源码
                    </button>
                    <button
                      className="text"
                      onClick={() => download(entry.id + '.html', entry.html, 'text/html')}
                    >
                      <Download />
                      下载
                    </button>
                    {view !== 'compare' && entries.length > 1 && (
                      <button
                        className="text"
                        onClick={() => {
                          setPair([entry.id, ''])
                          setView('compare')
                        }}
                      >
                        <Columns2 />
                        对比
                      </button>
                    )}
                  </div>
                </div>
              </article>
            ))}
            {!visible.length && !error && <div className="empty">尚无作品。可导入本地 HTML 文件。</div>}
          </div>
          {modal && (
            <Dialog
              title={
                modal.panel === 'details'
                  ? '运行详情'
                  : name(modal.entry) +
                    (modal.entry.run?.reference ? ' · 参考实现' : '') +
                    (modal.panel === 'review' ? ' · 详细评价' : '') +
                    (modal.panel === 'prompts' ? ' · 附加提示词' : '')
              }
              close={() => show(null)}
              kind={
                modal.panel === 'preview' ? 'large preview' : modal.panel === 'details' ? '' : 'wide'
              }
            >
              {modal.panel === 'source' && <pre>{modal.entry.html}</pre>}
              {modal.panel === 'preview' && <Preview work={modal.entry} />}
              {modal.panel === 'review' && <Review data={modal.entry} judge={modal.entry.run?.judge} />}
              {modal.panel === 'prompts' && modal.entry.additional_prompts && (
                <AdditionalPrompts prompts={modal.entry.additional_prompts} />
              )}
              {modal.panel === 'details' && modal.entry.run && <WorkDetails run={modal.entry.run} />}
            </Dialog>
          )}
        </>
      )}
    </>
  )
}
