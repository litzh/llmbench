import { writeFileSync } from 'node:fs'
import { bots, replay, type Match, type Bot } from 'switch/run/duel/battle'
import { arenas, type Pair } from 'switch/run/duel/maps'
import { raceBots } from 'switch/run/runner'

// This command generates the public demo only. Run trusted built-ins in the
// same process and keep the old wall-clock budget, independent of submissions.
const records: Match[] = []
for (const arena of arenas) {
  for (const [i, first] of bots.entries())
    for (const second of bots.slice(i + 1)) {
      for (const pair of [
        [first, second],
        [second, first],
      ] as Pair<Bot>[]) {
        const record = raceBots(arena, pair)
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
console.log(records.length, '场')
writeFileSync(
  new URL('../../../content/switchrun-arena/replays.json', import.meta.url),
  '[\n' + records.map((m) => '  ' + JSON.stringify(m)).join(',\n') + '\n]\n',
)
