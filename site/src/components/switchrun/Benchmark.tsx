import { useEffect, useState } from 'react'
import {
  ArrowUpRight,
  Blocks,
  ChevronRight,
  Code2,
  Download,
  Gamepad2,
  BookOpen,
  FileJson,
  Braces,
} from 'lucide-react'
import { assets, base, download, load, type Benchmark } from '../../lib/data'
import { Method, Tabs } from '../ui'
import { UsageRows } from '../RunDetails'
import { certify, type TestMode } from '../../../../packages/engine/switchrun/publish'
import type { Level } from '../../../../packages/engine/switchrun/game'
import Race, { type Routes } from './Race'
import Results, { type Submission } from './Results'
import TestDesk from './TestDesk'
import { Modes, SolverLink } from './Modes'
import './benchmark.css'

type Info = NonNullable<Benchmark['switchrun']>
type MapInfo = Info['examples'][number]
type Example = Routes & { review: string; code?: string }
const tabs = { test: '如何测试', results: '提交成绩', example: '示例对局', rules: '评测说明' }

function track(run: Submission): TestMode {
  return run.execution?.reference_frames_visible ? 'public' : 'hidden'
}

async function fetchMatch(url: string, info: MapInfo): Promise<Example> {
  const [level, a, b, desc] = await Promise.all([
    load<Level>(url + 'map.json'),
    load(url + 'author.json'),
    info.solverFrames == null ? undefined : load(url + 'solver.json'),
    load<{ review: string; code?: string }>(url + 'review.json'),
  ])
  const { map, proof: author, id: actual } = certify(level, a)
  if (info.mapId !== actual) throw new Error('地图版本已更新，请刷新页面。')
  const solver = info.solverFrames == null ? undefined : certify(map, b).proof
  return { map, author, solver, ...desc }
}

function Review({
  example,
  url,
  creator,
}: {
  example: Example
  url: string
  creator: MapInfo['creator']
}) {
  return (
    <section className="panel sr-review">
      <h3>
        <BookOpen size={18} />
        {example.solver ? '对局复盘' : '关卡解析'}
      </h3>
      {example.review.split('\n\n').map((p, i) => (
        <p key={i}>{p}</p>
      ))}
      <div className="sr-files">
        <a href={url + 'map.json'} download="map.json">
          <FileJson />
          地图
        </a>
        <a href={url + 'author.json'} download="author.json">
          <Download />
          {example.solver ? 'A 的解法' : '作者解法'}
        </a>
        {example.solver && (
          <a href={url + 'solver.json'} download="solver.json">
            <Download />B 的解法
          </a>
        )}
      </div>
      {creator && (
        <div className="runDetails sr-creator">
          <h3>{creator.name} · 制图用量</h3>
          <dl>
            <dt>制图日期</dt>
            <dd>{creator.date}</dd>
            <UsageRows creator={creator.usage} />
          </dl>
        </div>
      )}
    </section>
  )
}

