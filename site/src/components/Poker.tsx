import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, Download, ExternalLink, PlayCircle, Shuffle, Target, Terminal } from 'lucide-react'
import { summarizePoker, type PokerSummary } from '../../../packages/engine/poker.ts'
import {
  assets,
  download,
  fmt,
  pct,
  runData,
  type Benchmark,
  type ExternalRun,
  type Item,
  type Work,
} from '../lib/data'
import type { Library, PokerRecord } from '../lib/local'
import { Tabs, Method } from './ui'
import WorkPrompt, { AdditionalPrompts, CopyText } from './WorkPrompt'
import { WorkDetails } from './RunDetails'
import Review, { Markdown } from './Review'
import PokerReplay from './PokerReplay'
import '../poker.css'

const tabs = { overview: '成绩总览', replay: '对局回放', strategy: '策略与评价', rules: '测试说明' }
const colors = ['var(--blue)', 'var(--purple)', 'var(--bad)', '#988025', 'var(--ink)']
type Board = NonNullable<Benchmark['poker']>
type Row = {
  id: string
  name: string
  tag: string
  color: string
  stats: PokerSummary
  url?: string
  local?: PokerRecord
  run?: ExternalRun
}
const baselines = {
  greedy: {
    name: '贪心策略',
    color: 'var(--accent)',
    icon: Target,
    method:
      '枚举最多 1,000 种出牌组合，用可见的牌型预览估算分数。若当前得分节奏不够过关，保留计分牌并尝试换牌。商店优先购买预设的效果牌和升级包。',
    review:
      '能主动凑牌并利用商店提升得分。估分时没有完整考虑效果牌联动、重复触发和长期收益，在后期快速上升的分数目标面前更容易失利。',
  },
  random: {
    name: '随机策略',
    color: 'var(--orange)',
    icon: Shuffle,
    method:
      '从可推进对局的合法动作类型中随机选择一类，再随机选择具体动作或手牌。跳过手牌排序和位置调整，不按预期得分筛选。',
    review:
      '用于检查协议和对局流程。偶尔也会凑出高分牌型，但无法稳定地在有限次数内达标。可以用它判断新程序是否真正利用了局面信息。',
  },
}

