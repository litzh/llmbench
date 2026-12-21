import { useEffect, useState } from 'react'
import { Blocks, Bot, ChevronRight, Download, Gamepad2 } from 'lucide-react'
import { assets, base, download, load, type Benchmark } from '../../lib/data'
import { Dialog, Method, Tabs } from '../ui'
import { parseResults, type Results } from '../../../../packages/engine/switchrun/league'
import type { Level } from '../../../../packages/engine/switchrun/game'
import type { Report } from '../../../../packages/engine/switchrun/judge'
import { ImportFile } from './ImportFile'
import { Designer, designerPages } from './Designer'
import { Instructions } from './Instructions'
import SubmissionView, { type Submission } from './Submission'
import ReplayViewer from './ReplayViewer'
import { Matrix } from './Matrix'
import Trace, { verifyTrace } from './Trace'
import './benchmark.css'

type Info = NonNullable<Benchmark['switchrun']>
type MapInfo = Info['examples'][number]
const tabs = {
  arena: '正式提交',
  baselines: '求解器对比',
  maps: '公开地图',
  test: '如何测试',
  designer: '开发地图',
  rules: '评测说明',
}
async function readMap(b: Benchmark, entry: MapInfo) {
  return load<Level>(assets(b, 'maps/' + entry.id + '.json'))
}
function MapBrowser({
  b,
  info,
  selected,
  go,
}: {
  b: Benchmark
  info: Info
  selected: MapInfo
  go: (id: string) => void
}) {
  const [preview, setPreview] = useState<{ entry: MapInfo; map: Level }>()
  const [trace, setTrace] = useState<{ entry: MapInfo; report: Report; revision: number }>()
  const [error, setError] = useState('')
  const report = trace?.entry === selected ? trace.report : undefined
  const map = preview?.entry === selected ? preview.map : undefined
  useEffect(() => {
    let active = true
    setError('')
    if (!map)
      readMap(b, selected)
        .then((map) => {
          if (active) setPreview({ map, entry: selected })
        })
        .catch((e) => {
          if (active) setError(e.message)
        })
    return () => {
      active = false
    }
  }, [b, selected, map])
  async function review(input: unknown, signal: AbortSignal) {
    const t = input as { id?: string; mapId?: string } | null
    const entry = info.examples.find((e) => e.id === t?.id && e.mapId === t?.mapId)
    if (!entry) throw Error('请导入与本版公开地图匹配的试跑轨迹。')
    const map = await readMap(b, entry)
    if (signal.aborted) return
    const report = verifyTrace(map, input)
    setTrace((prev) => ({ entry, report, revision: (prev?.revision ?? 0) + 1 }))
    setPreview({ entry, map })
    go(entry.id)
  }
  return (
    <section className="panel sr-maps">
      <div className="sr-line">
        <label>
          选择地图
          <select aria-label="选择地图" value={selected.id} onChange={(e) => go(e.target.value)}>
            {info.examples.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name} · {e.id}
              </option>
            ))}
          </select>
        </label>
        <div className="sr-links">
          <a className="sr-link" href={assets(b, 'maps/' + selected.id + '.json')} download>
            <Download />
            地图 JSON
          </a>
          <a className="sr-link" href={base + 'switchrun/?example=' + selected.id}>
            <Gamepad2 />
            亲自挑战
          </a>
          <a
            className="sr-link sr-primary"
            href={base + 'switchrun/?example=' + selected.id + '&solve=1'}
          >
            <Bot />
            求解器试玩
          </a>
        </div>
      </div>
      <div className="sr-line">
        <h3>{selected.name}</h3>
        <span>
          {selected.width} × {selected.height}　·　{selected.id}
        </span>
      </div>
      {map ? (
        <Trace key={selected.id + '-' + (trace?.revision ?? 0)} map={map} report={report} />
      ) : error ? (
        <p role="alert">{error}</p>
      ) : (
        <p>正在载入地图…</p>
      )}
      <div className="sr-line">
        <span>选择 dev-runs 里的 traces/地图编号.json，将自动匹配地图并复验按键。</span>
        <div className="sr-links">
          {report && <button onClick={() => setTrace(undefined)}>清除轨迹</button>}
          <ImportFile key={selected.id} label="导入试跑轨迹" open={review} />
        </div>
      </div>
    </section>
  )
}

