import { TIME_LIMIT, type Baseline } from '../../../../packages/engine/switchrun/arena.ts'
import {
  compile,
  compress,
  toLevel,
  type Level,
  type Move,
  type World,
} from '../../../../packages/engine/switchrun/game.ts'
import { judge } from '../../../../packages/engine/switchrun/judge.ts'

export type Trial = { elapsedMs: number } & (
  | { status: 'ok'; moves: Move[]; frames: number; error?: never }
  | {
      status: 'unsolved' | 'error' | 'invalid' | 'timeout' | 'cancelled'
      moves?: never
      frames?: never
      error?: string
    }
)

export async function runBaseline(id: Baseline, map: Level, signal: AbortSignal): Promise<Trial> {
  if (signal.aborted) return { status: 'cancelled', elapsedMs: 0 }
  let world: World
  try {
    world = compile(map)
  } catch (e) {
    return { status: 'invalid', elapsedMs: 0, error: (e as Error).message }
  }
  let worker: Worker
  try {
    worker = new Worker(new URL('./solver.worker.ts', import.meta.url), { type: 'module' })
  } catch {
    return { status: 'error', elapsedMs: 0, error: '浏览器无法启动后台求解器' }
  }

  return new Promise<Trial>((resolve) => {
    let started: number | undefined
    let done = false
    const elapsed = () => (started === undefined ? 0 : Math.ceil(performance.now() - started))
    function finish(trial: Trial) {
      if (done) return
      done = true
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
      worker.onmessage = worker.onmessageerror = worker.onerror = null
      worker.terminate()
      resolve(trial)
    }
    const cancel = () => finish({ status: 'cancelled', elapsedMs: elapsed() })
    const fail = (detail?: string) =>
      finish({
        status: 'error',
        elapsedMs: elapsed(),
        error: detail
          ? '后台求解器运行失败，' + detail.slice(0, 180)
          : '后台求解器运行失败，请重试',
      })
    const timeout = () => finish({ status: 'timeout', elapsedMs: TIME_LIMIT })

    // A slow or failed module load must not count as a map defeating the solver.
    let timer = setTimeout(fail, 15_000)
    signal.addEventListener('abort', cancel, { once: true })
    worker.onerror = (event) => {
      event.preventDefault()
      fail(event.message)
    }
    worker.onmessageerror = () => fail('无法读取运行结果')
    worker.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (done) return
      if (started === undefined) {
        if (data !== 'ready') return fail()
        clearTimeout(timer)
        started = performance.now()
        timer = setTimeout(timeout, TIME_LIMIT)
        try {
          worker.postMessage({ id, map: { ...toLevel(world), name: 'map-001' } })
        } catch {
          fail('无法向线程发送地图')
        }
        return
      }
      const elapsedMs = elapsed()
      if (elapsedMs > TIME_LIMIT) return timeout()
      if (data && typeof data === 'object' && 'error' in data && typeof data.error === 'string')
        return fail(data.error)
      if (!Array.isArray(data))
        return finish({ status: 'invalid', elapsedMs, error: '按键格式无效' })
      if (!data.length) return finish({ status: 'unsolved', elapsedMs })
      const report = judge(world, data)
      if (!report.valid) return finish({ status: 'invalid', elapsedMs, error: report.error })
      const moves = compress(report.history.slice(1).map((state) => state.input))
      finish({ status: 'ok', elapsedMs, frames: report.frames, moves })
    }
  })
}
