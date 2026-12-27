import { createHash } from 'node:crypto'
import { appendFileSync, lstatSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { baselineIds, layoutKey, makeCard, pace, TIME_LIMIT, type Card } from './arena.ts'
import { baselineSource, gameSource } from 'switch/run/resources'
import { readSolver, runBatch, type SolverResult } from 'switch/run/runner'
import { readInput, save } from 'switch/run/check'
import { developmentDeck, publicPrograms } from './development.ts'
import type { Replay } from 'switch/run/judge'
import {
  aliases,
  LEAGUE,
  parseResults,
  standings,
  type Entry,
  type Game,
  type Results,
} from './league.ts'
import { checkUnlocked, defaultRoot, libraryRoot, outputPath } from './paths.ts'
import { solverExecutor } from './runner.ts'

export const matchUsage = `match [--maps public|private|all] [--solvers public|private|all]
    [--root runs/switchrun/private] [--solver submission/solver.ts [--name 公开编号]] [--docker] --out 新目录
默认使用公开地图和公开求解器。--solver 单独测试一份提交，显式指定 --solvers 时追加到所选库。
本机仅运行审查过的程序。--docker 需预先拉取 node:24-slim。可发布脱敏 results.json 和公开图 replays.json。`

type Program = Entry & {
  source: string
  digest: string
  baselineGame?: string
}
const digest = (source: string) => createHash('sha256').update(source).digest('hex')
const frames = (proof: Replay) => proof.moves.reduce((sum, [n]) => sum + n, 0)

function privateFiles(dir: string, kind: 'map' | 'solver', allowEmpty = false) {
  const stats = lstatSync(dir, { throwIfNoEntry: false })
  if (!stats && allowEmpty) return []
  if (!stats?.isDirectory()) throw new Error('请检查保密库目录 ' + kind + 's/')
  const names = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => !entry.name.startsWith('.') && entry.name !== 'README.md')
    .map((entry) => {
      if (kind === 'map' ? !entry.isDirectory() : !entry.isFile() || !entry.name.endsWith('.ts'))
        throw new Error('保密库必须使用地图目录或单文件 .ts 求解器')
      return entry.name
    })
    .sort()
  if (!names.length && !allowEmpty)
    throw new Error(kind === 'map' ? '保密地图库为空' : '保密求解器库为空')
  return names
}

export function privateMaps(
  root: string,
  deck: Card[],
  { only, allowEmpty = false }: { only?: string; allowEmpty?: boolean } = {},
) {
  // Even private-only batches must not reuse public layouts.
  const layouts = new Set(deck.map(({ map }) => layoutKey(map)))
  const dir = join(root, 'maps')
  const ids = privateFiles(dir, 'map', allowEmpty)
  // Select from the actual directory entries before reading any held-out maps or proofs.
  if (only !== undefined && !ids.includes(only)) throw new Error('找不到指定的保密地图')
  return (only === undefined ? ids : [only]).map((id, i) => {
    const map = join(dir, id, 'map.json')
    const solution = join(dir, id, 'solution.json')
    let card: Card
    try {
      if (!lstatSync(map).isFile() || !lstatSync(solution).isFile()) throw new Error()
      card = makeCard(id, readInput(map), readInput(solution))
    } catch {
      throw new Error('第 ' + (i + 1) + ' 张保密地图或作者证明无效')
    }
    const key = layoutKey(card.map)
    if (layouts.has(key)) throw new Error('保密地图布局重复或沿用了公开图')
    layouts.add(key)
    return card
  })
}

export function mapsFor(root: string, selection: string, allowEmpty = false) {
  const deck = developmentDeck()
  const maps: (Card & Entry)[] =
    selection === 'private' ? [] : deck.map((card) => ({ ...card, pool: 'public' }))
  if (selection === 'public') return maps
  for (const card of privateMaps(root, deck, { allowEmpty }))
    maps.push({ ...card, pool: 'private' })
  return maps
}

function programsFor(root: string, selection?: string, solver?: string, name = 'submission') {
  const programs: Program[] = []
  const seen = new Set<string>()
  const published = new Set<string>()
  function add(entry: Entry, source: string, baselineGame?: string) {
    const hash = digest(source)
    if (seen.has(hash) || (entry.pool === 'private' && published.has(hash)))
      throw new Error('求解器源码重复')
    if (!source.length || Buffer.byteLength(source) > 512 * 1024)
      throw new Error('求解器源码大小无效')
    seen.add(hash)
    programs.push({ ...entry, source, digest: hash, baselineGame })
  }
  if (selection) {
    const game = selection === 'private' ? undefined : gameSource()
    for (const [id, source] of Object.entries(publicPrograms())) {
      // The exception belongs to these bundled sources, never to a caller-supplied name.
      const baseline = baselineIds.find((key) => key === id)
      published.add(digest(source))
      if (baseline) published.add(digest(baselineSource(baseline, false)))
      if (selection !== 'private') add({ id, pool: 'public' }, source, baseline ? game : undefined)
    }
    if (selection !== 'public') {
      const dir = join(root, 'solvers')
      for (const file of privateFiles(dir, 'solver')) {
        add({ id: file.slice(0, -3), pool: 'private' }, readSolver(join(dir, file)))
      }
    }
  }
  if (solver) add({ id: name, pool: 'public' }, readSolver(solver))
  return programs
}

