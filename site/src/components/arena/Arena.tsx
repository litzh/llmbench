import LocalGuide from '../LocalGuide'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  ArrowLeft,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  ChevronsRight,
  Flag,
  ListVideo,
  Maximize,
  Minimize,
  Pause,
  Play,
  RotateCcw,
  Route,
  SkipBack,
  SkipForward,
  Skull,
  Swords,
  Trophy,
  Zap,
  Undo2,
  Gamepad2,
  Timer,
} from 'lucide-react'
import { base } from '../../lib/data'
import { FPS, JUMP, LEFT, RIGHT, RUN } from '../../../../packages/engine/switchrun/game'
import { arenas, type Side } from '../../../../packages/engine/switchrun/duel/maps'
import {
  bots,
  type Match,
  type Bot,
  type Snapshot,
} from '../../../../packages/engine/switchrun/duel/battle'
import Stage, { type Race } from './Stage'
import { clock, decode, describe, label, number, standings, tactics, versus, winner } from './model'

const pages = ['对战回放', '积分榜', '对战规则']
const tracks = ['全部', ...arenas.map((a) => a.name)]
const rates = [0.25, 0.5, 1, 2]
const icons = { switch: Zap, death: Skull, return: Undo2, finish: Flag, draw: Timer }
function Avatar({ side }: { side: Side }) {
  return (
    <svg
      className="avatar"
      viewBox="0 0 18 18"
      fill="currentColor"
      aria-hidden="true"
      shapeRendering="crispEdges"
    >
      <path d="M3 1h2v1h1v2h6V2h1V1h2v5h1v2h1v6h-2v2h-3v1H6v-1H3v-2H1V8h1V6h1z" />
      <path fill="#181b28" d="M5 7h11v1h1v5H5v-1H4V8h1z" />
      <path d="M7 9h2v2H7zm6 0h2v2h-2z" fill={side ? '#ffdc80' : '#55f5d5'} />
      <path d="M1 13h3v2h10v2H4v-1H2z" opacity=".25" fill="#22263a" />
    </svg>
  )
}
function Player({ bot, side, state }: { bot: Match['bots'][number]; side: Side; state: Snapshot }) {
  const remaining = state.revive[side] - state.frame
  const p = state.players[side]
  return (
    <div className={'player team' + side}>
      <div className="avatarBox">
        <Avatar side={side} />
      </div>
      <div>
        <div className="who">
          <b>{bot}</b>
          <span>P{side + 1}</span>
        </div>
        <small>
          {state.result === side
            ? '率先抵达'
            : remaining > 0
              ? '复活还需 ' + (remaining / FPS).toFixed(1) + ' 秒'
              : label[bot] + '策略'}
          <i /> {state.deaths[side]} 次阵亡
        </small>
      </div>
      <div className="keys" title="方向、跳跃、奔跑">
        {(
          [
            [LEFT, '←'],
            [RIGHT, '→'],
            [JUMP, '↑'],
            [RUN, '冲'],
          ] as const
        ).map(([mask, k]) => (
          <kbd key={k} className={p.input & mask ? 'down' : ''}>
            {k}
          </kbd>
        ))}
      </div>
    </div>
  )
}

