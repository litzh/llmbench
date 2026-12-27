import { useEffect, useState } from 'react'
import { Columns2 } from 'lucide-react'
import {
  PokerReplay as Player,
  type ReplaySide as Side,
  type ReplayView as View,
} from 'poker-rogue-engine/ui'
import { pokerReplay, type PokerReplayData } from 'poker-rogue-engine/replay/schema'
import 'poker-rogue-engine/ui/replay.css'
import { assets, load, type Benchmark } from '../lib/data'

type Group = Side & { labels: Record<string, string> }
const greedy = { id: 'greedy', name: '贪心策略', color: 'var(--accent)' }
const random = { id: 'random', name: '随机策略', color: 'var(--orange)' }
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
    left: group.name,
    right: other.name,
  }
  const [data, setData] = useState<{ path: string; replay: PokerReplayData }>()
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let active = true
    setError(false)
    load<unknown>(assets(b, path))
      .then((raw) => pokerReplay.parse(raw))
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
        <Player
          key={path}
          data={data.replay}
          view={view}
          sides={[group, other]}
          initialStep={Number(query.get('step'))}
          onSeek={(step) => updateReplayUrl(group.id, seed, step)}
          note={
            isModel
              ? '引擎按记录动作还原对局，双方逐局统计与正式成绩一致。重新运行含随机决策的策略时，出牌可能不同。'
              : undefined
          }
        />
      ) : (
        <p role="status">读取对局记录…</p>
      )}
    </section>
  )
}