export default function SwitchRunBench({ b, info }: { b: Benchmark; info: Info }) {
  const submissions = b.runs.filter(
    (r): r is Submission =>
      r.protocol === 'external' && !!r.switchrun && !r.example && !r.reference,
  )
  const [tab, setTab] = useState('test')
  const [mode, setMode] = useState<TestMode>('hidden')
  // Browsing other results must not change an organizer's in-progress test.
  const [resultsMode, setResultsMode] = useState<TestMode>()
  const lane = resultsMode ?? mode
  const [id, setId] = useState<string>()
  const [selection, setSelection] = useState<MapInfo>()
  const selected = selection ?? info.examples[0]
  const entries = submissions.filter((r) => r.switchrun.mapId === selected.mapId)
  const counts = {
    hidden: entries.filter((r) => track(r) === 'hidden').length,
    public: entries.filter((r) => track(r) === 'public').length,
  }
  const runs = entries
    .filter((r) => track(r) === lane)
    .sort((a, b) => a.switchrun.frames - b.switchrun.frames)
  const current = runs.find((r) => r.id === id) ?? runs[0]
  const [replay, setData] = useState<Example>()
  const data = replay?.author.mapId === selected.mapId ? replay : undefined
  const [error, setError] = useState('')
  const url = assets(b, 'examples/' + selected.id + '/')
  const needsReplay = tab === 'example' || (tab === 'results' && !!current)
  useEffect(() => {
    function open() {
      const query = new URLSearchParams(window.location.search)
      const linked = submissions.find((r) => r.id === query.get('run'))
      setSelection(
        info.examples.find((e) =>
          linked ? e.mapId === linked.switchrun.mapId : e.id === query.get('example'),
        ) ?? info.examples[0],
      )
      const key = window.location.hash.slice(1)
      const view = Object.hasOwn(tabs, key)
        ? key
        : linked
          ? 'results'
          : query.has('example')
            ? 'example'
            : 'test'
      const requested = query.get('mode') === 'public' ? 'public' : 'hidden'
      setTab(view)
      if (view === 'results') {
        setId(linked?.id)
        setResultsMode(linked ? track(linked) : requested)
      } else setMode(requested)
    }
    open()
    window.addEventListener('popstate', open)
    return () => window.removeEventListener('popstate', open)
  }, [b, info])
  useEffect(() => {
    if (!selection || !needsReplay || data) return
    let active = true
    setError('')
    fetchMatch(url, selection)
      .then((result) => {
        if (active) setData(result)
      })
      .catch((e) => {
        if (active) setError(e.message)
      })
    return () => {
      active = false
    }
  }, [url, selection, needsReplay, data])
  function link(key: string, map: string, value: TestMode) {
    return '?example=' + map + (value === 'public' ? '&mode=public' : '') + '#' + key
  }
  function changeMode(value: TestMode) {
    if (tab === 'results') {
      setId(undefined)
      setResultsMode(value)
    } else setMode(value)
    window.history.replaceState(null, '', link(tab, selected.id, value))
  }
  function go(key: string) {
    if (key === tab) return
    const href =
      key === 'results' && id
        ? '?run=' + id
        : link(key, selected.id, key === 'results' ? lane : mode)
    window.history.pushState(null, '', href)
    setTab(key)
  }
  const mapPicker = info.examples.length > 1 && (
    <div className="switch" role="group" aria-label="选择地图">
      {info.examples.map((x) => (
        <a
          key={x.id}
          href={link(tab, x.id, tab === 'results' ? lane : mode)}
          aria-current={x.id === selected.id ? 'page' : undefined}
        >
          {x.name}
        </a>
      ))}
    </div>
  )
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
          <p>{b.description}</p>
        </div>
        <div className="sr-links">
          <a className="sr-link" href={base + 'switchrun/?editor=1'}>
            <Blocks />
            地图编辑器
          </a>
          <a
            className="sr-link sr-primary"
            href={
              base + 'switchrun/?example=' + selected.id + (mode === 'public' ? '&mode=public' : '')
            }
          >
            <Gamepad2 />
            亲自挑战
          </a>
        </div>
      </div>
      <div className="sr-nav">
        <Tabs items={tabs} value={tab} change={go} />
        <span>规则 {info.version} · TypeScript</span>
      </div>
      {(tab === 'example' || tab === 'results') && (
        <div className="sr-maps">
          {mapPicker}
          {tab === 'example' && selection && (
            <div className="sr-links">
              <Modes compact mode={mode} onChange={changeMode} />
              <SolverLink mode={mode} url={url} />
            </div>
          )}
        </div>
      )}
      {tab === 'rules' && (
        <>
          <div className="sr-files sr-docs">
            <a href={assets(b, 'RULES.md')} download>
              <Download />
              完整规则
            </a>
            <a href={assets(b, 'SDK.md')} download>
              <Braces />
              SDK 文档
            </a>
            <a href={base + 'switchrun/'}>
              练习关卡
              <ArrowUpRight />
            </a>
          </div>
          <Method b={b} />
        </>
      )}
      {selection && (
        <div hidden={tab !== 'test'}>
          <TestDesk
            key={selected.id}
            active={tab === 'test'}
            mapPicker={tab === 'test' && mapPicker}
            example={selected}
            url={url}
            b={b}
            mode={mode}
            onChange={changeMode}
          />
        </div>
      )}
      {tab === 'results' && (
        <>
          <Modes mode={lane} onChange={changeMode} counts={counts} />
          {!current && (
            <div className="panel sr-no-results">
              <h3>
                《{selected.name}》的{lane === 'hidden' ? '隐藏' : '公开'}赛道暂无提交
              </h3>
              <p>同一张地图按赛道分别排名，通关帧数越少越快。</p>
              {entries.length ? (
                <button onClick={() => changeMode(lane === 'hidden' ? 'public' : 'hidden')}>
                  查看{lane === 'hidden' ? '公开' : '隐藏'}赛道（{entries.length}）
                </button>
              ) : (
                <button onClick={() => go('test')}>如何测试</button>
              )}
            </div>
          )}
        </>
      )}
      {needsReplay &&
        (error ? (
          <p role="alert" className="empty">
            {error}
          </p>
        ) : !data ? (
          <div className="empty">正在验证示例解法…</div>
        ) : (
          <>
            {tab === 'results' && current && (
              <Results
                key={current.id}
                b={b}
                challenge={data}
                example={selected}
                runs={runs}
                current={current}
              />
            )}
            {tab === 'example' && (
              <>
                <Race match={data} authorName={selected.creator?.name}>
                  <Review example={data} url={url} creator={selected.creator} />
                </Race>
                {data.code && (
                  <details className="panel sr-code">
                    <summary>
                      <Code2 />
                      查看 B 的解题程序 <small>solver.ts</small>
                    </summary>
                    <div className="sr-files">
                      <p>
                        将源文件放到本图解题包的根目录，运行 <code>node solver.ts</code>{' '}
                        可复现。请使用空白副本，程序会写入提交目录。
                      </p>
                      <button onClick={() => download('solver.ts', data.code!, 'text/plain')}>
                        <Download />
                        下载源码
                      </button>
                    </div>
                    <pre>{data.code}</pre>
                  </details>
                )}
              </>
            )}
          </>
        ))}
    </div>
  )
}
