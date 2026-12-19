import { useEffect, useMemo, useState } from 'react'
import { Pause, Play, StepBack, StepForward } from 'lucide-react'
import {
  compile,
  FPS,
  initial,
  type Level,
  type State,
} from '../../../../packages/engine/switchrun/game'
import { judge, mapId, type Report } from '../../../../packages/engine/switchrun/judge'
import Board from './Board'

export function verifyTrace(map: Level, data: unknown) {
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

export default function Trace({ map, report }: { map: Level; report?: Report }) {
  const world = useMemo(() => compile(map), [map])
  const [frame, setFrame] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [rate, setRate] = useState(1)
  const [follow, setFollow] = useState(false)
  const max = report?.frames ?? 0
  const state = report?.history[frame] ?? initial(world)
  function seek(f: number) {
    setPlaying(false)
    setFrame(Math.max(0, Math.min(max, f)))
  }
  useEffect(() => {
    if (!playing) return
    const start = performance.now()
    const offset = frame
    let request = 0
    function tick(now: number) {
      // A frame can have a timestamp just before the click that started playback.
      const next = Math.min(
        max,
        offset + Math.floor((Math.max(0, now - start) * rate * FPS) / 1000),
      )
      setFrame(next)
      if (next < max) request = requestAnimationFrame(tick)
      else setPlaying(false)
    }
    request = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(request)
  }, [playing, rate, max])
  return (
    <>
      <div className="sr-board">
        <Board world={world} state={state} theme={0} follow={follow} path={report?.history} />
      </div>
      {report && (
        <div className="sr-trace">
          <div className="sr-line">
            <strong>
              {report.valid ? '通关' : max ? report.error : '未找到解法'} · {max} 帧
            </strong>
            <span>
              跳跃 {report.jumps} 次　·　开关 {report.switchActivations} 次
            </span>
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
                  <button
                    onClick={() => {
                      if (frame === max) setFrame(0)
                      setPlaying(!playing)
                    }}
                  >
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
                    {[0.25, 0.5, 1, 2, 4].map((r) => (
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
                </div>
                <span>
                  第 {frame} 帧　·　位置 ({state.x}, {state.y})　·　按键 {state.input}　·　机关{' '}
                  {state.mask}
                </span>
              </div>
            </>
          )}
        </div>
      )}
    </>
  )
}