export function Viewer({
  race,
  index,
  skip,
  count,
  initialFrame,
}: {
  race: Race
  index: number
  skip: (step: number) => void
  count: number
  initialFrame: number | null
}) {
  const { match, arena, events, end, history } = race
  const [frame, setFrame] = useState(initialFrame ?? 0)
  const [play, setPlay] = useState(false)
  const [speed, setSpeed] = useState(0.5)
  const [trail, setTrail] = useState(true)
  const [full, setFull] = useState(false)
  const surface = useRef<HTMLDivElement>(null)
  const endFrame = end.frame
  const state = history[frame]
  const done = frame === endFrame
  useEffect(() => {
    if (!play && initialFrame !== null) {
      window.history.replaceState(
        null,
        '',
        '?match=' + (index + 1) + (frame ? '&frame=' + frame : ''),
      )
    }
  }, [index, play, frame, initialFrame])
  const active = events.findLastIndex((e) => e.frame <= frame)
  function seek(f: number) {
    setPlay(false)
    setFrame(Math.min(endFrame, Math.max(0, f)))
  }
  function toggle() {
    if (done) setFrame(0)
    setPlay(!play)
  }
  useEffect(() => {
    if (!play) return
    let last = performance.now(),
      carry = 0,
      handle = 0
    function tick(now: number) {
      carry += (Math.min(120, Math.max(0, now - last)) * speed * FPS) / 1000
      last = now
      const n = Math.floor(carry)
      if (n) {
        carry -= n
        setFrame((f) => Math.min(f + n, endFrame))
      }
      handle = requestAnimationFrame(tick)
    }
    handle = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(handle)
  }, [play, speed, endFrame])
  useEffect(() => {
    if (done) setPlay(false)
  }, [done])
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (
        e.altKey ||
        e.metaKey ||
        e.ctrlKey ||
        e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLInputElement
      )
        return
      if (e.code === 'Space' && e.target instanceof HTMLButtonElement) return
      if (e.code === 'Space') toggle()
      else if (e.key === 'ArrowLeft') seek(frame - 1)
      else if (e.key === 'ArrowRight') seek(frame + 1)
      else if (e.key === 'Escape' && full) setFull(false)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  })
  useEffect(() => {
    const update = () => setFull(document.fullscreenElement === surface.current)
    document.addEventListener('fullscreenchange', update)
    return () => document.removeEventListener('fullscreenchange', update)
  }, [])
  function expand() {
    if (document.fullscreenElement) void document.exitFullscreen()
    else if (full) setFull(false)
    else if (surface.current?.requestFullscreen)
      void surface.current.requestFullscreen().catch(() => setFull(true))
    else setFull((f) => !f)
  }
  const playTitle = done ? '重播' : play ? '暂停' : '播放'
  return (
    <div className="watch">
      <div className="titleLine">
        <div className="course">
          <span className="index">MATCH {number(index + 1)}</span>
          <h1>{arena.name}</h1>
        </div>
        <div className="stepper">
          <button title="上一场" aria-label="上一场" onClick={() => skip(-1)}>
            <ChevronLeft />
          </button>
          <span>
            {number(index + 1)} <em>/ {count}</em>
          </span>
          <button title="下一场" aria-label="下一场" onClick={() => skip(1)}>
            <ChevronRight />
          </button>
        </div>
      </div>
      <div className={'screen panel' + (full ? ' full' : '')} ref={surface}>
        <div className="versus">
          <Player side={0} state={state} bot={match.bots[0]} />
          <b className="vs">VS</b>
          <Player side={1} state={state} bot={match.bots[1]} />
        </div>
        <div className="stage">
          <Stage race={race} frame={frame} trail={trail} />
          {done && (
            <div className="banner">
              <Trophy />
              {winner(race) ? winner(race) + ' 获胜' : '平局'}
              <button onClick={toggle}>
                <RotateCcw />
                重播
              </button>
            </div>
          )}
        </div>
        <div className="transport">
          <div className="rail">
            <div className="line">
              <div style={{ width: (frame / endFrame) * 100 + '%' }} />
              {events.map((e, i) => (
                <b key={i} className={e.kind} style={{ left: (e.frame / endFrame) * 100 + '%' }} />
              ))}
            </div>
            <input
              type="range"
              min={0}
              max={endFrame}
              value={frame}
              aria-label="回放进度"
              onChange={(e) => seek(+e.target.value)}
            />
          </div>
          <div className="controls">
            <button className="play" title={playTitle} aria-label={playTitle} onClick={toggle}>
              {done ? (
                <RotateCcw />
              ) : play ? (
                <Pause fill="currentColor" />
              ) : (
                <Play fill="currentColor" />
              )}
            </button>
            <button
              aria-label="上一帧"
              title="上一帧（←）"
              disabled={!frame}
              onClick={() => seek(frame - 1)}
            >
              <SkipBack />
            </button>
            <button
              aria-label="下一帧"
              title="下一帧（→）"
              disabled={done}
              onClick={() => seek(frame + 1)}
            >
              <SkipForward />
            </button>
            <span className="clock">
              {clock(frame)} <em>/ {clock(endFrame)}</em>
            </span>
            <span className="frameValue">第 {frame} 帧</span>
            <div className="grow" />
            <label className="speed">
              <ChevronsRight />
              <select
                aria-label="回放速度"
                value={speed}
                onChange={(e) => setSpeed(+e.target.value)}
              >
                {rates.map((x) => (
                  <option key={x} value={x}>
                    {x}×
                  </option>
                ))}
              </select>
            </label>
            <button
              title="移动轨迹"
              aria-label="移动轨迹"
              aria-pressed={trail}
              onClick={() => setTrail((v) => !v)}
            >
              <Route />
            </button>
            <button
              title={full ? '退出全屏' : '全屏'}
              aria-label={full ? '退出全屏' : '全屏'}
              onClick={expand}
            >
              {full ? <Minimize /> : <Maximize />}
            </button>
          </div>
        </div>
      </div>
      <section className="moments panel">
        <div className="titleLine">
          <h2>
            <Activity />
            关键事件
          </h2>
          <div className="channels" aria-label="当前通道">
            {['红', '蓝', '黄'].map((name, i) => (
              <span key={i} className={'ch ch' + i + (state.mask & (1 << i) ? ' flipped' : '')}>
                <i />
                {name} {state.mask & (1 << i) ? '翻转' : '初始'}
              </span>
            ))}
          </div>
        </div>
        <p>{arena.hint}</p>
        <div className="eventList">
          {events.map((e, i) => {
            const Icon = icons[e.kind]
            return (
              <button
                key={i}
                className={'event ' + e.kind + (i === active ? ' current' : '')}
                onClick={() => seek(e.frame)}
                title={'定位到第 ' + e.frame + ' 帧'}
              >
                <span className="stamp">{clock(e.frame)}</span>
                <Icon />
                <span>{describe(race, e)}</span>
                <em>F{e.frame}</em>
              </button>
            )
          })}
        </div>
      </section>
    </div>
  )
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
    window.history.replaceState(null, '', '?match=' + (i + 1))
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
              initialFrame={loaded ? initialFrame : null}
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
