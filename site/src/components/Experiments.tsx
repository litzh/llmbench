import { useState, type SubmitEvent } from 'react'
import {
  Box,
  Code2,
  Play,
  Upload,
  ChevronRight,
  Pause,
  Trash2,
  Download,
  FlaskConical as Flask,
} from 'lucide-react'
import {
  base,
  benchUrl,
  download,
  pct,
  protocolName,
  runData,
  type Benchmark,
  type ScoredRun,
} from '../lib/data'
import { complete, type Library, type Local } from '../lib/local'
import { Dialog, Intro } from './ui'

export type Start = (b?: Benchmark, ids?: string[], run?: string) => void
interface Options {
  b?: Benchmark
  ids?: string[]
  run?: string
}
interface Props {
  list: Benchmark[]
  lib: Library
}

export function NewExperiment({
  config,
  list,
  lib,
  close,
}: Props & { config: Options; close: () => void }) {
  const [b, select] = useState(config.b)
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  const [source, setSource] = useState(
    config.run || new URLSearchParams(location.search).get('run') || '',
  )
  const [scope, setScope] = useState(config.ids ? 'current' : '')
  const [speed, setSpeed] = useState(1500)
  const [filename, setFilename] = useState('')
  if (!b)
    return (
      <Dialog title="新建实验" close={close}>
        <div className="choices">
          {list.map((item) => (
            <button
              key={item.id}
              onClick={() => select(item)}
              disabled={item.execution !== 'external' && !item.runs.length}
            >
              {item.execution === 'external' ? <Code2 /> : <Box />}
              <span>
                <b>{item.title}</b>
                <small className="sub">
                  {item.execution === 'external'
                    ? '导入本地 HTML 作品'
                    : item.runs.length
                      ? '回放历史答卷'
                      : '尚无答卷'}
                </small>
              </span>
              <ChevronRight />
            </button>
          ))}
        </div>
      </Dialog>
    )
  const target = b
  const external = b.execution === 'external'
  const run = b.runs.find((x) => x.id === source) ?? b.runs[0]
  const original = b.suites.find((g) => g.id === run?.suite) ?? b.suites[0]
  const available = b.suites
    .filter((g) => g.ids.every((id) => original.ids.includes(id)))
    .sort((x, y) => x.ids.length - y.ids.length)
  const allowed = config.ids?.every((id) => original.ids.includes(id))
  const group = available.find((s) => s.id === scope) ?? available[0]
  const custom = scope === 'current' && allowed
  const ids = custom ? config.ids! : group.ids
  async function submit(e: SubmitEvent<HTMLFormElement>) {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    setError('')
    setBusy(true)
    try {
      const name = String(fd.get('title')).trim()
      const common = {
        id: crypto.randomUUID(),
        benchmark: target.id,
        hash: target.hash,
        created: Date.now(),
      }
      let record: Local
      if (external) {
        const file = fd.get('file') as File
        if (!file.size || file.size > 3145728 || !/[.]html?$/i.test(file.name))
          throw new Error('请选择不超过 3 MiB 的 HTML 文件')
        record = {
          ...common,
          name: name || file.name,
          kind: 'html',
          html: await file.text(),
          caseId: String(fd.get('case')),
        }
      } else {
        const data = await runData<ScoredRun>(target, run.id)
        if (!ids.every((id) => Object.hasOwn(data.results, id))) throw new Error('题目与答卷不一致')
        record = {
          ...common,
          name: name || run.name + ' · ' + (custom ? '当前题目' : group.title),
          kind: 'replay',
          source: run.id,
          ids,
          step: speed,
          started: Date.now(),
          elapsed: 0,
          values: Object.fromEntries(ids.map((id) => [id, data.results[id]])),
        }
      }
      if (!(await lib.update(record))) throw new Error('浏览器无法保存此记录，请检查存储空间')
      location.assign(external ? benchUrl(target.id) + '?local=' + record.id : base + 'lab/')
    } catch (err) {
      setError(String(err))
      setBusy(false)
    }
  }
  return (
    <Dialog title={external ? '导入我的作品' : '模拟在线测试'} kind="drawer" close={close}>
      <form id="runForm" onSubmit={submit}>
        <h3>{target.title}</h3>
        <p>
          {external
            ? '导入自包含 HTML，仅保存在当前浏览器。'
            : '加速回放已有答卷，不请求第三方模型，不产生费用。'}
        </p>
        <label>
          实验名称
          <input name="title" maxLength={60} placeholder="可选，留空自动命名" />
        </label>
        {external ? (
          <>
            <label>
              题目
              <select name="case">
                {original.ids.map((id) => (
                  <option key={id} value={id}>
                    {id === 'default' ? target.title : id}
                  </option>
                ))}
              </select>
            </label>
            <label className="drop">
              <Upload />
              <b>{filename || '拖入或选择 HTML 文件'}</b>
              <small>自包含单文件 · 最大 3 MiB</small>
              <input
                name="file"
                type="file"
                required
                accept=".html,.htm"
                onChange={(e) => setFilename(e.target.files?.[0]?.name || '')}
              />
            </label>
          </>
        ) : (
          <>
            <label>
              回放模型和协议
              <select value={run.id} onChange={(e) => setSource(e.target.value)}>
                {target.runs.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} · {protocolName[r.protocol]} · {r.date}
                  </option>
                ))}
              </select>
            </label>
            <label>
              测试范围
              <select value={custom ? 'current' : group.id} onChange={(e) => setScope(e.target.value)}>
                {allowed && <option value="current">当前选择 · {config.ids!.length} 题</option>}
                {available.map((g) => (
                  <option value={g.id} key={g.id}>
                    {g.title} · {g.ids.length} 题
                  </option>
                ))}
              </select>
            </label>
            <label>
              回放速度
              <select value={speed} onChange={(e) => setSpeed(+e.target.value)}>
                {[450, 1500, 3000].map((t) => (
                  <option key={t} value={t}>
                    每题 {t / 1000} 秒
                  </option>
                ))}
              </select>
            </label>
            <div className="summarybox">
              <div className="row">
                <b>{ids.length} 道题</b>约 {Math.ceil((ids.length * speed) / 1000)} 秒
              </div>
              <div className="row">
                原题时限<span>{run.timeout_seconds} 秒</span>
              </div>
              <div className="row">
                本次实际请求<span>0 次</span>
              </div>
            </div>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <button type="submit" className="primary full" disabled={busy}>
          {external ? '导入并对比' : '开始回放'}
        </button>
      </form>
    </Dialog>
  )
}
function state(r: Local, now: number) {
  if (r.kind === 'html') return 'HTML 作品'
  if (complete(r, now) === r.ids.length) return '已完成'
  return r.started ? '回放中' : '已暂停'
}
export function Lab({ lib, list, start }: Props & { start: Start }) {
  const { records, update, now } = lib
  const [filter, choose] = useState('全部'),
    [detail, open] = useState(''),
    [deleting, setDeleting] = useState(false)
  const r = records.find((x) => x.id === detail)
  const filtered = records.filter((r) => filter === '全部' || state(r, now) === filter)
  function exportLocal(x: Local) {
    if (x.kind === 'html') return download('work.html', x.html, 'text/html')
    const done = x.ids.slice(0, complete(x, now))
    download(
      'local-replay.json',
      JSON.stringify(
        {
          name: x.name,
          benchmark: x.benchmark,
          hash: x.hash,
          source: x.source,
          replay: true,
          answers: done.map((id) => ({ id, ...x.values[id] })),
        },
        null,
        2,
      ),
    )
  }
  return (
    <>
      <Intro title="我的实验" desc="实验保存在当前浏览器。回放按经过的时间推进，离开页面也计时。">
        <button onClick={() => start()}>
          <Play />
          新建实验
        </button>
      </Intro>
      <div className="filters labFilters">
        {['全部', '回放中', '已完成', '已暂停', 'HTML 作品'].map((k) => (
          <button key={k} className={filter === k ? 'active' : ''} onClick={() => choose(k)}>
            {k}
            <span>{records.filter((r) => k === '全部' || state(r, now) === k).length}</span>
          </button>
        ))}
      </div>
      <div className="panel records">
        {filtered.length === 0 && (
          <div className="empty">
            <Flask />
            <h3>暂无{filter === '全部' ? '本地' : filter}记录</h3>
            <p>回放历史答卷，或导入自己的 HTML 作品。</p>
          </div>
        )}
        {filtered.map((x) => {
          const done = x.kind === 'html' ? 1 : complete(x, now),
            total = x.kind === 'html' ? 1 : x.ids.length
          const current = list.find((a) => a.id === x.benchmark && a.hash === x.hash)
          const status = state(x, now)
          const score =
            x.kind === 'replay' ? x.ids.slice(0, done).filter((id) => x.values[id].correct).length : 0
          return (
            <div className="record" key={x.id}>
              <div>
                <span className="pill teal">{status}</span>
              </div>
              <div>
                <button className="text name" onClick={() => open(x.id)}>
                  {x.name}
                </button>
                <small className="sub">
                  {current?.title || '历史版本'} · {x.kind === 'html' ? '本地导入' : '回放'}
                </small>
              </div>
              <small>
                {new Date(x.created).toLocaleString('zh-CN', {
                  month: 'short',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </small>
              <div>
                {x.kind === 'html' ? (
                  '单个作品'
                ) : done === total ? (
                  <>
                    <b>{pct(score, total)}</b>
                    <small className="sub">
                      答对 {score}/{total} 题
                    </small>
                  </>
                ) : (
                  <>
                    <small>
                      {done} / {total} 题
                    </small>
                    <div className="meter">
                      <div style={{ width: pct(done, total) }} />
                    </div>
                  </>
                )}
              </div>
              <div className="actions">
                {x.kind === 'replay' && done < total && (
                  <button
                    className="square"
                    aria-label={x.started ? '暂停' : '继续'}
                    onClick={() =>
                      update(
                        x.started
                          ? { ...x, started: null, elapsed: x.elapsed + Date.now() - x.started }
                          : { ...x, started: Date.now() },
                      )
                    }
                  >
                    {x.started ? <Pause /> : <Play />}
                  </button>
                )}
                {done > 0 && current && (
                  <a className="actionLink" href={benchUrl(x.benchmark) + '?local=' + x.id}>
                    对比
                  </a>
                )}
                <button aria-label="详情" className="square ghost" onClick={() => open(x.id)}>
                  <ChevronRight />
                </button>
              </div>
            </div>
          )
        })}
      </div>
      {r && (
        <Dialog
          title={r.name}
          close={() => {
            open('')
            setDeleting(false)
          }}
        >
          <p>
            {state(r, now)} · {r.benchmark}
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              const name = String(new FormData(e.currentTarget).get('title')).trim()
              if (name) {
                update({ ...r, name })
                open('')
              }
            }}
          >
            <label>
              实验名称
              <input name="title" maxLength={60} required defaultValue={r.name} />
            </label>
            <button>保存名称</button>
          </form>
          {r.kind === 'replay' && (
            <div className="history">
              {r.ids
                .slice(0, complete(r, now))
                .reverse()
                .map((id) => (
                  <p key={id}>
                    {id} · {r.values[id].correct ? '正确' : '未答对'} · {r.values[id].seconds.toFixed(1)}{' '}
                    秒
                  </p>
                ))}
            </div>
          )}
          <div className="row bottomActions">
            <button onClick={() => exportLocal(r)}>
              <Download />
              导出
            </button>
            <button
              className="danger"
              onClick={() => {
                if (deleting) {
                  update(r, true)
                  open('')
                  setDeleting(false)
                } else setDeleting(true)
              }}
            >
              <Trash2 />
              {deleting ? '确认删除' : '删除'}
            </button>
          </div>
        </Dialog>
      )}
    </>
  )
}
