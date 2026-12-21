import { useEffect, useMemo, useState } from 'react'
import { Pause, Play, StepBack, StepForward } from 'lucide-react'
import {
  compile,
  FPS,
  initial,
  type Level,
  type State,
} from '../../../../packages/engine/switchrun/game'
import { eventsOf, judge, mapId, type Report } from '../../../../packages/engine/switchrun/judge'
import Board from './Board'
import { Position, playbackRates } from './PlaybackInfo'

export function verifyTrace(map: Level, data: unknown) {
  if (!data || typeof data !== 'object' || Array.isArray(data))
    throw Error('请选择试跑轨迹 JSON 文件')
  const world = compile(map)
  const t = data as { mapId: string; moves: unknown[]; status: string; history: State[] }
  if (t.mapId !== mapId(world) || !Array.isArray(t.history) || !Array.isArray(t.moves))
    throw Error('轨迹与地图不匹配')
  const report = judge(world, t.moves)
  const status = report.valid ? 'ok' : t.moves.length ? 'invalid' : 'unsolved'
  if (
    status !== t.status ||
    report.history.length !== t.history.length ||
    report.history.some((state, i) =>
      Object.keys(state).some((k) => state[k as keyof State] !== t.history[i]?.[k as keyof State]),
    )
  )
    throw Error('轨迹与重新模拟的结果不符，请导入原始试跑文件。')
  return report
}

function atFrame(report: Report, frame: number) {
  // Keep the winner at the exit, but advance the scene clock until both finish.
  return (
    report.history[frame] ?? { ...report.history[report.frames], frame, input: 0, vx: 0, vy: 0 }
  )
}

function ControlsState({ state, name }: { state: State; name: string }) {
  return (
    <div className="sr-trace-state">
      <Position name={state.status === 'won' ? name + ' · 已通关' : name} s={state} />
      <div className="sr-trace-keys" aria-label={name === '角色' ? '当前按键' : name + '当前按键'}>
        {['←', '→', '跳跃', '加速'].map((label, i) => (
          <kbd key={label} className={state.input & (1 << i) ? 'active' : ''}>
            {label}
          </kbd>
        ))}
      </div>
    </div>
  )
}

export default function Trace({
  map,
  report,
  second,
  autoPlay = false,
}: {
  map: Level
  report?: Report
  second?: Report
  autoPlay?: boolean
}) {
  const world = useMemo(() => compile(map), [map])
  const [frame, setFrame] = useState(0)
  const [playing, setPlaying] = useState(autoPlay)
  const [rate, setRate] = useState(1)
  const [follow, setFollow] = useState(false)
  const [paths, setPaths] = useState(true)
  const max = Math.max(report?.frames ?? 0, second?.frames ?? 0)
  const state = report ? atFrame(report, frame) : initial(world)
  const other = second && atFrame(second, frame)
  const switches = useMemo(
    () => (report ? eventsOf(report.history).filter((e) => e.kind === 'switch') : []),
    [report],
  )
  function toggle() {
    if (frame === max) setFrame(0)
    setPlaying(!playing)
  }
  function seek(f: number) {
    setPlaying(false)
    setFrame(Math.max(0, Math.min(max, f)))
  }
  useEffect(() => {
    if (!playing) return
    let previous = performance.now()
    let cursor = frame
    let request = 0
    function tick(now: number) {
      // A frame can have a timestamp just before the click that started playback.
      cursor += (Math.max(0, Math.min(150, now - previous)) * rate * FPS) / 1000
      previous = now
      const next = Math.min(max, Math.floor(cursor))
      setFrame(next)
      if (next < max) request = requestAnimationFrame(tick)
      else setPlaying(false)
    }
    request = requestAnimationFrame(tick)
    const pause = () => setPlaying(false)
    document.addEventListener('visibilitychange', pause)
    return () => {
      document.removeEventListener('visibilitychange', pause)
      cancelAnimationFrame(request)
    }
  }, [playing, rate, max])
  return (
    <>
      <div
        className="sr-board"
        tabIndex={max ? 0 : undefined}
        role={max ? 'group' : undefined}
        aria-label={max ? '轨迹回放' : undefined}
        onKeyDown={(e) => {
          if (!max || e.altKey || e.ctrlKey || e.metaKey) return
          if (e.code === 'Space') {
            e.preventDefault()
            if (!e.repeat) toggle()
          } else if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
            e.preventDefault()
            seek(frame + (e.code === 'ArrowLeft' ? -1 : 1))
          }
        }}
      >
        <Board
          world={world}
          state={state}
          theme={0}
          follow={follow}
          path={paths ? report?.history : undefined}
          second={other && { state: other, path: paths ? second?.history : undefined }}
        />
      </div>
      {report && (
        <div className="sr-trace">
          <div className="sr-line">
            {second ? (
              <strong>
                {report.frames === second.frames
                  ? '同时通关'
                  : (report.frames < second.frames ? '白色' : '金色') +
                    '快 ' +
                    Math.abs(report.frames - second.frames) +
                    ' 帧'}
                　·　机关以白色角色为准
              </strong>
            ) : (
              <strong>
                {report.valid ? '通关' : max ? report.error : '未找到解法'} · {max} 帧
              </strong>
            )}
            {!second && (
              <span>
                跳跃 {report.jumps} 次　·　开关 {report.switchActivations} 次
              </span>
            )}
            {max > 0 && (
              <span>
                第 {frame} / {max} 帧　·　{(frame / FPS).toFixed(2)} 秒
              </span>
            )}
          </div>
          {max > 0 && (
            <>
              <input
                aria-label="回放进度"
                type="range"
                min={0}
                max={max}
                value={frame}
                onChange={(e) => seek(Number(e.target.value))}
              />
              <div className="sr-line">
                <div className="sr-links">
                  <button
                    aria-label="上一帧"
                    disabled={frame === 0}
                    onClick={() => seek(frame - 1)}
                  >
                    <StepBack />
                  </button>
                  <button onClick={toggle}>
                    {playing ? (
                      <>
                        <Pause />
                        暂停
                      </>
                    ) : (
                      <>
                        <Play />
                        {frame === max ? '重播' : '播放'}
                      </>
                    )}
                  </button>
                  <button
                    aria-label="下一帧"
                    disabled={frame === max}
                    onClick={() => seek(frame + 1)}
                  >
                    <StepForward />
                  </button>
                  <select
                    aria-label="播放速度"
                    value={rate}
                    onChange={(e) => setRate(Number(e.target.value))}
                  >
                    {playbackRates.map((r) => (
                      <option key={r} value={r}>
                        {r}×
                      </option>
                    ))}
                  </select>
                  <label>
                    <input
                      type="checkbox"
                      checked={follow}
                      onChange={(e) => setFollow(e.target.checked)}
                    />
                    跟随
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={paths}
                      onChange={(e) => setPaths(e.target.checked)}
                    />
                    路线
                  </label>
                </div>
                <span>选中画布后，用空格播放或暂停，← → 逐帧查看</span>
              </div>
              <ControlsState state={state} name={other ? '白色' : '角色'} />
              {other && <ControlsState state={other} name="金色" />}
              {!!switches.length && (
                <div className="sr-trace-events" role="group" aria-label="机关切换">
                  {switches.map(({ color, frame: f }) => (
                    <button
                      key={f + '-' + color}
                      aria-pressed={frame === f}
                      onClick={() => seek(f)}
                    >
                      {f} · {['红', '蓝', '黄'][color!]}切换
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </>
  )
}
