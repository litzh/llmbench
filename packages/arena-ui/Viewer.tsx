import { useEffect, useRef, useState } from 'react'
import {
  Activity,
  ChevronLeft,
  ChevronRight,
  ChevronsRight,
  Flag,
  Maximize,
  Minimize,
  Pause,
  Play,
  RotateCcw,
  Route,
  SkipBack,
  SkipForward,
  Skull,
  Trophy,
  Zap,
  Undo2,
  Timer,
} from 'lucide-react'
import { FPS, JUMP, LEFT, RIGHT, RUN } from '@llmbench/engine/switchrun/game'
import type { Side } from '@llmbench/engine/switchrun/duel/maps'
import type { Match, Snapshot } from '@llmbench/engine/switchrun/duel/battle'
import Stage from './Stage.tsx'
import { clock, describe, label, number, winner, type Race } from './model.ts'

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
  initialFrame = 0,
  onPausedFrame,
}: {
  race: Race
  index: number
  skip: (step: number) => void
  count: number
  initialFrame?: number
  onPausedFrame?: (index: number, frame: number) => void
}) {
  const { match, arena, events, end, history } = race
  const [frame, setFrame] = useState(initialFrame)
  const [play, setPlay] = useState(false)
  const [speed, setSpeed] = useState(0.5)
  const [trail, setTrail] = useState(true)
  const [full, setFull] = useState(false)
  const surface = useRef<HTMLDivElement>(null)
  const endFrame = end.frame
  const state = history[frame]
  const done = frame === endFrame
  useEffect(() => {
    if (!play) onPausedFrame?.(index, frame)
  }, [index, play, frame, onPausedFrame])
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
