import { matchesDataset } from '@llmbench/engine/types'
import Spatial from './Spatial'
import { isSpatialReport, projectCards } from '../lib/spatial'
import { questionLink } from '../lib/questionLinks'
import LocalGuide from './LocalGuide'
import { Intro, BenchmarkCrumb } from './ui'
import { useState, useEffect, useMemo, lazy, Suspense } from 'react'
import {
  ArrowRight,
  BookOpen,
  ArrowUpRight,
  Layers,
  Box,
  ChevronRight,
  LayoutGrid,
  FileText,
  Code2,
  FlaskConical,
  Plus,
  Moon,
  Sun,
  Search,
  List,
  Laptop,
  Upload,
  Bot,
  Clock3,
  Spade,
  Gamepad2,
  Music,
  Trophy,
} from 'lucide-react'
import {
  assets,
  base,
  benchUrl,
  categories,
  categoryIds,
  protocolName,
  runResult,
  publishedResults,
  type Benchmark,
  type Catalog,
  type Item,
} from '../lib/data'
import { complete, useLocal, type Library } from '../lib/local'
import { NewExperiment, type Start } from './Experiments'
import { ModelLabels, createModelLabels, useModelLabels } from '../lib/model'
import { asRun, loadBank } from '../lib/live'
import Reasoning from './Reasoning'
import Works from './Works'
import Poker from './Poker'
import Metrics from './Metrics'
import BlackBox from './blackbox/BlackBox'
import { useModelTestLink } from './ModelTest'
import SwitchMaze from './switchmaze/Benchmark'
import SwitchRunBench from './switchrun/Benchmark'
import StrudelEar from './strudel/StrudelEar'
import Leaderboard from './Leaderboard'
import type { QuestionScore } from '../lib/leaderboard'
const Practice = lazy(() => import('./harness/Practice'))
const WebHarness = lazy(() => import('./harness/WebHarness'))

const PokerChallengePage = lazy(() => import('./poker/ChallengePage'))

function participation(b: Benchmark) {
  if (b.scoring === 'poker-challenge') return '按尝试次数排名'
  if (b.scoring === 'blackbox') return '手动试玩 · 模型测试'
  const models = new Set(b.runs.filter((r) => !r.reference).map((r) => r.model)).size
  if (!models) {
    if (b.switchrun) return b.switchrun.solvers.length + ' 个公开求解器'
    if (b.poker) return b.poker.baselines.length + ' 种基线'
    if (b.strudelEar) return '在线试听 · 本地评测'
    if (b.execution === 'browser') return '模型测试'
  }
  return models + (models && b.runs.every((r) => r.example) ? ' 个模拟模型' : ' 个模型')
}

function resultTitle(b: Benchmark, suite: string) {
  const title = b.strudelEar && b.suites.find((s) => s.id === suite)?.title
  return title ? b.title + ' · ' + title : b.title
}

function BenchmarkCard({ b, query }: { b: Benchmark; query: string }) {
  const ext = b.execution === 'external'
  const example = query && b.switchrun?.examples.find((e) => e.name.toLowerCase().includes(query))
  return (
    <a
      className={'benchmark ' + (ext ? 'html' : 'mr')}
      href={
        benchUrl(b.id === 'mrbench-structures' ? 'mrbench' : b.id) +
        (example ? '?example=' + example.id : '')
      }
    >
      <div className="art">
        {b.cover ? (
          <img className="cover" alt="" src={assets(b, 'cover.svg')} />
        ) : (
          <div className="cover fallback">{ext ? <Code2 /> : <Box />}</div>
        )}
        <span className="label">
          {b.switchrun || b.scoring === 'switchmaze' ? (
            <Gamepad2 />
          ) : b.poker || b.scoring === 'poker-challenge' ? (
            <Spade />
          ) : b.strudelEar ? (
            <Music />
          ) : ext ? (
            <Code2 />
          ) : (
            <Box />
          )}
          {b.scoring === 'poker-challenge'
            ? 'Web Harness · 模型直玩'
            : b.poker || b.switchrun || b.strudelEar || b.metrics
              ? '外部执行 · 自动评分'
              : ext
                ? '外部执行'
                : '推理题库'}
        </span>
      </div>
      <div className="caption">
        <div className="row">
          <h3>{b.title}</h3>
          <ArrowUpRight />
        </div>
        <p>{b.description}</p>
        <div className="meta">
          <span className={'pill ' + (ext ? 'warm' : 'teal')}>{b.topic}</span>
          <span>
            <FileText />
            {b.switchrun
              ? b.count + ' 张公开图'
              : b.scoring === 'poker-challenge'
                ? b.count + ' 个挑战'
                : b.poker
                  ? b.poker.baselines[0].stats.count.toLocaleString('zh-CN') + ' 局 / 策略'
                  : b.strudelEar
                    ? b.count + ' 首曲目'
                    : b.count + ' 道题'}
          </span>
          <span>
            <Layers />
            {participation(b)}
          </span>
        </div>
      </div>
    </a>
  )
}

