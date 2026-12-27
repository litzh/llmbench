import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { createComparison, pokerReplay } from 'poker-rogue-engine/replay'
import { runBatch } from 'poker-rogue-engine/runner'
import { engineAt } from './session.mjs'

const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
const reference = new URL(
  '../../content/benchmarks/poker-rogue/baselines/greedy.json',
  import.meta.url,
)

// The game reconstructs player-visible frames. The host ties both tracks to
// independently recorded scores, including the historical Python baselines.
function render(seed, pair, breakdown) {
  const data = pokerReplay.parse(createComparison(seed, pair, { breakdown }))
  for (const [index, trace] of data.traces.entries()) {
    if (!isDeepStrictEqual(trace.game, pair[index].game))
      throw Error(trace.strategy + ' ' + seed + ' 与正式成绩不符，停止导出')
  }
  return data
}

// A submitted policy is never run a second time during publication.
export async function pairedReplays({
  run,
  seeds,
  engine,
  signal,
  strategy = 'candidate',
  greedy,
}) {
  const scores = new Map(read(join(run, 'paired/results.json')).games.map((g) => [g.seed, g]))
  const baseline = new Map((greedy ?? read(reference).games).map((g) => [g.seed, g]))
  if (['greedy', 'random'].includes(strategy)) throw Error('参赛方标识不可与基线同名')
  if (
    new Set(seeds).size !== seeds.length ||
    seeds.some(
      (s) =>
        typeof s !== 'string' || !/^[A-Z1-9]{1,8}$/.test(s) || !baseline.has(s) || !scores.has(s),
    )
  )
    throw Error('需要不重复的正式对照组种子')
  const pairs = {}
  const games = await runBatch({
    seeds,
    workers: 1,
    agent: 'greedy',
    signal,
    createEngine: () => engineAt(engine),
    onReplay(row, actions) {
      const { seed } = row
      if (!isDeepStrictEqual(row, baseline.get(seed))) throw Error(seed + ' 贪心策略复现失败')
      const recorded = read(join(run, 'actions', seed + '.json'))
      pairs[seed] = render(
        seed,
        [
          { strategy, actions: recorded, game: scores.get(seed) },
          { strategy: 'greedy', actions, game: row },
        ],
        true,
      )
    },
  })
  for (const { row } of games)
    if (!pairs[row.seed]) throw Error(row.seed + ' 贪心策略复现失败 ' + row.status)
  return pairs
}

// Backwards-compatible bridge for export.py. Keep its Python random policy
// for historical comparisons without maintaining a second replay renderer.
if (process.argv[1] === import.meta.filename) {
  const input = read(0)
  const result = input.run
    ? await pairedReplays(input)
    : Object.fromEntries(
        Object.entries(input.pairs).map(([seed, pair]) => [seed, render(seed, pair, false)]),
      )
  process.stdout.write(JSON.stringify(result))
}
