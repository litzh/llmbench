import { TIME_LIMIT, type Baseline } from '@llmbench/engine/switchrun/arena'
import { solve as sprint } from '@llmbench/engine/switchrun/benchmarks/sprint'
import { solve as beam } from '@llmbench/engine/switchrun/benchmarks/beam'
import { solve as explore } from '@llmbench/engine/switchrun/benchmarks/explore'
import type { Level } from '@llmbench/engine/switchrun/game'

const solvers = { sprint, beam, explore }
self.onmessage = ({ data }: MessageEvent<{ id: Baseline; map: Level }>) => {
  try {
    self.postMessage(solvers[data.id](data.map, { timeMs: TIME_LIMIT }))
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : '求解器异常退出' })
  }
}
self.postMessage('ready')
