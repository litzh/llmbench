import { useEffect, useMemo, useState } from 'react'
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Undo2,
} from 'lucide-react'
import type { Question } from '@llmbench/engine/types'
import {
  ALL_SWITCHES,
  RELEASES,
  initial,
  solid,
  step,
  type Direction,
  type Maze,
  type State,
} from '@llmbench/engine/switchmaze/game'
import { grade } from '@llmbench/engine/switchmaze/grade'
import { CopyText } from '../WorkPrompt'
import './maze.css'

const colors: Record<string, string> = { R: '#ff7f87', B: '#71bbff', Y: '#ffd365' }
const names: Record<string, string> = { R: '红', B: '蓝', Y: '黄' }
const controls = [
  ['U', ArrowUp, '向上'],
  ['L', ArrowLeft, '向左'],
  ['D', ArrowDown, '向下'],
  ['R', ArrowRight, '向右'],
] as const
const keys: Record<string, Direction> = {
  ArrowUp: 'U',
  ArrowDown: 'D',
  ArrowLeft: 'L',
  ArrowRight: 'R',
  w: 'U',
  s: 'D',
  a: 'L',
  d: 'R',
}

function Board({
  maze,
  state,
  trail,
  dead,
}: {
  maze: Maze
  state: State
  trail: State[]
  dead: boolean
}) {
  const width = maze.rows[0].length
  const under = maze.rows[state.y][state.x]
  const standing = solid(under, state.mask)
  const pending = RELEASES[under]?.[state.phases.has(state.y * width + state.x) ? 1 : 0]
  const caption = standing
    ? '站在刚升起的' + names[under.toUpperCase()] + '墙上，下一步可离开'
    : pending
      ? '成功离开后翻转' + names[pending] + '墙'
      : ''
  return (
    <div>
      <div className="sm-board">
        <svg
          viewBox={`0 -6 ${width * 32} ${28 * maze.rows.length + 6}`}
          role="img"
          aria-label={`迷宫，玩家在第 ${state.y + 1} 行第 ${state.x + 1} 列`}
        >
          {maze.rows.map((row, y) =>
            [...row].map((tile, x) => {
              const pos = y * width + x
              const color = colors[tile.toUpperCase()]
              const cycle = ALL_SWITCHES[tile]
              const current = state.phases.has(pos) ? 1 : 0
              const next = cycle?.[1 - current]
              const wall = solid(tile, state.mask)
              return (
                <g key={pos} transform={`translate(${x * 32} ${y * 28})`}>
                  {tile === '#' ? (
                    <>
                      <rect x="1" y="-4" width="30" height="31" rx="4" fill="#344556" />
                      <rect x="1" y="-5" width="30" height="26" rx="4" fill="#51667a" />
                      <path d="M5 -4H27" stroke="#748ba0" />
                    </>
                  ) : cycle ? (
                    <>
                      <title>
                        {(RELEASES[tile] ? '松发' : '踏入') +
                          ' · ' +
                          names[cycle[current]] +
                          (next ? ' → ' + names[next] : '')}
                      </title>
                      <rect
                        x="4"
                        y="2"
                        width="24"
                        height="24"
                        rx={RELEASES[tile] ? 4 : 12}
                        fill={colors[cycle[current]]}
                      />
                      <text x="16" y="19" fill="#132133">
                        {tile}
                      </text>
                      {next && (
                        <circle
                          cx="26"
                          cy="22"
                          r="5"
                          fill={colors[next]}
                          stroke="#132133"
                          strokeWidth="2"
                        />
                      )}
                    </>
                  ) : color ? (
                    <>
                      <title>
                        {names[tile.toUpperCase()]}墙 · {wall ? '实体' : '可穿过'}
                      </title>
                      {wall && (
                        <rect
                          x="2"
                          y="3"
                          width="28"
                          height="24"
                          rx="4"
                          fill={color}
                          opacity=".55"
                        />
                      )}
                      <rect
                        x="2"
                        y={wall ? -1 : 2}
                        width="28"
                        height="23"
                        rx="4"
                        fill={color}
                        fillOpacity={wall ? 1 : 0.12}
                        stroke={color}
                        strokeWidth="2"
                        strokeDasharray={wall ? undefined : '4 3'}
                      />
                      <text x="16" y={wall ? 16 : 19} fill={wall ? '#132133' : color}>
                        {wall ? tile.toUpperCase() : tile.toLowerCase()}
                      </text>
                    </>
                  ) : tile === '.' ? (
                    <circle cx="16" cy="14" r="1.6" fill="#34485a" />
                  ) : (
                    <text x="16" y="20" fill={tile === 'G' ? '#58ffd6' : '#a7b7cc'}>
                      {tile}
                    </text>
                  )}
                </g>
              )
            }),
          )}
          <polyline
            points={trail.map((s) => `${s.x * 32 + 16},${s.y * 28 + 14}`).join(' ')}
            fill="none"
            stroke="#a4eadb"
            strokeWidth="3"
            strokeLinecap="round"
            strokeDasharray="1 6"
            opacity=".68"
          />
          <g transform={`translate(${state.x * 32 + 16} ${state.y * 28 + (standing ? 5 : 12)})`}>
            <ellipse cy="11" rx="10" ry="3" fill="#0b1021" opacity=".6" />
            <rect
              x="-11"
              y="-9"
              width="22"
              height="18"
              rx="7"
              fill="white"
              stroke="#122334"
              strokeWidth="2"
            />
            <rect x="-8" y="-5" width="16" height="10" rx="4" fill="#132133" />
            <path
              d="M-3 -1V1M3 -1V1"
              stroke={dead ? colors.R : '#58ffd6'}
              strokeWidth="3"
              strokeLinecap="round"
            />
          </g>
        </svg>
      </div>
      <small>
        S 起点，G
        终点。虚线墙可穿过，圆形开关踏入触发，方形开关离开触发。底色表示本次触发色，小圆点表示下一色。
      </small>
      {caption && <small className="sm-foot">{caption}</small>}
    </div>
  )
}

