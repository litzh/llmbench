import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Crosshair,
  Flag,
  Maximize,
  Pause,
  Play,
  RotateCcw,
  Route,
  SkipBack,
  StepBack,
  StepForward,
  Timer,
} from 'lucide-react'
import {
  compile,
  verify,
  touches,
  FPS,
  type Level,
  type State,
} from '../../../../packages/engine/switchrun/game'
import { eventsOf, type Replay } from '../../../../packages/engine/switchrun/judge'
import { colors } from './paint'
import Board from './Board'

export type Challenge = { map: Level; author: Replay }
export type Match = Challenge & { solver: Replay }
export type Routes = Challenge & { solver?: Replay }

const seconds = (frames: number) => (frames / FPS).toFixed(3)
function lead(delta: number) {
  return delta === 0 ? '平局' : (delta > 0 ? 'B' : 'A') + ' 快 ' + Math.abs(delta) + ' 帧'
}
function splits(path: State[], map: Level) {
  const switches = eventsOf(path).filter((e) => e.kind === 'switch')
  const buttons = map.rows.flatMap((row, y) =>
    Array.from(row, (tile, x) => ({ tile, x, y })).filter((p) => '123'.includes(p.tile)),
  )
  return switches.map(({ frame, color }) => {
    const ids = buttons
      .filter(
        ({ tile, x, y }) =>
          Number(tile) === color! + 1 &&
          touches(path[frame], x, y) &&
          !touches(path[frame - 1], x, y),
      )
      .map(({ x, y }) => x + ',' + y)
      .join('|')
    return { frame, color: color!, label: ['红', '蓝', '黄'][color!] + '色开关', ids }
  })
}
type Point = { a: number; b?: number; label: string; color: number }
function checkpoints(a: State[], b: State[] | undefined, map: Level): Point[] {
  if (!b) {
    const points: Point[] = []
    for (const { kind, color, frame } of eventsOf(a)) {
      if (kind === 'switch') {
        points.push({ a: frame, color: color!, label: ['红', '蓝', '黄'][color!] + '色开关' })
      } else if (kind === 'bounce') {
        // The engine launches a stomp at -68 and a spring bounce at -92.
        const label = a[frame].vy === -68 ? '踩怪反弹' : '弹簧起跳'
        points.push({ a: frame, color: 3, label })
      }
    }
    return [...points, { a: a.length - 1, label: '终点', color: -1 }]
  }
  const left = splits(a, map),
    right = splits(b, map)
  const rows = [{ a: a.length - 1, b: b.length - 1, label: '终点', color: -1 }]
  // Compare intermediate times only when both routes hit the same switches in order.
  if (left.length === right.length && left.every((e, i) => e.ids === right[i].ids)) {
    rows.unshift(
      ...left.map(({ label, color, frame }, i) => ({ label, color, a: frame, b: right[i].frame })),
    )
  }
  return rows
}

