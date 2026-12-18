import { useEffect, useState } from 'react'
import {
  ArrowRight,
  CircleDollarSign,
  Columns2,
  Flag,
  Layers,
  PackageOpen,
  Pause,
  Play,
  RotateCcw,
  ShoppingBag,
  Sparkles,
  SkipBack,
  SkipForward,
  StepBack,
  StepForward,
  Trophy,
} from 'lucide-react'
import type { PokerFrame, PokerReplayData, PokerTrace } from '../../../packages/engine/poker.ts'
import { assets, fmt, load, type Benchmark } from '../lib/data'
import { HandCards, JokerCards } from './PokerCards'
import '../poker-replay.css'

type Side = { id: string; name: string; color: string }
type Group = Side & { labels: Record<string, string> }
type View = 'both' | 'left' | 'right'
const greedy = { id: 'greedy', name: '贪心策略', color: 'var(--accent)' }
const random = { id: 'random', name: '随机策略', color: 'var(--orange)' }
const phases: Record<string, string> = {
  BLIND_SELECT: '选关',
  PLAYING_BLIND: '对局',
  CASH_OUT: '结算',
  SHOP: '商店',
  BOOSTER_PACK: '开包',
}

function Hand({ frame }: { frame: PokerFrame }) {
  const { used } = frame
  const effect = used && (
    <div className="pr-use">
      <span>
        {used.source === '库存' ? '库存使用' : '开包即用'} · {used.kind}
      </span>
      <strong>{used.name}</strong>
      <span>{used.effect}</span>
    </div>
  )
  if (!frame.hand.length) {
    if (effect) return <div className="pr-table pr-event">{effect}</div>
    const Icon =
      frame.phase === 'SHOP'
        ? ShoppingBag
        : frame.phase === 'BOOSTER_PACK'
          ? PackageOpen
          : frame.phase === 'CASH_OUT'
            ? CircleDollarSign
            : Flag
    return (
      <div className="pr-table pr-event">
        <Icon />
        <strong>{frame.detail}</strong>
      </div>
    )
  }
  return (
    <div className="pr-table">
      <HandCards frame={frame} />
      {effect}
    </div>
  )
}

function Stock({ cards }: { cards: string[] }) {
  return cards.length ? cards.map((item, i) => <span key={i}>{item}</span>) : <small>暂无</small>
}