type Props = {
  question: Pick<Question, 'maze' | 'id' | 'prompt'>
  answer?: string
  model?: string
  embedded?: boolean
  inactive?: boolean
}

export function MazeViewer(props: Props) {
  const { question, model, answer } = props
  if (!question.maze) return <div className="empty">缺少迷宫地图</div>
  return (
    <Viewer key={JSON.stringify([question.id, model, answer])} maze={question.maze} {...props} />
  )
}

function Viewer({ maze, question, answer, model, embedded, inactive }: Props & { maze: Maze }) {
  const [mode, setMode] = useState(answer === undefined ? '手动试玩' : '答卷回放')
  const [moves, setMoves] = useState('')
  const [blocked, setBlocked] = useState(false)
  const [draft, setDraft] = useState('')
  const [submitted, submit] = useState<string>()
  const [cursor, seek] = useState<number>()
  const playing = mode === '手动试玩'
  const raw = playing ? moves : mode === '答卷回放' ? answer : submitted
  const review = useMemo(() => (raw === undefined ? undefined : grade(maze, raw)), [maze, raw])
  const states = review?.states ?? [initial(maze)]
  const end = states.length - 1
  const lost = review?.deadStep
  const current = playing ? end : (cursor ?? lost ?? end)
  const state = states[current]
  const dead = lost !== undefined && current >= lost
  const hidden =
    lost !== undefined && controls.some(([dir]) => step(maze, states[lost], dir) !== states[lost])
  const won = state.status === 'won'

  function move(dir: Direction) {
    if (won) return
    const failed = step(maze, state, dir) === state
    setBlocked(failed)
    if (!failed) setMoves(moves + dir)
  }
  function rewind(next: string) {
    setBlocked(false)
    setMoves(next)
  }
  useEffect(() => {
    if (!playing || inactive) return
    function key(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.isComposing ||
        document.querySelector('dialog[open]') ||
        (e.target instanceof Element && e.target.closest('input,textarea,select,[contenteditable]'))
      )
        return
      const dir = keys[e.key] ?? keys[e.key.toLowerCase()]
      if (!dir) return
      e.preventDefault()
      move(dir)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })

  return (
    <section className="sm-view panel">
      <div className="sm-row">
        <div className="sm-modes">
          {['手动试玩', '验证路线', ...(answer === undefined ? [] : ['答卷回放'])].map((tab) => (
            <button
              key={tab}
              className="compact"
              aria-pressed={mode === tab}
              onClick={() => {
                setMode(tab)
                seek(undefined)
              }}
            >
              {tab}
            </button>
          ))}
        </div>
        {!embedded && <CopyText text={question.prompt} label="复制题目" />}
      </div>
      <div className="sm-layout">
        <Board maze={maze} state={state} trail={states.slice(0, current + 1)} dead={dead} />
        <div className="sm-tools">
          {playing ? (
            <>
              <div className="sm-row">
                <h3>已走 {end} 步</h3>
                <button
                  className="compact"
                  disabled={!end}
                  onClick={() => rewind(moves.slice(0, -1))}
                >
                  <Undo2 size={16} />
                  撤销
                </button>
                <button className="compact" disabled={!end && !blocked} onClick={() => rewind('')}>
                  <RotateCcw size={16} />
                  重置
                </button>
              </div>
              <div className="sm-pad">
                {controls.map(([dir, Icon, label]) => (
                  <button key={dir} aria-label={label} disabled={won} onClick={() => move(dir)}>
                    <Icon size={20} />
                  </button>
                ))}
              </div>
              <small>用方向键或 WASD 移动。撞墙不计步。</small>
              <div className="sm-row">
                <b>移动记录</b>
                {moves && <CopyText key={moves} text={moves} label="复制路线" />}
              </div>
              <code>{moves || '尚未移动'}</code>
              {blocked && <small role="status">这个方向被挡住了。</small>}
            </>
          ) : mode === '答卷回放' ? (
            <>
              <h3>{model || '模型'} · 提交原文</h3>
              <code>{answer || '（空答）'}</code>
            </>
          ) : (
            <>
              <textarea
                rows={3}
                aria-label="移动序列"
                placeholder="粘贴 U、D、L、R 移动序列"
                spellCheck={false}
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value)
                  submit(undefined)
                  seek(undefined)
                }}
              />
              <button
                className="primary"
                disabled={!draft.trim()}
                onClick={() => {
                  submit(draft)
                  seek(undefined)
                }}
              >
                验证并回放
              </button>
            </>
          )}
          {review && (!playing || won) && (
            <div className={'sm-result ' + (review.ok ? 'teal' : 'red')} role="status">
              <b>
                {review.score === null ? '已通关' : review.score + ' 分'}
                {review.optimal && ' · 最短 ' + review.optimal + ' 步'}
              </b>
              <div>{review.message}</div>
            </div>
          )}
          {!playing && review && (
            <>
              <b>
                第 {current} / {end} 步{dead ? ' · 无解' : won ? ' · 已到终点' : ''}
              </b>
              <div className="sm-scrub">
                <button
                  className="square"
                  aria-label="上一步"
                  disabled={!current}
                  onClick={() => seek(current - 1)}
                >
                  <ChevronLeft />
                </button>
                <input
                  type="range"
                  aria-label="回放步数"
                  min={0}
                  max={end}
                  value={current}
                  disabled={!end}
                  onChange={(e) => seek(Number(e.target.value))}
                />
                <button
                  className="square"
                  aria-label="下一步"
                  disabled={current === end}
                  onClick={() => seek(current + 1)}
                >
                  <ChevronRight />
                </button>
              </div>
            </>
          )}
          {lost !== undefined && (
            <div className="sm-result red" role="status">
              <b>第 {lost} 步进入不可逆死局</b>
              <div>
                {hidden ? '仍能移动，但无法再到达终点。' : '已无合法移动。'}
                {playing ? '请撤销或重置。' : end > lost && '此后又走了 ' + (end - lost) + ' 步。'}
              </div>
              {!playing && (
                <button className="compact" onClick={() => seek(lost)}>
                  定位首次死局
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      {!embedded && (
        <details>
          <summary>完整题面与规则</summary>
          <pre>{question.prompt}</pre>
        </details>
      )}
    </section>
  )
}
