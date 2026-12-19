import { TIME_LIMIT, type Baseline } from '../../../../packages/engine/switchrun/arena.ts'
import { solve as sprint } from '../../../../packages/engine/switchrun/benchmarks/sprint.ts'
import { solve as beam } from '../../../../packages/engine/switchrun/benchmarks/beam.ts'
import { solve as explore } from '../../../../packages/engine/switchrun/benchmarks/explore.ts'
import type { Level } from '../../../../packages/engine/switchrun/game.ts'

const solvers = { sprint, beam, explore }
self.onmessage = ({ data }: MessageEvent<{ id: Baseline; map: Level }>) => {
  self.postMessage(solvers[data.id](data.map, { timeMs: TIME_LIMIT }))
}
self.postMessage('ready')
