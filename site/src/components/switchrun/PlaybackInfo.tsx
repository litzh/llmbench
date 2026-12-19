import {
  UNIT,
  compress,
  type World,
  type Move,
  type State,
} from '../../../../packages/engine/switchrun/game'
import { bind, judge, type FrameEvent } from '../../../../packages/engine/switchrun/judge'

export const playbackRates = [0.25, 0.5, 1, 1.5, 2, 4]
const storageKey = (id: string) => 'switchrun.best.' + id
export function loadBest(world: World, id: string) {
  try {
    const stored = localStorage.getItem(storageKey(id))
    if (stored) {
      const report = judge(world, JSON.parse(stored))
      if (report.valid) return compress(report.history.slice(1).map((s) => s.input))
    }
  } catch {
    /* Local storage may be unavailable or contain an old save. */
  }
}
export function saveBest(world: World, id: string, moves: Move[]) {
  const best = loadBest(world, id)
  const length = (input: Move[]) => input.reduce((n, [f]) => n + f, 0)
  if (best && length(best) <= length(moves)) return best
  try {
    localStorage.setItem(storageKey(id), JSON.stringify(bind(world, moves)))
  } catch {
    /* This session can still replay the run. */
  }
  return moves
}
const labels = {
  jump: '起跳',
  land: '落地',
  bounce: '反弹',
  switch: '切换',
  won: '通关',
  failed: '失败',
}
const unit = (n: number) => (n / UNIT).toFixed(2)
export function Position({ s, name }: { s: State; name: string }) {
  return (
    <div className="position">
      <strong>{name}</strong>
      <span>
        位置 ({unit(s.x)}, {unit(s.y)}) 格
      </span>
      <span>
        速度 ({s.vx}, {s.vy}) 单位/帧
      </span>
      <span>{s.grounded ? '着地' : s.bouncing ? '反弹' : '空中'}</span>
      <span>红蓝黄 {[1, 2, 4].map((bit) => (s.mask & bit ? '+' : '−')).join(' ')}</span>
    </div>
  )
}
export function PlaybackInfo({
  state,
  second,
  events,
  manual,
  seek,
  total,
}: {
  state: State
  second?: State
  events: FrameEvent[]
  manual: boolean
  seek: (n: number) => void
  total: number
}) {
  return (
    <>
      <Position s={state} name={second ? '白色' : '角色'} />
      {second && <Position s={second} name="金色" />}
      {!manual && (
        <div className="eventbar">
          <form
            onSubmit={(e) => {
              e.preventDefault()
              const f = new FormData(e.currentTarget).get('frame')
              if (f) seek(Number(f))
            }}
          >
            <input
              name="frame"
              aria-label="目标帧"
              type="number"
              min={0}
              max={total}
              required
              placeholder="帧号"
            />
            <button>跳转</button>
          </form>
          <div className="eventlist" aria-label="主解法事件">
            {events.map(({ frame, kind, color }) => (
              <button
                key={frame + kind + color}
                aria-pressed={frame === state.frame}
                onClick={() => seek(frame)}
              >
                {frame} · {color !== undefined ? ['红', '蓝', '黄'][color] : ''}
                {labels[kind]}
              </button>
            ))}
          </div>
        </div>
      )}
      <p>位置取碰撞箱左上角，向右、向下为正。每格 256 单位，亮色描边表示碰撞范围。</p>
    </>
  )
}