function Board({
  trace,
  effects,
  side,
  step,
  seek,
}: {
  trace: PokerTrace
  effects: PokerReplayData['jokerEffects']
  side: Side
  step: number
  seek: (index: number) => void
}) {
  const { frames, game, strategy } = trace
  const end = frames.length - 1
  const index = Math.min(step, end)
  const f = frames[index]
  const done = index === end
  const inRound = f.phase === 'PLAYING_BLIND'
  const score = f.score + (f.handScore ?? 0)
  const { name, color } = side
  const best = frames.findIndex((frame) => frame.handScore === game.bestHandScore)
  const phase = f.blind || phases[f.phase] || '对局'
  const moneyDelta = f.moneyAfter - f.money
  const after = frames[index + 1] ?? f
  const changed =
    f.consumables.length !== after.consumables.length ||
    f.consumables.some((card, i) => card !== after.consumables[i])
  const uses = frames.flatMap((frame, i) => (frame.used ? [{ ...frame.used, step: i + 1 }] : []))
  const round = f.action === 'SELECT_BLIND' ? f.round + 1 : f.round
  const result =
    game.status === 'win'
      ? '通关'
      : game.status !== 'loss'
        ? '中断'
        : inRound && score < f.target
          ? '未达标 · 差 ' + fmt(f.target - score) + ' 分'
          : '未通关'

  return (
    <article
      className="pr-board panel"
      data-strategy={strategy}
      aria-label={name}
      style={{ '--series': color } as React.CSSProperties}
    >
      <header>
        <h3>{name}</h3>
        <small>
          底注 {f.ante} · {round ? '第 ' + round + ' 轮' : '开局'}
        </small>
        <span className={'pill' + (done ? (game.status === 'win' ? ' teal' : ' red') : '')}>
          {done ? result : phase}
        </span>
      </header>
      {inRound ? (
        <>
          <div className="pr-result">
            <span>
              <strong>{fmt(score)}</strong> / {fmt(f.target)} 分
            </span>
            {!f.used && (
              <b>
                {f.detail}
                {f.handScore != null && <span>+{fmt(f.handScore)}</span>}
              </b>
            )}
          </div>
          <div className="meter" aria-hidden="true">
            <span style={{ width: Math.min(100, (100 * score) / f.target) + '%' }} />
          </div>
        </>
      ) : (
        <div className="pr-result pr-balance">
          <span>
            资金 <strong>${fmt(f.moneyAfter)}</strong>
          </span>
          {moneyDelta !== 0 && (
            <b>
              {moneyDelta > 0 ? '收入 +' : '支出 −'}${fmt(Math.abs(moneyDelta))}
            </b>
          )}
          {f.hand.length > 0 && !f.used && <b>{f.detail}</b>}
        </div>
      )}
      <Hand key={index} frame={f} />
      <div className="pr-state">
        {inRound ? (
          <>
            <span>
              可出牌 <b>{f.handsLeft}</b>
            </span>
            <span>
              可弃牌 <b>{f.discardsLeft}</b>
            </span>
            {f.chips != null && f.mult != null && (
              <span className="pr-math">
                筹码 <b>{fmt(f.chips)}</b> × 倍率{' '}
                <b>{f.mult.toLocaleString('zh-CN', { maximumFractionDigits: 6 })}</b>
              </span>
            )}
          </>
        ) : (
          <span>
            第 <b>{index + 1}</b> 步 · {phases[f.phase]}
          </span>
        )}
        <span className="push" title="余额">
          <CircleDollarSign />
          {moneyDelta !== 0 && (
            <>
              {fmt(f.money)} <ArrowRight />
            </>
          )}
          <b>{fmt(f.moneyAfter)}</b>
        </span>
      </div>
      <div className="pr-effects">
        <span>
          <Layers /> 小丑牌
        </span>
        <JokerCards key={index} frame={after} effects={effects} />
      </div>
      <div className="pr-consumables">
        <div className="pr-stock">
          <span>
            <Sparkles /> 消耗牌
          </span>
          {changed && (
            <>
              <Stock cards={f.consumables} />
              <ArrowRight aria-label="操作后" />
            </>
          )}
          <Stock cards={after.consumables} />
        </div>
        {uses.length ? (
          <select
            aria-label={name + '消耗牌使用记录'}
            title="跳转到使用消耗牌的步骤"
            value=""
            onChange={(e) => seek(Number(e.target.value) - 1)}
          >
            <option disabled value="">
              使用记录 · {uses.length} 次
            </option>
            {uses.map((use) => (
              <option key={use.step} value={use.step}>
                第 {use.step} 步 · {use.kind} · {use.name} · {use.source}
              </option>
            ))}
          </select>
        ) : (
          <small>本局未使用</small>
        )}
      </div>
      <footer>
        <button className="text" onClick={() => seek(end)} title="跳至最后一步">
          <Flag /> 终局 · 底注 {frames[end].ante} · {game.round} 轮
        </button>
        {best >= 0 && (
          <button className="text" onClick={() => seek(best)} title="跳至最高单手">
            <Trophy /> 最高单手 {fmt(game.bestHandScore)}
          </button>
        )}
      </footer>
    </article>
  )
}