export async function match(args: string[], signal?: AbortSignal) {
  const {
    values: { out, root: library = defaultRoot, maps = 'public', solvers, solver, name, docker },
  } = parseArgs({
    args,
    options: {
      out: { type: 'string' },
      root: { type: 'string' },
      maps: { type: 'string' },
      solvers: { type: 'string' },
      solver: { type: 'string' },
      name: { type: 'string' },
      docker: { type: 'boolean' },
    },
  })
  const selections = ['public', 'private', 'all']
  if (
    !out ||
    !library ||
    !selections.includes(maps) ||
    (solvers !== undefined && !selections.includes(solvers)) ||
    solver === '' ||
    (name !== undefined && !solver)
  )
    throw new Error(matchUsage)

  // Snapshot and validate both axes before launching any submission.
  const root = libraryRoot(library)
  const destination = outputPath(root, out)
  if (maps !== 'public') checkUnlocked(root)
  const cards = mapsFor(root, maps)
  const programs = programsFor(root, solvers ?? (solver ? undefined : 'public'), solver, name)
  const result = await runMatch(cards, programs, destination, docker, !!solver && !solvers, signal)
  return { ...result, out }
}

// Candidate maps are evaluated from memory, never by temporarily adding them to the library.
export function calibrate(
  cards: Card[],
  root: string,
  selection: string,
  out: string,
  docker = false,
) {
  return runMatch(
    cards.map((card) => ({ ...card, pool: 'private' })),
    programsFor(root, selection),
    out,
    docker,
  )
}

// Keep only the entrant's successful public moves. Never copy the card, author or game log.
export function publicReplays(rounds: (Entry & { games: SolverResult[] })[]) {
  const replays: Record<string, Replay> = {}
  for (const { id, pool, games } of rounds) {
    if (pool !== 'public' || games.length !== 1) continue
    const [game] = games
    if (game.status !== 'ok' || !game.proof) continue
    const { version, mapId, moves } = game.proof
    replays[id] = { version, mapId, moves }
  }
  return replays
}

// Both the judge and the organizer archive use this projection of the private log.
export function redactResults({ protocol, sandbox, timeoutMs, solvers, maps }: Results) {
  const labels = aliases('map', maps)
  return parseResults({
    protocol,
    sandbox,
    timeoutMs,
    solvers: aliases('solver', solvers),
    maps: maps.map(({ games }, i) => ({
      ...labels[i],
      games: games.map(({ status, elapsedMs, points }) => ({ status, elapsedMs, points })),
    })),
  })
}

async function runMatch(
  cards: (Card & Entry)[],
  programs: Program[],
  out: string,
  docker = false,
  singleSubmission = false,
  signal?: AbortSignal,
) {
  const labels = aliases('map', cards)
  const players = aliases('solver', programs)
  for (const entries of [cards, programs]) {
    if (new Set(entries.map(({ id }) => id)).size !== entries.length) throw new Error('编号重复')
  }
  mkdirSync(dirname(out), { recursive: true })
  mkdirSync(out, { mode: 0o700 })
  const sandbox = docker ? 'docker' : 'local'
  const meta = { protocol: LEAGUE, sandbox, timeoutMs: TIME_LIMIT } as const
  const solvers = programs.map(({ id, pool, digest }) => ({ id, pool, digest }))
  // A failed launch or cleanup aborts the batch. Keep completed games locally
  // for diagnosis without ever publishing an incomplete results.json.
  const partial = join(out, 'partial.jsonl')
  save(partial, JSON.stringify({ ...meta, solvers }), 0o600)
  const rounds = cards.map((card) => ({ ...card, games: [] as (SolverResult & Game)[] }))
  await runBatch({
    maps: cards.map((card, i) =>
      card.pool === 'private' ? { ...card.map, name: labels[i].id } : card.map,
    ),
    solvers: programs.map(({ source, baselineGame }, i) => ({
      id: players[i].id,
      source,
      baselineGame,
    })),
    timeoutMs: TIME_LIMIT,
    concurrency: 1,
    signal,
    executor: solverExecutor(sandbox),
    stagingRoot: docker ? out : undefined,
    onProgress(_done, _total, game) {
      const { mapIndex: i, solverIndex: j, status, elapsedMs, proof, error } = game
      const card = rounds[i]
      const points = proof ? pace(frames(card.author), frames(proof)) : 0
      const result = { status, elapsedMs, proof, error, points }
      card.games[j] = result
      appendFileSync(
        partial,
        JSON.stringify({
          map: card.id,
          mapId: card.author.mapId,
          solver: programs[j].id,
          ...result,
        }) + '\n',
      )
      console.error(labels[i].id, players[j].id, status, elapsedMs + ' ms')
    },
  })

  const report = { ...meta, solvers, maps: rounds }
  const results = redactResults(report)
  save(join(out, 'report.json'), report, 0o600)
  if (singleSubmission) {
    const replays = publicReplays(rounds)
    if (Object.keys(replays).length) save(join(out, 'replays.json'), JSON.stringify(replays))
  }
  save(join(out, 'results.json'), results)
  unlinkSync(partial)
  const summary = Object.fromEntries(
    (['public', 'private'] as const)
      .filter((pool) => labels.some((map) => map.pool === pool))
      .map((pool) => [
        pool,
        standings(results, pool).map(({ solver, solved, total, score }) => ({
          solver,
          solved,
          total,
          score,
        })),
      ]),
  )
  return { valid: true, out, standings: summary }
}
