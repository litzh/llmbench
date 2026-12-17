import { useEffect, useState } from 'react'
import { Code2, Columns2, Copy, Download, Expand, RotateCcw } from 'lucide-react'
import { Dialog, Tabs, Method } from './ui'
import { download, runData, type Benchmark, type Item, type Work } from '../lib/data'
import type { Library } from '../lib/local'

interface Entry {
  id: string
  name: string
  tag: string
  review: string
  html: string
  local: boolean
}
const sandboxPolicy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; form-action 'none'; base-uri 'none'; worker-src 'none'">`
function Preview({ work }: { work: Entry }) {
  const [trusted, allow] = useState(!work.local)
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
      loading="lazy"
      sandbox="allow-scripts"
      title="交互作品"
      referrerPolicy="no-referrer"
      srcDoc={sandboxPolicy + work.html}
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
  const [modal, show] = useState<{ entry: Entry; source: boolean } | null>(null)
  const [copied, setCopied] = useState('')
  useEffect(() => {
    let active = true
    setWorks([])
    Promise.all(
      b.runs.map(async (r) => {
        const data = await runData<Work>(b, r.id)
        return {
          id: r.id,
          name: r.name,
          tag: r.example ? '模拟' : '作者',
          review: data.review,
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
  const entries = [...publicWorks, ...local]
  const first = entries.find((x) => x.id === pair[0]) ?? entries[0]
  const second = entries.find((x) => x.id === pair[1] && x !== first) ?? entries.find((x) => x !== first)
  const focus = [first, second].filter((e): e is Entry => !!e)
  const name = (w: Entry) => (blind ? '作品 ' + (entries.indexOf(w) + 1) : w.name)
  const visible =
    view === 'compare'
      ? focus
      : entries.slice().sort((a, c) => Number(c === first) - Number(a === first))
  function copy() {
    navigator.clipboard
      ?.writeText(q.prompt)
      .then(() => setCopied('已复制'))
      .catch(() => setCopied('请手动复制正文'))
  }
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
          <section className="panel prompt">
            <div className="row">
              <h3>测试提示词</h3>
              {items.length > 1 && (
                <select
                  value={q.id}
                  aria-label="切换题目"
                  onChange={(e) => {
                    choose(e.target.value)
                    setCopied('')
                  }}
                >
                  {items.map((q) => (
                    <option key={q.id} value={q.id}>
                      {q.title}
                    </option>
                  ))}
                </select>
              )}
              <button className="compact" onClick={copy}>
                <Copy />
                {copied || '复制提示词'}
              </button>
            </div>
            <p className="verbatim">{q.prompt}</p>
          </section>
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
          <div className="two works">
            {visible.map((entry, i) => (
              <article className="panel work" key={entry.id}>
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
                    <span className={'pill ' + (entry.local ? 'teal' : 'warm')}>{entry.tag}</span>
                  </h3>
                  <button
                    className="square ghost"
                    aria-label="放大作品"
                    onClick={() => show({ entry, source: false })}
                  >
                    <Expand />
                  </button>
                </div>
                <Preview key={entry.id + epoch + q.id} work={entry} />
                {entry.review && !blind && <p className="review">{entry.review}</p>}
                <div className="row">
                  <button className="text" onClick={() => show({ entry, source: true })}>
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
              </article>
            ))}
            {!visible.length && !error && <div className="empty">尚无作品。可导入本地 HTML 文件。</div>}
          </div>
          {modal && (
            <Dialog
              title={name(modal.entry)}
              close={() => show(null)}
              kind={modal.source ? 'wide' : 'large preview'}
            >
              {modal.source ? <pre>{modal.entry.html}</pre> : <Preview work={modal.entry} />}
            </Dialog>
          )}
        </>
      )}
    </>
  )
}