function Reach({ rows }: { rows: Row[] }) {
  const [stage, setStage] = useState(3)
  const [hidden, hide] = useState<string[]>([])
  const visible = rows.filter((r) => !hidden.includes(r.id))
  const ticks = Array.from({ length: 9 }, (_, i) => i)
  const title = (i: number) => (i === 8 ? '通关' : '底注 ' + (i + 1))
  return (
    <section className="panel pk-reach" aria-label="阶段到达率">
      <div className="row pk-heading">
        <h3>阶段到达率</h3>
        <div className="pk-legend">
          {rows.map((r) => {
            const shown = !hidden.includes(r.id)
            return (
              <button
                key={r.id}
                className="text"
                aria-pressed={shown}
                disabled={shown && visible.length === 1}
                onClick={() => hide(shown ? [...hidden, r.id] : hidden.filter((id) => id !== r.id))}
              >
                <span className="pk-key" style={{ background: r.color }} />
                {r.name}
              </button>
            )
          })}
        </div>
      </div>
      <div className="pk-chart">
        <div className="pk-plot">
          {[0, 25, 50, 75, 100].map((n) => (
            <div key={n} className="pk-grid" style={{ bottom: n + '%' }}>
              <span>{n}%</span>
            </div>
          ))}
          <div className="pk-marker" style={{ left: stage * 12.5 + '%' }} />
          {visible.map(({ id, color, stats: { count, reached } }) => {
            const points = reached.map((n, i) => i * 100 + ',' + (100 - (n / count) * 100)).join(' ')
            return (
              <div key={id} className="pk-series" style={{ color }} aria-hidden="true">
                <svg viewBox="0 0 800 100" width="100%" height="100%" preserveAspectRatio="none">
                  <polygon
                    points={'0,100 ' + points + ' 800,100'}
                    fill="currentColor"
                    fillOpacity=".055"
                  />
                  <polyline
                    points={points}
                    fill="none"
                    stroke="currentColor"
                    vectorEffect="non-scaling-stroke"
                    strokeWidth="2.6"
                    strokeLinejoin="round"
                    strokeDasharray={id === 'random' ? '6 4' : undefined}
                  />
                </svg>
                {reached.map((n, i) => (
                  <span
                    key={i}
                    className={stage === i ? 'picked' : ''}
                    style={{ left: i * 12.5 + '%', bottom: (100 * n) / count + '%' }}
                  />
                ))}
              </div>
            )
          })}
          {ticks.map((i) => (
            <button
              type="button"
              key={i}
              aria-label={
                title(i) +
                '，' +
                visible.map((r) => r.name + ' ' + pct(r.stats.reached[i], r.stats.count)).join('，')
              }
              aria-pressed={stage === i}
              className="pk-tick"
              style={{ left: i * 12.5 + '%' }}
              onPointerEnter={() => setStage(i)}
              onClick={() => setStage(i)}
              onFocus={() => setStage(i)}
            >
              <span>{i === 8 ? '通关' : i + 1}</span>
            </button>
          ))}
        </div>
        <div className="pk-focus" aria-live="polite">
          <b>{stage === 8 ? '通过第 8 底注' : '到达第 ' + (stage + 1) + ' 底注'}</b>
          {visible.map(({ id, name, color, stats: s }) => (
            <div key={id}>
              <small>
                <span className="pk-key" style={{ background: color }} />
                {name}
              </small>
              <div className="row">
                <strong style={{ color }}>{pct(s.reached[stage], s.count)}</strong>
                <span>
                  {fmt(s.reached[stage])} / {fmt(s.count)} 局
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>
      <small>横轴为底注阶段。选择图中任一列查看到达局数，点击策略名可切换曲线。</small>
    </section>
  )
}

function Results({ rows, focus }: { rows: Row[]; focus: string | null }) {
  const headers = ['通关率', '平均底注', '平均轮次', '最高底注', '最高单手', '正常完成率', '开发局数']
  return (
    <section className="panel pk-results">
      <div className="pk-heading row">
        <h3>策略成绩</h3>
        <small>按通关率、平均底注排序</small>
      </div>
      <table aria-label="策略成绩">
        <thead>
          <tr>
            <th>策略</th>
            {headers.map((h) => (
              <th key={h}>{h}</th>
            ))}
            <th>逐局数据</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ id, name, tag, color, stats: s, local, url, run }) => (
            <tr key={id} className={focus === id ? 'pk-active' : ''}>
              <th scope="row">
                <div>
                  <span className="pk-key" style={{ background: color }} />
                  {name}
                  <span className="pill">{tag}</span>
                </div>
              </th>
              {[
                pct(s.wins, s.count),
                s.meanAnte?.toFixed(2) ?? '—',
                s.meanRound?.toFixed(2) ?? '—',
                s.peak,
                fmt(s.bestHand),
                pct(s.completed, s.count),
                run?.usage?.development_games == null ? '—' : fmt(run.usage.development_games),
              ].map((v, i) => (
                <td key={headers[i]} data-metric={headers[i]}>
                  {v}
                </td>
              ))}
              <td>
                {local ? (
                  <button
                    className="text"
                    aria-label={'下载' + name + '逐局数据'}
                    onClick={() => download('poker-rogue.json', JSON.stringify(local.results))}
                  >
                    <Download />
                    JSON
                  </button>
                ) : (
                  <a href={url} download={id + '.json'} aria-label={'下载' + name + '逐局数据'}>
                    <Download />
                    JSON
                  </a>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <small>
        正常完成包含胜负两种结果。平均底注取正常完成的每局最高底注的均值。开发局数为提交前消耗的试跑额度，不计入正式成绩。
      </small>
    </section>
  )
}

type PokerNotes = Omit<Work, 'results'> & { strategy?: string; strategyTree?: Work['reviewTree'] }
function Notes({ b, run }: { b: Benchmark; run: ExternalRun }) {
  const [data, set] = useState<PokerNotes>()
  const [error, fail] = useState(false)
  useEffect(() => {
    let active = true
    runData<PokerNotes>(b, run.id)
      .then((d) => {
        if (active) set(d)
      })
      .catch(() => {
        if (active) fail(true)
      })
    return () => {
      active = false
    }
  }, [b, run.id])
  return (
    <div className="pk-notes">
      <WorkDetails run={run} title="运行详情" />
      {(error || data?.strategy || data?.review || !!data?.additional_prompts?.length) && (
        <div>
          {error && <p role="alert">无法加载策略说明，请刷新重试。</p>}
          {data?.strategy && <Markdown text={data.strategy} tree={data.strategyTree} />}
          {data?.review && <Review data={data} />}
          {!!data?.additional_prompts?.length && <AdditionalPrompts prompts={data.additional_prompts} />}
        </div>
      )}
    </div>
  )
}

function Strategies({
  b,
  rows,
  openReplay,
}: {
  b: Benchmark
  rows: Row[]
  openReplay: (id: string) => void
}) {
  return (
    <div className="two pk-strategies">
      {rows.map((r) => {
        const baseline = r.id === 'greedy' || r.id === 'random' ? baselines[r.id] : undefined
        const Icon = baseline?.icon
        return (
          <section className={r.run ? 'panel pk-run' : 'panel'} key={r.id}>
            <h3>
              {Icon && <Icon style={{ color: r.color }} />}
              {r.name}
              <span className="pill">{r.tag}</span>
            </h3>
            {baseline && (
              <>
                <p>{baseline.method}</p>
                <h4>策略观察</h4>
                <p>{baseline.review}</p>
              </>
            )}
            {r.run && <Notes b={b} run={r.run} />}
            <div className="pk-health">
              <span>
                正常完成 <b>{fmt(r.stats.completed)} 局</b>
              </span>
              <span>
                非法动作 <b>{r.stats.invalidActions} 次</b>
              </span>
              <span>
                超时 <b>{r.stats.timeouts} 局</b>
              </span>
            </div>
            {(baseline || r.run?.poker?.labels) && (
              <button className="text" onClick={() => openReplay(baseline ? 'greedy' : r.id)}>
                {baseline ? '对比两种基线的决策' : '与贪心策略同种子回放'} <ArrowRight />
              </button>
            )}
          </section>
        )
      })}
    </div>
  )
}

const repository = 'https://github.com/litzh/llmbench'
const terminals = [
  ['终端一 · 启动服务', 'npm ci\nnpm run poker:serve'],
  ['终端二 · 试跑一局', 'cd runs/poker-local\nnode test.mjs ./examples --games 1'],
]

function LocalGuide() {
  return (
    <section className="panel pk-local" aria-label="本地试跑">
      <div className="row pk-heading">
        <h3>本地试跑</h3>
        <a
          className="actionLink"
          href={repository + '/blob/master/tools/poker-rogue/README.md'}
          target="_blank"
          rel="noopener noreferrer"
        >
          GitHub 评测指南 <ExternalLink size={15} />
        </a>
      </div>
      <p>
        从{' '}
        <a href={repository} target="_blank" rel="noopener noreferrer">
          GitHub 仓库
        </a>{' '}
        下载并解压完整项目，内含引擎和示例策略。安装 Node.js 24 或更高版本，在项目根目录打开两个终端。
      </p>
      <div className="pk-terminals">
        {terminals.map(([title, commands]) => (
          <div key={title}>
            <div className="row">
              <b>{title}</b>
              <CopyText text={commands} label="复制命令" />
            </div>
            <pre>
              <code>{commands}</code>
            </pre>
          </div>
        ))}
      </div>
      <small>
        等终端一显示端口后，再运行终端二的命令。报告保存在
        runs/poker-local/dev-runs/。试跑结束后，在终端一按 Ctrl+C 停止服务。
      </small>
    </section>
  )
}

export default function Poker({
  b,
  items,
  lib,
  poker,
}: {
  b: Benchmark
  items: Item[]
  lib: Library
  poker: Board
}) {
  const [tab, select] = useState(() =>
    Object.hasOwn(tabs, location.hash.slice(1)) ? location.hash.slice(1) : 'overview',
  )
  const query = new URLSearchParams(location.search)
  const focus = query.get('local') || query.get('run')
  function change(key: string) {
    select(key)
    history.replaceState(
      null,
      '',
      location.pathname + location.search + (key === 'overview' ? '' : '#' + key),
    )
  }
  function openReplay(id: string) {
    query.set('pair', id)
    query.delete('seed')
    query.delete('step')
    history.replaceState(null, '', '?' + query + '#replay')
    select('replay')
  }
  const rows = useMemo(() => {
    const all: Row[] = poker.baselines.map(({ id, stats }) => ({
      id,
      stats,
      name: baselines[id].name,
      color: baselines[id].color,
      tag: '基线',
      url: assets(b, 'baselines/' + id + '.json'),
    }))
    const color = () => colors[(all.length - 2) % colors.length]
    for (const run of b.runs)
      if (run.protocol === 'external' && run.poker) {
        all.push({
          id: run.id,
          name: run.name,
          color: color(),
          tag: run.reference ? '参考' : '参评',
          run,
          stats: run.poker,
          url: assets(b, 'results/' + run.id + '.json'),
        })
      }
    for (const local of lib.records)
      if (local.kind === 'poker' && local.benchmark === b.id && local.hash === b.hash) {
        all.push({
          id: local.id,
          name: local.name,
          tag: '本地',
          local,
          color: color(),
          stats: summarizePoker(local.results),
        })
      }
    return all.sort(
      (a, c) => c.stats.wins - a.stats.wins || (c.stats.meanAnte ?? 0) - (a.stats.meanAnte ?? 0),
    )
  }, [b, poker, lib.records])
  return (
    <div className="pk-page">
      <Tabs items={tabs} value={tab} change={change} />
      {tab === 'overview' && (
        <>
          <div className="toolbar row">
            <small>公开对照组 · 红色牌组 · 白色难度 · 全解锁</small>
            <div className="actions">
              <button className="compact" onClick={() => change('rules')}>
                <Terminal />
                本地试跑
              </button>
              <button className="compact" onClick={() => change('replay')}>
                <PlayCircle />
                查看精选回放
              </button>
            </div>
          </div>
          <Reach rows={rows} />
          <Results rows={rows} focus={focus} />
        </>
      )}
      {tab === 'replay' && (
        <PokerReplay
          b={b}
          baselines={poker.labels}
          models={rows.flatMap(({ id, name, color, run }) => {
            const labels = run?.poker?.labels
            return labels && Object.keys(labels).length ? [{ id, name, color, labels }] : []
          })}
        />
      )}
      {tab === 'strategy' && <Strategies b={b} rows={rows} openReplay={openReplay} />}
      {tab === 'rules' && (
        <>
          <LocalGuide />
          <div className="toolbar row">
            <small>
              第 2 版含 6 篇规则详解和 335
              条离线图鉴。模型任务包不含引擎，连接评测方本机服务后，每个模型可试跑 1,000 局。
            </small>
            <a
              className="actionLink"
              href={assets(b, 'poker-rogue-task.zip')}
              download="poker-rogue-task.zip"
            >
              <Download size={15} />
              下载模型任务包（ZIP）
            </a>
          </div>
          <WorkPrompt b={b} items={items} q={items[0]} choose={() => {}} />
          <a className="pk-protocol" href={assets(b, 'protocol.md')} download="poker-rogue-protocol.md">
            <Download />
            下载接口与成绩格式说明（评测方专用）
          </a>
          <Method b={b} />
        </>
      )}
    </div>
  )
}
