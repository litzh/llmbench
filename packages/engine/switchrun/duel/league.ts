import { writeFileSync } from 'node:fs'
import { compress } from '../game.ts'
import { start, simulate, TURN, bots, replay, type Match, type Bot } from './battle.ts'
import { init } from './agents.ts'
import { arenas, type Arena, type Pair } from './maps.ts'

const initMs = 3000,
  turnMs = 30
let slowest = 0
function race(arena: Arena, pair: Pair<Bot>): Match {
  const agents = pair.map((bot, i) => {
    const before = performance.now()
    const agent = init(bot, structuredClone(arena), i === 0 ? 0 : 1)
    if (performance.now() - before > initMs) throw Error('初始化超时')
    return agent
  })
  const keys: Pair<number[]> = [[], []]
  let state = start(arena)
  while (state.result === null) {
    const actions = agents.map((agent, i) => {
      if (state.revive[i]) return Array(TURN).fill(0)
      const observation = structuredClone(state)
      const before = performance.now()
      const action = agent.act(observation, { timeMs: turnMs })
      const elapsed = performance.now() - before
      slowest = Math.max(slowest, elapsed)
      if (elapsed > turnMs || action.length !== TURN) throw Error(pair[i] + ' 决策无效 ' + elapsed)
      return action
    })
    for (let j = 0; j < TURN && state.result === null; j++) {
      keys[0].push(actions[0][j])
      keys[1].push(actions[1][j])
      state = simulate(arena, state, [actions[0][j], actions[1][j]])
    }
  }
  return { map: arena.id, bots: pair, inputs: [compress(keys[0]), compress(keys[1])] }
}
const records: Match[] = []
for (const arena of arenas) {
  for (const [i, first] of bots.entries())
    for (const second of bots.slice(i + 1)) {
      for (const pair of [
        [first, second],
        [second, first],
      ] as Pair<Bot>[]) {
        const record = race(arena, pair)
        const { end, events } = replay(arena, record)
        console.log(
          arena.name,
          pair.join('/'),
          end.frame,
          end.result === 'draw' ? 'draw' : pair[end.result!],
          end.deaths,
          events.filter((e) => e.kind === 'switch').length,
          '次开关',
        )
        records.push(record)
      }
    }
}
console.log(records.length, '场，最大决策耗时', slowest.toFixed(2), 'ms')
writeFileSync(
  new URL('../../../../content/switchrun-arena/replays.json', import.meta.url),
  '[\n' + records.map((m) => '  ' + JSON.stringify(m)).join(',\n') + '\n]\n',
)