function Player({ data, view, sides }: { data: PokerReplayData; view: View; sides: Side[] }) {
  const traces = sides
    .filter((_, i) => view === 'both' || i === (view === 'left' ? 0 : 1))
    .map((side) => data.traces.find((t) => t.strategy === side.id)!)
  const main = traces.reduce((a, b) => (a.frames.length >= b.frames.length ? a : b))
  const last = main.frames.length - 1
  const [cursor, setCursor] = useState(() => {
    const step = Number(new URLSearchParams(location.search).get('step'))
    return Number.isInteger(step) && step > 0 && step <= last + 1
      ? step - 1
      : Math.max(
          0,
          main.frames.findIndex((f) => f.phase === 'PLAYING_BLIND'),
        )
  })
  const [playing, setPlaying] = useState(false)
  const [rate, setRate] = useState(1)
  const step = Math.min(cursor, last)
  const finished = step === last
  const rounds = main.frames.flatMap((f, i) =>
    i === 0 || f.round !== main.frames[i - 1].round ? [{ round: f.round, i }] : [],
  )
  function seek(index: number) {
    setPlaying(false)
    setCursor(index)
    updateReplayUrl(sides[0].id, data.seed, index + 1)
  }
  useEffect(() => {
    if (!playing) return
    if (finished) {
      setPlaying(false)
      return
    }
    const timer = window.setTimeout(() => setCursor(step + 1), 1400 / rate)
    return () => window.clearTimeout(timer)
  }, [step, playing, rate, finished])
  return (
    <>
      <div className="panel pr-console">
        <div className="pr-buttons">
          <button
            className="square ghost"
            title="第一步"
            aria-label="第一步"
            disabled={!step}
            onClick={() => seek(0)}
          >
            <SkipBack />
          </button>
          <button
            className="square"
            title="上一步"
            aria-label="上一步"
            disabled={!step}
            onClick={() => seek(step - 1)}
          >
            <StepBack />
          </button>
          <button
            className="primary"
            onClick={() => {
              if (finished) setCursor(0)
              setPlaying(!playing)
            }}
          >
            {playing ? (
              <>
                <Pause /> 暂停
              </>
            ) : finished ? (
              <>
                <RotateCcw /> 重播
              </>
            ) : (
              <>
                <Play /> 播放
              </>
            )}
          </button>
          <button
            className="square"
            title="下一步"
            aria-label="下一步"
            disabled={finished}
            onClick={() => seek(step + 1)}
          >
            <StepForward />
          </button>
          <button
            className="square ghost"
            title="最后一步"
            aria-label="最后一步"
            disabled={finished}
            onClick={() => seek(last)}
          >
            <SkipForward />
          </button>
        </div>
        <label className="pr-position">
          <input
            type="range"
            aria-label="回放进度"
            value={step + 1}
            min={1}
            max={last + 1}
            onChange={(e) => seek(e.target.valueAsNumber - 1)}
          />
          <span>
            {step + 1} / {last + 1} 步
          </span>
        </label>
        <select aria-label="跳转轮次" value="" onChange={(e) => seek(Number(e.target.value))}>
          <option disabled value="">
            跳转轮次
          </option>
          {rounds.map(({ round, i }) => (
            <option key={round} value={i}>
              {round ? '第 ' + round + ' 轮' : '开局'}
            </option>
          ))}
        </select>
        <select aria-label="播放速度" value={rate} onChange={(e) => setRate(Number(e.target.value))}>
          {[0.5, 1, 2, 4].map((v) => (
            <option key={v} value={v}>
              {v}×
            </option>
          ))}
        </select>
      </div>
      <div className={'two pr-boards' + (traces.length === 1 ? ' pr-single' : '')}>
        {traces.map((t) => (
          <Board
            key={t.strategy}
            side={sides.find((s) => s.id === t.strategy)!}
            trace={t}
            effects={data.jokerEffects}
            step={step}
            seek={seek}
          />
        ))}
      </div>
      <small className="pr-note">
        悬停或点按小丑牌和手牌查看效果。上移表示选中，角标包含本步获得的增强和蜡封。手牌和可用次数取操作前状态，分数、资金和小丑牌已计入本步变化。
        消耗牌栏用箭头标出库存变化，选择使用记录可跳到对应步骤。
        {view === 'both' && '两种策略按步数同步，跳转轮次以较长的对局为准。先结束的策略停在终局。'}
        {sides[0].id !== 'greedy' &&
          ' 本组由冻结程序按同种子复跑，双方逐局统计与正式记录一致。随机决策可能与原局不同。'}
      </small>
    </>
  )
}

