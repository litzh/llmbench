import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { levels } from './levels.ts'
import { solutions } from './solutions.ts'
import { baselineIds, layoutKey, makeCard } from './arena.ts'
import { readSolver } from './kit/client.ts'
import { readInput } from './check.ts'

const content = fileURLToPath(new URL('../../../content/benchmarks/switchrun/', import.meta.url))

// Only these two public directories are discovered. Never scan the operator's workspace.
function publicEntries(folder: string, kind: 'map' | 'solver') {
  if (!existsSync(folder)) return []
  return readdirSync(folder, { withFileTypes: true })
    .filter((entry) => !entry.name.startsWith('.') && entry.name !== 'README.md')
    .map((entry) => {
      const id = kind === 'solver' ? entry.name.replace(/\.ts$/, '') : entry.name
      if (
        !/^[a-z0-9][a-z0-9-]{0,63}$/.test(id) ||
        /^(map|solver)-\d+$/.test(id) ||
        (kind === 'solver' ? !entry.isFile() || !entry.name.endsWith('.ts') : !entry.isDirectory())
      )
        throw new Error('公开库条目无效 ' + entry.name)
      return id
    })
    .sort()
}
export function developmentDeck(root = content) {
  const deck = levels.map((l, i) => makeCard('practice-' + (i + 1), l, solutions[i]))
  const practice = join(root, 'practice')
  for (const id of publicEntries(practice, 'map')) {
    const folder = join(practice, id)
    deck.push(
      makeCard(id, readInput(join(folder, 'map.json')), readInput(join(folder, 'solution.json'))),
    )
  }
  for (const id of ['dusk-corridor', 'switchback-clocktower']) {
    const folder = join(root, 'examples', id)
    deck.push(
      makeCard(id, readInput(join(folder, 'map.json')), readInput(join(folder, 'author.json'))),
    )
  }
  if (
    new Set(deck.map((c) => c.id)).size !== deck.length ||
    new Set(deck.map((c) => layoutKey(c.map))).size !== deck.length
  )
    throw new Error('公开地图编号或布局重复')
  return deck
}
export function publicPrograms(root = content): Record<string, string> {
  const programs = Object.fromEntries(
    baselineIds.map((id) => [
      id,
      readFileSync(new URL('benchmarks/' + id + '.ts', import.meta.url), 'utf8').replaceAll(
        "'../game.ts'",
        "'../sdk/game.ts'",
      ),
    ]),
  )
  const folder = join(root, 'solvers')
  for (const id of publicEntries(folder, 'solver')) {
    if (Object.hasOwn(programs, id)) throw new Error('公开求解器编号重复 ' + id)
    programs[id] = readSolver(join(folder, id + '.ts'))
  }
  return programs
}
