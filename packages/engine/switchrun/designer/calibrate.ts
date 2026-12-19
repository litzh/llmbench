import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { TIME_LIMIT, baselineIds, baselines, challengeTarget, layoutKey } from '../arena.ts'
import { validate, verify } from '../sdk.ts'
import { runSolver } from '../runner.ts'
import { readFolders } from './folders.ts'

const read = (file: string) => readFileSync(join(import.meta.dirname, file), 'utf8')

function inspect(dir: string) {
  const published: [string, string][] = JSON.parse(read('public-layouts.json'))
  const layouts = new Map(published.map(([id, key]) => [key, id]))
  const cards = readFolders(dir)
  for (const { id, map } of cards) {
    if (published.some(([name]) => name === id)) throw new Error(id + ' 编号与公开图重复')
    const key = layoutKey(map)
    if (layouts.has(key)) throw new Error(id + ' 布局与 ' + layouts.get(key) + ' 重复')
    layouts.set(key, id)
  }
  return cards
}

async function calibrate(dir: string) {
  // Verify the complete batch before spending time on any search.
  const cards = inspect(dir)
  const baselineGame = read('game.ts')
  const maps = []
  for (const [index, { id, map, author }] of cards.entries()) {
    const games = []
    const name = 'map-' + String(index + 1).padStart(3, '0')
    for (const solver of baselineIds) {
      const source = read('benchmarks/' + solver + '.ts').replaceAll(
        "'../game.ts'",
        "'../sdk/game.ts'",
      )
      const { status, elapsedMs, proof, error } = await runSolver(
        source,
        { ...map, name },
        {
          sandbox: 'local',
          timeoutMs: TIME_LIMIT,
          baselineGame,
        },
      )
      const frames = proof?.moves.reduce((total, [n]) => total + n, 0)
      games.push({ solver, status, elapsedMs, frames, error })
      console.error(id, baselines[solver], status, elapsedMs + ' ms')
    }
    const { frames, warnings } = verify(map, author)
    maps.push({ id, cost: validate(map).cost, frames, warnings, games, ...challengeTarget(games) })
  }
  return { valid: true, maps }
}

try {
  if (process.argv.length > 3) throw new Error('用法为 node calibrate.ts [单图目录或批次目录]')
  const report = await calibrate(resolve(process.argv[2] ?? 'submission'))
  console.log(JSON.stringify(report, null, 2))
} catch (e) {
  console.log(JSON.stringify({ valid: false, error: (e as Error).message }))
  process.exitCode = 1
}