function Home({ list: catalog, start }: { list: Benchmark[]; start: Start }) {
  const list = projectCards(catalog)
  const [topic, setTopic] = useState(''),
    [search, setSearch] = useState(''),
    [grid, setGrid] = useState(true)
  const query = search.trim().toLowerCase()
  const ordered = list.toSorted(
    (a, b) =>
      Number(b.id === categories[b.category].featured) -
      Number(a.id === categories[a.category].featured),
  )
  const entries = ordered.filter(
    (b) =>
      (!topic || b.topic === topic) &&
      [
        b.title,
        b.description,
        b.scoring === 'mrbench' ? '心理旋转 投影对照 DSL 方块计数 近似辨别 结构重建' : '',
        b.scoring === 'poker-challenge' ? '扑克 小丑牌 直接玩游戏 挑战 固定种子' : '',
        b.topic,
        categories[b.category].title,
        b.id,
        b.switchrun
          ? '跳跃 地图 TypeScript 编程 接口 对抗 通用求解器 ' +
            b.switchrun.examples.map((e) => e.name).join(' ')
          : b.poker
            ? '扑克 回放 策略 json'
            : b.strudelEar
              ? '音乐 音频 听音复现 strudel repl 作曲 声学'
              : b.execution === 'external'
                ? 'html'
                : '',
      ]
        .join(' ')
        .toLowerCase()
        .includes(query),
  )
  const recent = publishedResults(catalog)
    .sort((a, b) => b.r.date.localeCompare(a.r.date))
    .slice(0, 5)
  return (
    <>
      <Intro title="评测" desc="从题库挑选题目运行测试，或进入专项评测查看方法、成绩和作品。">
        <div className="actions browse-bank">
          <a className="primary-link" href={questionLink('all')}>
            <BookOpen />
            浏览题库
          </a>
          <button onClick={() => start()}>
            <Plus />
            新建试验
          </button>
          <label className="search">
            <Search size={18} />
            <input
              type="search"
              aria-label="搜索评测"
              placeholder="搜索评测…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
        </div>
      </Intro>
      <div className="row filter">
        <div className="filters">
          {['', ...new Set(ordered.map((b) => b.topic))].map((t) => (
            <button
              key={t}
              aria-pressed={topic === t}
              className={topic === t ? 'active' : ''}
              onClick={() => setTopic(t)}
            >
              {t || '全部'}
              <span>{list.filter((b) => !t || b.topic === t).length}</span>
            </button>
          ))}
        </div>
        <div className="switch">
          <button
            className={'square ' + (grid ? 'active' : '')}
            aria-label="卡片视图"
            aria-pressed={grid}
            onClick={() => setGrid(true)}
          >
            <LayoutGrid />
          </button>
          <button
            className={'square ' + (!grid ? 'active' : '')}
            aria-label="列表视图"
            aria-pressed={!grid}
            onClick={() => setGrid(false)}
          >
            <List />
          </button>
        </div>
      </div>
      {categoryIds.map((id) => {
        const { title, description, tone } = categories[id]
        const items = entries.filter((b) => b.category === id)
        if (!items.length) return null
        return (
          <section className="catalogGroup" key={id} aria-labelledby={'category-' + id}>
            <div className="catalogHeading">
              <h2 id={'category-' + id}>{title}</h2>
              <span className={'pill ' + tone}>{items.length}</span>
              <p>{description}</p>
            </div>
            <div className={'catalog ' + (grid ? 'grid' : 'list')}>
              {items.map((b) => (
                <BenchmarkCard key={b.id} b={b} query={query} />
              ))}
            </div>
          </section>
        )
      })}
      {!entries.length && (
        <div className="empty">
          没有匹配的评测
          <button
            onClick={() => {
              setTopic('')
              setSearch('')
            }}
          >
            清除筛选
          </button>
        </div>
      )}
      {recent.length > 0 && (
        <>
          <div className="row section">
            <h2>最近更新</h2>
            <a href={base + 'leaderboard/'}>
              查看榜单 <ArrowRight />
            </a>
          </div>
          <div className="feed">
            {recent.map(({ b, r }) => (
              <a key={b.id + r.id} href={benchUrl(b.id) + '?run=' + r.id}>
                <time>{r.date.slice(5).replace('-', ' 月 ')} 日</time>
                <span className="updateType">{protocolName[r.protocol]}</span>
                <strong>
                  {r.name} · {resultTitle(b, r.suite)}
                </strong>
                <small className="push">{runResult(r, false, b)}</small>
                <ChevronRight />
              </a>
            ))}
          </div>
        </>
      )}
    </>
  )
}
function Detail({ b, lib, start }: { b: Benchmark; lib: Library; start: Start }) {
  const archived = b.scoring === 'mrbench' && b.id !== 'mrbench-structures'
  useModelTestLink(!archived && b.execution === 'browser', () => start(b))
  const [items, setItems] = useState<Item[]>([]),
    [error, setError] = useState(false)
  useEffect(() => {
    loadBank(b)
      .then(({ questions, keys }) =>
        setItems(questions.map((q) => ({ ...q, answer: keys[q.id].answer, maze: keys[q.id].maze }))),
      )
      .catch(() => setError(true))
  }, [b])
  const external = b.execution === 'external'
  const { localLabels } = useModelLabels()
  const current = useMemo(
    () => ({
      ...b,
      runs: [
        ...lib.records.flatMap((r) =>
          r.kind === 'live' &&
          matchesDataset(r.experiment, b) &&
          r.benchmark === b.id &&
          r.experiment.predictions.length
            ? [asRun(r, localLabels(r).title)]
            : [],
        ),
        ...b.runs,
      ],
    }),
    [b, lib.records, localLabels],
  )
  return (
    <>
      <BenchmarkCrumb b={b} />
      {b.scoring === 'mrbench' && (
        <a href={benchUrl('mrbench')} className="text">
          返回空间推理题库
        </a>
      )}
      <Intro
        title={b.title}
        desc={
          b.poker
            ? `${b.topic} · ${b.dataset} · 每种策略使用相同的 ${b.poker.baselines[0].stats.count.toLocaleString('zh-CN')} 个种子`
            : `${b.topic} · ${b.dataset} · ${b.count} 道题 · ${external ? '本地工具执行' : '本地模型测试'}`
        }
      >
        {archived ? null : b.poker ? (
          <div className="actions browse-bank">
            <a href={benchUrl('poker-challenge')}>
              让模型直接闯关 <ArrowRight size={17} />
            </a>
            <button className="primary" onClick={() => start(b)}>
              <Upload />
              导入策略成绩
            </button>
          </div>
        ) : external ? (
          b.scoring === 'manual' && (
            <button className="primary" onClick={() => start(b)}>
              <Upload />
              导入我的作品
            </button>
          )
        ) : (
          <button className="primary" onClick={() => start(b)}>
            <Bot />
            模型测试
          </button>
        )}
      </Intro>
      {b.id === 'mrbench-structures' && <LocalGuide project={b.id} compact />}
      {archived && <p role="status">这份题库已归档，仅供查阅历史题面和成绩。</p>}
      {b.scoring === 'manual' && b.count === 1 && (
        <LocalGuide project="html" benchmark={b.id} compact />
      )}
      {error ? (
        <p role="alert">题目加载失败，请刷新页面重试。</p>
      ) : !items.length ? (
        <p>正在加载题目…</p>
      ) : b.scoring === 'switchmaze' ? (
        <SwitchMaze b={current} items={items} start={start} />
      ) : b.poker ? (
        <Poker b={b} lib={lib} poker={b.poker} />
      ) : b.metrics ? (
        <Metrics b={b} items={items} />
      ) : external ? (
        <Works b={b} items={items} lib={lib} />
      ) : (
        <Reasoning
          key={current.runs.length ? 1 : 0}
          b={current}
          items={items}
          lib={lib}
          start={start}
        />
      )}
    </>
  )
}
export default function App({
  catalog,
  page,
  scores = [],
}: {
  catalog: Catalog
  page: string
  scores?: QuestionScore[]
}) {
  const labels = useMemo(() => createModelLabels(catalog), [catalog])
  const list = catalog.benchmarks,
    b = list.find((b) => page === 'benchmarks/' + b.id)
  const [dark, setDark] = useState(false),
    [config, setConfig] = useState<{ b?: Benchmark; ids?: string[]; run?: string } | null>(null)
  const lib = useLocal(list)
  const section =
    page === 'models' || page === 'leaderboard'
      ? 'leaderboard'
      : page === 'lab' || page === 'harness'
        ? 'lab'
        : 'index'
  const [resultView, setResultView] = useState(false)
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    setResultView(isSpatialReport(params))
  }, [])
  const start: Start = (b, ids, run) => setConfig({ b, ids, run })
  useEffect(() => setDark(document.documentElement.dataset.theme === 'dark'), [])
  function toggle() {
    const theme = dark ? 'light' : 'dark'
    document.documentElement.dataset.theme = theme
    setDark(!dark)
    try {
      localStorage.setItem('llmbench-theme', theme)
    } catch {}
  }
  const active = lib.records.filter(
    (r) => r.kind === 'replay' && r.started && complete(r, lib.now) < r.ids.length,
  )
  return (
    <ModelLabels value={labels}>
      <header id="top">
        <div className="top wrap">
          <a className="brand" href={base}>
            <img alt="" src={base + 'mark.svg'} />
            LLMBench
          </a>
          <nav>
            {(
              [
                ['index', '评测', LayoutGrid],
                ['leaderboard', '榜单', Trophy],
                ['lab', '我的试验', FlaskConical],
              ] as const
            ).map(([key, title, Icon]) => (
              <a
                key={key}
                className={section === key ? 'on' : ''}
                aria-current={section === key ? 'page' : undefined}
                href={base + (key === 'index' ? '' : key + '/')}
              >
                <Icon />
                {title}
              </a>
            ))}
          </nav>
          <div className="actions push">
            <button className="square ghost" aria-label="切换明暗" onClick={toggle}>
              {dark ? <Sun /> : <Moon />}
            </button>
          </div>
        </div>
      </header>
      <main id="main" className="wrap">
        {lib.error && <p role="alert">浏览器本地存储不可用，无法持久保存试验。</p>}
        {b?.scoring === 'poker-challenge' ? (
          <Suspense fallback={<p>正在载入挑战…</p>}>
            <PokerChallengePage b={b} lib={lib} />
          </Suspense>
        ) : b?.scoring === 'blackbox' ? (
          <BlackBox b={b} lib={lib} />
        ) : b?.switchrun ? (
          <SwitchRunBench b={b} info={b.switchrun} />
        ) : b?.strudelEar ? (
          <StrudelEar b={b} info={b.strudelEar} />
        ) : (b?.id === 'mrbench' || b?.id === 'mrbench-structures') && !resultView ? (
          <Spatial list={list} lib={lib} start={start} />
        ) : b ? (
          <Detail b={b} start={start} lib={lib} />
        ) : section === 'leaderboard' ? (
          <Leaderboard list={list} scores={scores} />
        ) : page === 'harness' || page === 'lab' || page === 'questions' ? (
          <Suspense fallback={<p role="status">正在加载…</p>}>
            {page === 'harness' ? (
              <WebHarness lib={lib} />
            ) : (
              <Practice page={page} list={list} lib={lib} start={start} />
            )}
          </Suspense>
        ) : (
          <Home list={list} start={start} />
        )}
      </main>
      <footer id="foot" className="wrap">
        <span>
          LLMBench <i>/</i> 模型评测与作品展示
        </span>
        <small>
          <Laptop />
          试验记录保存在当前浏览器
        </small>
      </footer>
      {active.length > 0 && page !== 'lab' && (
        <aside id="progress">
          <div className="row wrap">
            <a href={base + 'lab/'}>
              <Clock3 />
              {active.length} 项试验回放中 · 查看进度
              <ChevronRight />
            </a>
          </div>
        </aside>
      )}
      {config && (
        <NewExperiment
          key={config.b?.id}
          list={list}
          config={config}
          lib={lib}
          close={() => setConfig(null)}
        />
      )}
    </ModelLabels>
  )
}