function updateReplayUrl(pair: string, seed: string, step?: number) {
  const url = new URL(location.href)
  url.searchParams.set('pair', pair)
  url.searchParams.set('seed', seed)
  if (step) url.searchParams.set('step', String(step))
  else url.searchParams.delete('step')
  history.replaceState(null, '', url)
}

export default function PokerReplay({
  b,
  models,
  baselines,
}: {
  b: Benchmark
  models: Group[]
  baselines: Record<string, string>
}) {
  const groups = [...models, { ...greedy, labels: baselines }]
  const query = new URLSearchParams(location.search)
  const [pair, setPair] = useState(() => query.get('pair') ?? query.get('run'))
  const group = groups.find((g) => g.id === pair) ?? groups[0]
  const isModel = group.id !== 'greedy'
  const other = isModel ? greedy : random
  const [selected, setSelected] = useState(() => query.get('seed'))
  const seeds = Object.keys(group.labels)
  const seed = selected && seeds.includes(selected) ? selected : seeds[0]
  const path = 'replays/' + (isModel ? group.id + '/' : '') + seed + '.json'
  const [view, setView] = useState<View>('both')
  const views = {
    both: '并排对比',
    left: isModel ? group.name.split('-')[0] : group.name,
    right: other.name,
  }
  const [data, setData] = useState<{ path: string; replay: PokerReplayData }>()
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let active = true
    setError(false)
    load<PokerReplayData>(assets(b, path))
      .then((replay) => {
        if (
          replay.seed !== seed ||
          ![group.id, other.id].every((id) => replay.traces.some((t) => t.strategy === id))
        )
          throw Error('回放组合不匹配')
        if (active) setData({ path, replay })
      })
      .catch(() => {
        if (active) setError(true)
      })
    return () => {
      active = false
    }
  }, [b, path, seed, group.id, other.id, retry])
  return (
    <section className="pr-replay" aria-label="对局回放">
      <div className="row toolbar">
        {models.length > 0 && (
          <label>
            对比组合
            <select
              aria-label="对比组合"
              value={group.id}
              onChange={(e) => {
                const next = groups.find((g) => g.id === e.target.value)!
                const first = Object.keys(next.labels)[0]
                setPair(next.id)
                setSelected(first)
                setView('both')
                updateReplayUrl(next.id, first)
              }}
            >
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.id === 'greedy' ? '贪心策略 vs 随机策略' : g.name + ' vs 贪心'}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          对局种子
          <select
            aria-label="对局种子"
            value={seed}
            onChange={(e) => {
              setSelected(e.target.value)
              updateReplayUrl(group.id, e.target.value)
            }}
          >
            {seeds.map((s) => (
              <option key={s} value={s}>
                {s} · {group.labels[s]}
              </option>
            ))}
          </select>
        </label>
        <div className="switch">
          {(Object.keys(views) as View[]).map((v) => (
            <button
              key={v}
              aria-pressed={view === v}
              className={view === v ? 'active' : ''}
              onClick={() => setView(v)}
            >
              {v === 'both' && <Columns2 />}
              {views[v]}
            </button>
          ))}
        </div>
      </div>
      {error ? (
        <div className="empty" role="alert">
          回放加载失败
          <button onClick={() => setRetry(retry + 1)}>重试</button>
        </div>
      ) : data?.path === path ? (
        <Player key={path} data={data.replay} view={view} sides={[group, other]} />
      ) : (
        <p role="status">读取对局记录…</p>
      )}
    </section>
  )
}