export default function SwitchRunBench({ b, info }: { b: Benchmark; info: Info }) {
  const submissions = b.runs
    .filter((r): r is Submission => r.protocol === 'external' && !!r.switchrun)
    .sort((a, b) => b.date.localeCompare(a.date))
  const [runId, setRunId] = useState('')
  const run = submissions.find((r) => r.id === runId) ?? submissions[0]
  const [watch, setWatch] = useState<{ id: string; compare: string; auto: boolean }>()
  const [tab, setTab] = useState('arena')
  const designing = designerPages.includes(tab)
  const [selected, select] = useState(info.examples[0])
  const [demo, setDemo] = useState<Results>()
  const [local, setLocal] = useState<Results>()
  const [preview, setPreview] = useState<Results>()
  const [revision, bump] = useState(0)
  const [error, setError] = useState('')
  const current = tab === 'baselines' ? demo : local
  const upload = (
    <ImportFile
      label="导入对抗成绩"
      open={(data) => {
        setLocal(parseResults(data))
        bump((v) => v + 1)
      }}
    />
  )
  useEffect(() => {
    function open() {
      setPreview(undefined)
      const query = new URLSearchParams(location.search)
      const page = location.hash.slice(1)
      setRunId(query.get('run') ?? '')
      const replay = query.get('replay')
      setWatch(replay ? { id: replay, compare: query.get('compare') ?? '', auto: false } : undefined)
      const example = info.examples.find((e) => e.id === query.get('example'))
      if (example) select(example)
      setTab(
        Object.hasOwn(tabs, page) || designerPages.includes(page)
          ? page
          : page === 'program'
            ? 'test'
            : example
              ? 'maps'
              : 'arena',
      )
    }
    open()
    window.addEventListener('popstate', open)
    window.addEventListener('hashchange', open)
    return () => {
      window.removeEventListener('popstate', open)
      window.removeEventListener('hashchange', open)
    }
  }, [info])
  useEffect(() => {
    if (tab !== 'baselines' || !info.published || demo) return
    let active = true
    setError('')
    load(assets(b, 'results.json'))
      .then(parseResults)
      .then((results) => {
        if (active) setDemo(results)
      })
      .catch((e) => {
        if (active) setError(e.message)
      })
    return () => {
      active = false
    }
  }, [b, info, tab, demo])
  function go(page: string, id = selected.id, target = runId) {
    setPreview(undefined)
    setWatch(undefined)
    const query = new URLSearchParams()
    if (target) query.set('run', target)
    if (page === 'maps') query.set('example', id)
    setRunId(target)
    history.pushState(null, '', location.pathname + (query.size ? '?' + query : '') + '#' + page)
    select(info.examples.find((e) => e.id === id) ?? info.examples[0])
    setTab(page)
  }
  function replay(id: string, compare = '') {
    const query = new URLSearchParams({ run: run.id, replay: id })
    if (compare) query.set('compare', compare)
    const url = location.pathname + '?' + query + '#arena'
    if (watch) history.replaceState(history.state, '', url)
    else history.pushState({ fromScores: true }, '', url)
    setWatch({ id, compare, auto: true })
  }
  function closeReplay() {
    if (history.state?.fromScores) history.back()
    else {
      history.replaceState(null, '', location.pathname + '?run=' + run.id + '#arena')
      setWatch(undefined)
    }
  }
  return (
    <div className="sr-bench">
      <div className="crumb">
        <a href={base}>评测</a>
        <ChevronRight />
        {b.topic}
        <ChevronRight />
        SwitchRun
      </div>
      <div className="row intro">
        <div>
          <h1>{b.title}</h1>
          <p>
            {designing
              ? '为保密库设计原创关卡，通过试玩或程序提供通关证明，再由组织者在本地验收。'
              : b.description}
          </p>
        </div>
        {!designing && (
          <div className="sr-links sr-actions">
            <a className="sr-link sr-primary" href={base + 'switchrun/'}>
              <Gamepad2 />
              直接试玩
            </a>
            <a className="sr-link" href={base + 'switchrun/?editor=1'}>
              <Blocks />
              地图编辑器
            </a>
            <a className="sr-link" href={assets(b, 'task.zip')} download="SwitchRun-task.zip">
              <Download />
              下载求解器包
            </a>
          </div>
        )}
      </div>
      <Tabs
        items={local ? { ...tabs, arena: '本地对抗' } : tabs}
        value={designing ? 'designer' : tab}
        change={(page) => go(page)}
      />
      {designing && <Designer b={b} page={tab} go={(page) => go(page)} showResults={setPreview} />}
      {designing && preview && (
        <Dialog title="验收结果" kind="large" close={() => setPreview(undefined)}>
          <Matrix results={preview} info={info} showMap={(id) => go('maps', id)} />
        </Dialog>
      )}
      {tab === 'arena' && !local && (
        <>
          {submissions.length > 1 && (
            <div className="sr-line">
              <label>
                正式提交
                <select
                  aria-label="选择正式提交"
                  value={run.id}
                  onChange={(e) => go('arena', selected.id, e.target.value)}
                >
                  {submissions.map((r) => (
                    <option key={r.id} value={r.id}>
                      {[r.name, r.effort, r.tool, r.date].filter(Boolean).join(' · ')}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
          {run ? (
            <SubmissionView
              key={run.id}
              b={b}
              run={run}
              showMap={(id) => go('maps', id)}
              replay={replay}
              actions={upload}
            />
          ) : (
            <div className="sr-line sr-source">
              <div>
                <h3>暂无正式提交</h3>
                <p>
                  可先查看<a href="#baselines">内置求解器对比</a>，或试玩
                  <a href="#maps">{info.examples.length} 张公开图</a>
                  。正式提交将分别展示保密图和公开图成绩。
                </p>
              </div>
              {upload}
            </div>
          )}
          {run && watch && (
            <ReplayViewer
              b={b}
              run={run}
              submissions={submissions}
              watch={watch}
              change={replay}
              close={closeReplay}
            />
          )}
        </>
      )}
      {(tab === 'baselines' || (tab === 'arena' && local)) && (
        <>
          <div className="sr-line sr-source">
            <div>
              <h3>
                {tab !== 'baselines'
                  ? '本地对抗结果'
                  : info.baselineMapSet
                    ? '内置基准 · 评测集 ' + info.baselineMapSet
                    : '公开基准示例'}
              </h3>
              <p>
                {tab === 'baselines'
                  ? '内置求解器可调用官方模拟器，用于对照地图难度。模型提交需自行模拟，单独排名。'
                  : '仅在当前页面读取，分组独立计分。'}
              </p>
            </div>
            <div className="sr-links">
              {tab === 'arena' && <button onClick={() => setLocal(undefined)}>返回正式提交</button>}
              {current && (
                <button onClick={() => download('results.json', JSON.stringify(current, null, 2))}>
                  <Download />
                  导出成绩
                </button>
              )}
              {tab === 'arena' && upload}
            </div>
          </div>
          {current ? (
            <Matrix
              key={tab === 'baselines' ? 'demo' : revision}
              results={current}
              info={info}
              showMap={(id) => go('maps', id)}
            />
          ) : error ? (
            <p role="alert">{error}</p>
          ) : (
            <div className="empty">{info.published ? '正在读取成绩…' : '暂无基准成绩'}</div>
          )}
        </>
      )}
      {tab === 'arena' && (
        <p className="sr-note">
          导入 <code>results.json</code> 可查看本地对抗，文件仅在浏览器内读取。
          <a href="#test">查看测试步骤</a>
        </p>
      )}
      {tab === 'test' && <Instructions info={info} />}
      {tab === 'maps' && (
        <MapBrowser b={b} info={info} selected={selected} go={(id) => go('maps', id)} />
      )}
      {tab === 'rules' && (
        <>
          <div className="sr-line sr-docs">
            <span>规则 {info.version}　·　TypeScript　·　Node.js 24</span>
            <div className="sr-links">
              {Object.entries({
                'TASK.md': '任务说明',
                'RULES.md': '游戏规则',
                'API.md': '提交接口',
              }).map(([file, title]) => (
                <a key={file} className="sr-link" href={assets(b, file)} download>
                  <Download />
                  {title}
                </a>
              ))}
            </div>
          </div>
          <Method b={b} />
        </>
      )}
    </div>
  )
}
