import LocalGuide from '../LocalGuide'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  BookOpen,
  Flag,
  Gamepad2,
  ListVideo,
  Play,
  Swords,
  Trophy,
  Zap,
} from 'lucide-react'
import { base } from '../../lib/data'
import { FPS } from '@llmbench/engine/switchrun/game'
import { arenas } from '@llmbench/engine/switchrun/duel/maps'
import { bots, type Match, type Bot } from '@llmbench/engine/switchrun/duel/battle'
import {
  Viewer,
  decode,
  label,
  number,
  standings,
  tactics,
  versus,
  winner,
  type Race,
} from '@llmbench/arena-ui'

const pages = ['对战回放', '积分榜', '对战规则']
const tracks = ['全部', ...arenas.map((a) => a.name)]

function updateLocation(index: number, frame: number) {
  window.history.replaceState(null, '', '?match=' + (index + 1) + (frame ? '&frame=' + frame : ''))
}

function Score({ games, choose }: { games: Race[]; choose: (bot: Bot) => void }) {
  const rows = standings(games)
  return (
    <main className="article">
      <h1>积分榜</h1>
      <p>{games.length} 场双循环对战 · 胜 3 分，平 1 分，负 0 分。每张图交换一次出生位置。</p>
      <section className="panel">
        <table>
          <thead>
            <tr>
              {['排名', '求解器', '场次', '胜', '平', '负', '积分'].map((s) => (
                <th key={s}>{s}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={row.bot}>
                <td>
                  {i && row.points === rows[i - 1].points
                    ? rows.findIndex((r) => r.points === row.points && r.wins === row.wins) + 1
                    : i + 1}
                </td>
                <td>
                  <button onClick={() => choose(row.bot)}>
                    {row.bot}
                    <ListVideo />
                  </button>
                </td>
                <td>{row.played.length}</td>
                <td>{row.wins}</td>
                <td>{row.draws}</td>
                <td>{row.losses}</td>
                <td className="pts">{row.points}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <h2>交手记录</h2>
      <p>从每行求解器的视角看对手，依次为胜 / 平 / 负。</p>
      <section className="panel">
        <table>
          <thead>
            <tr>
              <th>求解器</th>
              {bots.map((b) => (
                <th key={b}>{b}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {bots.map((a) => (
              <tr key={a}>
                <td>{a}</td>
                {bots.map((b) => (
                  <td key={b}>{a === b ? '—' : versus(games, a, b)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </main>
  )
}
function Rules() {
  return (
    <main className="article">
      <h1>对战规则</h1>
      <p>每场两名选手共用同一座赛场，先碰到自己的终点旗即可获胜。</p>
      <LocalGuide project="arena" />
      <section className="panel ruleText">
        <h2>
          <Gamepad2 />
          同步决策
        </h2>
        <p>
          每秒 60 帧。双方每 6
          帧收到相同的世界快照，各自决定接下来的操作，看不到对方尚未执行的按键。初始化限时 3
          秒，每次决策限时 30 毫秒。双方都可以调用模拟器。
        </p>
        <h2>
          <Zap />
          共享机关
        </h2>
        <p>
          两名选手可以互相穿过。每帧先同时移动，再一起结算开关。同色开关同帧只翻转一次，失去支撑会掉落，和新出现的实体砖重叠会被夹死。红、蓝、黄各自独立。
        </p>
        <h2>
          <Flag />
          胜负与复活
        </h2>
        <p>
          阵亡 90 帧后回到自己的起点，开关状态保留。同一帧先判死亡再判终点。双方同时抵达，或 3,600
          帧内都没有抵达，判为平局。
        </p>
      </section>
      <h2>内置求解器</h2>
      {bots.map((b) => (
        <section key={b} className="panel ruleText">
          <h3>
            {b} · {label[b]}
          </h3>
          <p>{tactics[b]}</p>
        </section>
      ))}
    </main>
  )
}

export default function Arena({ matches }: { matches: Match[] }) {
  const games = useMemo(() => decode(matches), [matches])
  const [index, setIndex] = useState(0)
  const [initialFrame, setInitialFrame] = useState(0)
  const [loaded, setLoaded] = useState(false)
  const [tab, setTab] = useState(0)
  const [filter, setFilter] = useState(0)
  const [bot, setBot] = useState<Bot | null>(null)
  const selected = useRef<HTMLButtonElement>(null)
  function choose(i: number) {
    setTab(0)
    setIndex(i)
    setInitialFrame(0)
    updateLocation(i, 0)
  }
  useEffect(() => {
    const query = new URLSearchParams(location.search)
    const id = Number(query.get('match') ?? 1)
    if (Number.isInteger(id) && id > 0 && id <= games.length) {
      const frame = Number(query.get('frame'))
      if (Number.isInteger(frame) && frame >= 0 && frame <= games[id - 1].end.frame)
        setInitialFrame(frame)
      setIndex(id - 1)
    }
    setLoaded(true)
  }, [games])
  useEffect(() => {
    if (!tab && selected.current) {
      const el = selected.current,
        list = el.parentElement!
      if (
        el.offsetTop < list.scrollTop ||
        el.offsetTop + el.offsetHeight > list.scrollTop + list.clientHeight
      )
        list.scrollTop = el.offsetTop
    }
  }, [index, tab, filter, bot])
  const shown = games
    .map((r, i) => ({ r, i }))
    .filter(
      ({ r }) =>
        (!filter || r.arena.name === tracks[filter]) && (!bot || r.match.bots.includes(bot)),
    )
  function skip(delta: number) {
    const pos = shown.findIndex((g) => g.i === index)
    choose(shown[(pos + delta + shown.length) % shown.length].i)
  }
  function filterTrack(next: number) {
    setBot(null)
    setFilter(next)
    if (next && games[index].arena.name !== tracks[next])
      choose(games.findIndex((g) => g.arena.name === tracks[next]))
  }
  return (
    <>
      <header>
        <div className="shell top">
          <a className="brand" href={base + 'arena/'}>
            <span>
              <Swords />
            </span>
            SwitchRun <b>ARENA</b>
          </a>
          <nav>
            {pages.map((s, i) => {
              const Icon = [ListVideo, Trophy, BookOpen][i]
              return (
                <button key={s} onClick={() => setTab(i)} aria-pressed={tab === i}>
                  <Icon />
                  {s}
                </button>
              )
            })}
          </nav>
          <a className="back" href={base + 'benchmarks/switchrun/'}>
            <ArrowLeft />
            返回评测
          </a>
        </div>
      </header>
      <div className="shell">
        {tab === 0 ? (
          <main className="layout">
            <Viewer
              key={loaded ? index : -1}
              race={games[index]}
              index={index}
              initialFrame={initialFrame}
              onPausedFrame={loaded ? updateLocation : undefined}
              count={games.length}
              skip={skip}
            />
            <aside className="queue panel">
              <div className="titleLine">
                <h2>
                  <ListVideo />
                  对局列表 <span className="count">{shown.length}</span>
                </h2>
                <select
                  aria-label="筛选地图"
                  value={filter}
                  onChange={(e) => filterTrack(+e.target.value)}
                >
                  {tracks.map((t, i) => (
                    <option key={t} value={i}>
                      {i ? t : '全部地图'}
                    </option>
                  ))}
                </select>
              </div>
              {bot && (
                <button className="remove" onClick={() => setBot(null)}>
                  {bot} · 清除筛选 ×
                </button>
              )}
              <div className="games">
                {shown.map(({ r, i }) => {
                  const win = winner(r)
                  return (
                    <button
                      key={i}
                      ref={index === i ? selected : null}
                      aria-current={index === i}
                      className="game"
                      onClick={() => choose(i)}
                    >
                      <span className="serial">
                        {i === index ? <Play fill="currentColor" /> : number(i + 1)}
                      </span>
                      <span className="fixture">
                        <span className="pair">
                          {r.match.bots[0]} <em>vs</em> {r.match.bots[1]}
                        </span>
                        <span className="meta">
                          {r.arena.name}
                          <i /> {(r.end.frame / FPS).toFixed(2)} 秒
                        </span>
                      </span>
                      <span
                        className={'outcome team' + r.end.result}
                        title={win ? win + ' 获胜' : '平局'}
                      >
                        {win ? (
                          <>
                            <Trophy />P{(r.end.result as number) + 1}
                          </>
                        ) : (
                          '平局'
                        )}
                      </span>
                    </button>
                  )
                })}
              </div>
              <div className="legend">
                <Trophy /> 获胜方 <i /> 左侧 P1 <i /> 右侧 P2
              </div>
            </aside>
          </main>
        ) : tab === 1 ? (
          <Score
            games={games}
            choose={(b) => {
              setFilter(0)
              setBot(b)
              choose(games.findIndex((g) => g.match.bots.includes(b)))
            }}
          />
        ) : (
          <Rules />
        )}
      </div>
    </>
  )
}