export default function Race({
  match,
  authorName = '出题者',
  solverName = '解题者',
  review,
  children,
}: {
  match: Routes
  authorName?: string
  solverName?: string
  review?: React.ReactNode
  children?: React.ReactNode
}) {
  const { world, a, b, points } = useMemo(() => {
    const world = compile(match.map)
    const a = verify(world, match.author.moves),
      b = match.solver && verify(world, match.solver.moves)
    return { world, a, b, points: checkpoints(a, b, match.map) }
  }, [match])
  const duration = Math.max(a.length, b?.length ?? 0) - 1
  const gap = b ? a.length - b.length : undefined
  const [frame, setFrame] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [follow, setFollow] = useState(false)
  const [trail, setTrail] = useState(false)
  const stage = useRef<HTMLElement>(null)
  const finished = frame === duration
  function jump(n: number) {
    setPlaying(false)
    setFrame(Math.min(duration, Math.max(0, n)))
  }
  function toggle() {
    if (!playing) stage.current?.scrollIntoView({ block: 'nearest' })
    if (finished) setFrame(0)
    setPlaying(!playing)
  }
  useEffect(() => {
    if (!playing) return
    if (finished) {
      setPlaying(false)
      return
    }
    let id = 0
    let prev: number | undefined
    let debt = 0
    function tick(now: number) {
      // The first animation timestamp can precede the click. Measure only between callbacks.
      const elapsed = Math.max(0, Math.min(150, now - (prev ?? now)))
      prev = now
      debt += (elapsed * speed * FPS) / 1000
      const count = Math.floor(debt)
      debt -= count
      if (count > 0) setFrame((f) => Math.min(duration, f + count))
      id = requestAnimationFrame(tick)
    }
    const stop = () => setPlaying(false)
    window.addEventListener('blur', stop)
    id = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(id)
      window.removeEventListener('blur', stop)
    }
  }, [playing, finished, speed, duration])
  function seekPoint(n: number) {
    jump(n)
    stage.current?.scrollIntoView({ block: 'nearest' })
  }
  const s = a[Math.min(frame, a.length - 1)],
    other = b?.[Math.min(frame, b.length - 1)]
  const current = s.frame < frame ? { ...s, frame } : s
  return (
    <>
      <section className="sr-stage" ref={stage} aria-label={b ? '双路线回放' : '作者回放'}>
        <div className="sr-bar">
          <div className="sr-ident">
            <h2>{world.name}</h2>
            <span>
              {world.width} × {world.height} 格
            </span>
          </div>
          <div className="sr-times">
            <span>
              <i />A {authorName} <b>{a.length - 1} 帧</b>
              <em>{seconds(a.length - 1)} s</em>
            </span>
            {b && (
              <span>
                <i />B {solverName} <b>{b.length - 1} 帧</b>
                <em>{seconds(b.length - 1)} s</em>
              </span>
            )}
            {gap != null && <strong>{lead(gap)}</strong>}
          </div>
        </div>
        <div className="sr-scene">
          <Board
            world={world}
            state={current}
            theme={0}
            follow={follow}
            path={trail ? a : undefined}
            second={other && { state: other, path: trail ? b : undefined }}
          />
          <button type="button" aria-label={playing ? '暂停画面' : '播放画面'} onClick={toggle}>
            {(!frame || finished) && !playing && (
              <span>
                {finished ? <RotateCcw /> : <Play fill="currentColor" />}
                {finished ? '重新播放' : b ? '同屏回放' : '播放作者解法'}
              </span>
            )}
          </button>
        </div>
        <div className="sr-transport">
          <div className="sr-play">
            <button
              className="sr-go"
              onClick={toggle}
              aria-label={playing ? '暂停回放' : '播放回放'}
            >
              {playing ? (
                <Pause fill="currentColor" />
              ) : finished ? (
                <RotateCcw />
              ) : (
                <Play fill="currentColor" />
              )}
            </button>
            <button aria-label="回到起点" title="回到起点" onClick={() => jump(0)}>
              <SkipBack />
            </button>
            <button
              aria-label="上一帧"
              title="上一帧"
              disabled={!frame}
              onClick={() => jump(frame - 1)}
            >
              <StepBack />
            </button>
            <button
              aria-label="下一帧"
              title="下一帧"
              disabled={finished}
              onClick={() => jump(frame + 1)}
            >
              <StepForward />
            </button>
          </div>
          <div className="sr-track">
            <div className="sr-rail">
              <div style={{ width: (frame / duration) * 100 + '%' }} />
            </div>
            <input
              aria-label="对局进度"
              type="range"
              min={0}
              max={duration}
              value={frame}
              onChange={(e) => jump(+e.target.value)}
            />
            {points
              .filter(({ color }) => colors[color])
              .map(({ a: t, label, color }, i) => (
                <button
                  key={i}
                  style={{ left: (t / duration) * 100 + '%', color: colors[color] }}
                  title={label + ' · ' + t + ' 帧'}
                  aria-label={label + ' · ' + t + ' 帧'}
                  onClick={() => jump(t)}
                />
              ))}
          </div>
          <span className="sr-time">
            <b>{frame}</b> / {duration} 帧
          </span>
          <div className="sr-tools">
            <select aria-label="回放速度" value={speed} onChange={(e) => setSpeed(+e.target.value)}>
              {[0.25, 0.5, 1, 1.5, 2, 4].map((v) => (
                <option key={v} value={v}>
                  {v}×
                </option>
              ))}
            </select>
            <button
              aria-label="显示轨迹"
              aria-pressed={trail}
              title="轨迹"
              onClick={() => setTrail(!trail)}
            >
              <Route />
            </button>
            <button
              aria-label="跟随角色"
              aria-pressed={follow}
              title="跟随 A"
              onClick={() => setFollow(!follow)}
            >
              <Crosshair />
            </button>
            <button
              aria-label="全屏"
              title="全屏"
              onClick={() =>
                document.fullscreenElement
                  ? document.exitFullscreen()
                  : stage.current?.requestFullscreen?.()
              }
            >
              <Maximize />
            </button>
          </div>
        </div>
      </section>
      <div className="sr-caption">
        {other ? (
          <span>
            两条路线独立模拟，地图显示 A 的机关状态。
            {current.mask !== other.mask ? '当前 A、B 的机关状态不同。' : ''}
          </span>
        ) : (
          <span>作者解法 · 已逐帧验证</span>
        )}
        <span>
          <Timer size={15} />
          {gap == null ? '通关 ' + seconds(duration) : '相差 ' + seconds(Math.abs(gap))} 秒 · {FPS}{' '}
          帧 / 秒
        </span>
      </div>
      <div className="sr-details">
        <section className={'panel sr-splits' + (b ? '' : ' sr-solo')}>
          <h3>
            <Flag size={18} />
            {b ? '分段成绩' : '关键动作'}
          </h3>
          <p>
            {b
              ? '点击记录跳到两人中先到达的那一帧。'
              : '点击记录可跳到对应动作，逐帧查看起跳和落点。'}
          </p>
          <div className="sr-line sr-head">
            <span>{b ? '位置' : '动作'}</span>
            <span>{b ? 'A · 帧' : '帧数'}</span>
            {b ? (
              <>
                <span>B · 帧</span>
                <span>领先方</span>
              </>
            ) : (
              <span>用时</span>
            )}
          </div>
          {points.map(({ label, color, a: at, b: bt }, i) => (
            <button
              key={i}
              className="sr-line"
              aria-pressed={frame === Math.min(at, bt ?? at)}
              onClick={() => seekPoint(Math.min(at, bt ?? at))}
            >
              <span>
                {color < 0 ? (
                  <Flag size={13} />
                ) : (
                  <i style={{ background: colors[color] ?? 'var(--accent)' }} />
                )}
                {label}
              </span>
              <span>{at}</span>
              {bt == null ? (
                <b>{seconds(at)} 秒</b>
              ) : (
                <>
                  <span>{bt}</span>
                  <b>{lead(at - bt)}</b>
                </>
              )}
            </button>
          ))}
          {review}
        </section>
        {children}
      </div>
    </>
  )
}
