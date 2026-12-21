import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { TIME_LIMIT } from '../packages/engine/switchrun/arena.ts'
import { solve } from '../packages/engine/switchrun/benchmarks/sprint.ts'
import { developmentDeck, publicPrograms } from '../packages/engine/switchrun/development.ts'
import {
  LEAGUE,
  parseResults,
  standings,
  type Game,
  type Results,
} from '../packages/engine/switchrun/league.ts'
import { match } from '../packages/engine/switchrun/tournament.ts'

function sample(): Results {
  const win = (points: number): Game => ({ status: 'ok', elapsedMs: 12, points })
  const miss: Game = { status: 'unsolved', elapsedMs: 15, points: 0 }
  return {
    protocol: LEAGUE,
    sandbox: 'local',
    timeoutMs: TIME_LIMIT,
    solvers: [
      { id: 'fast', pool: 'public' },
      { id: 'solver-001', pool: 'private' },
      { id: 'slow', pool: 'public' },
    ],
    maps: [
      { id: 'one', pool: 'public', games: [win(120), win(40), win(25)] },
      { id: 'two', pool: 'public', games: [miss, win(40), win(30)] },
      { id: 'map-001', pool: 'private', games: [win(80), miss, win(100)] },
    ],
  }
}

test('仅按地图来源分榜，先比较通关数再比较含失败局的全图均分', () => {
  const results = parseResults(sample())
  assert.deepEqual(
    standings(results, 'public').map(({ solver, solved, score }) => [solver.id, solved, score]),
    [
      ['solver-001', 2, 40],
      ['slow', 2, 27.5],
      ['fast', 1, 60],
    ],
  )
  assert.deepEqual(
    standings(results, 'private').map(({ solver, score }) => [solver.id, score]),
    [
      ['slow', 100],
      ['fast', 80],
      ['solver-001', 0],
    ],
  )
  results.maps.pop()
  assert.deepEqual(standings(results, 'private'), [])
})

test('公开结果严格限制列、匿名编号、对局完整性和分数范围', () => {
  const mutations: ((r: Results) => void)[] = [
    (r) => Object.assign(r, { standings: [] }),
    (r) => Object.assign(r.solvers[1], { digest: 'sensitive' }),
    (r) => Object.assign(r.maps[2], { map: {}, author: {} }),
    (r) => Object.assign(r.maps[0].games[0], { frames: 1 }),
    (r) => (r.solvers[1].id = 'original'),
    (r) => (r.solvers[0].id = 'solver-001'),
    (r) => (r.maps[2].id = 'map-010'),
    (r) => (r.maps[0].id = 'two'),
    (r) => r.maps[0].games.pop(),
    (r) => (r.maps[0].games[0].points = 120.01),
    (r) => (r.maps[0].games[0].points = NaN),
    (r) => (r.maps[0].games[0].status = 'timeout'),
    (r) => (r.maps[0].games[0].elapsedMs = TIME_LIMIT + 1),
    (r) => (r.timeoutMs = 1000),
  ]
  for (const mutate of mutations) {
    const value = sample()
    mutate(value)
    assert.throws(() => parseResults(value))
  }
})

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'switchrun-league-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const progress = t.mock.method(console, 'error', () => {})
  const out = join(root, 'out')
  const folder = join(root, 'maps', 'secret-map')
  const dir = join(root, 'solvers')
  mkdirSync(folder, { recursive: true })
  mkdirSync(dir)
  const mapPath = join(folder, 'map.json')
  const solution = join(folder, 'solution.json')
  const privateSolver = join(dir, 'secret-bot.ts')
  const extra = join(root, 'extra.ts')
  const map = {
    name: 'secret-name',
    referenceFrames: 1,
    rows: [...Array<string>(8).fill('.'.repeat(20)), '.S................G.', '#'.repeat(20)],
  }
  const moves = solve(map, { timeMs: TIME_LIMIT })
  writeFileSync(mapPath, JSON.stringify(map))
  writeFileSync(solution, JSON.stringify([[100, 0], ...moves]))
  writeFileSync(
    privateSolver,
    `
    export async function solve(map, budget) {
      console.log("secret-log")
      if ("referenceFrames" in map || budget.timeMs !== 30000) throw Error()
      return map.name === "map-001" ? ${JSON.stringify(moves)} : []
    }
  `,
  )
  writeFileSync(extra, 'export const solve = () => []')
  return {
    out,
    progress,
    mapPath,
    solution,
    privateSolver,
    extra,
    args: ['--root', root, '--out', out],
  }
}

test('混合矩阵冻结后再开赛，向求解器隐藏保密图原名，脱敏结果与私有回放分开保存', async (t) => {
  const { out, progress, mapPath, solution, privateSolver, extra, args } = fixture(t)
  const run = match([...args, '--maps', 'all', '--solvers', 'private', '--solver', extra])
  // Changes made after the first launch cannot affect later cells.
  for (const file of [mapPath, solution, privateSolver, extra]) writeFileSync(file, 'invalid')
  const summary = await run
  assert.equal(existsSync(join(out, 'partial.jsonl')), false)
  assert.equal(existsSync(join(out, 'replays.json')), false)
  const text = readFileSync(join(out, 'results.json'), 'utf8')
  const published = parseResults(JSON.parse(text))
  const report = JSON.parse(readFileSync(join(out, 'report.json'), 'utf8'))
  if (process.platform !== 'win32')
    assert.equal(statSync(join(out, 'report.json')).mode & 0o777, 0o600)
  assert.throws(() => parseResults(report))
  assert.equal(published.maps.length, developmentDeck().length + 1)
  assert.deepEqual(published.solvers, [
    { id: 'solver-001', pool: 'private' },
    { id: 'submission', pool: 'public' },
  ])
  assert.equal(published.maps.at(-1)!.id, 'map-001')
  assert.deepEqual(
    published.maps.at(-1)!.games.map((g) => g.points),
    [120, 0],
  )
  assert.equal(summary.standings.private[0].score, 120)
  assert.equal(summary.standings.public.length, 2)
  const hidden = report.maps.at(-1)
  assert.equal(hidden.id, 'secret-map')
  assert.equal(hidden.map.name, 'secret-name')
  assert.equal(hidden.games[0].proof.mapId, hidden.author.mapId)
  assert.equal(report.solvers[0].id, 'secret-bot')
  assert.match(report.solvers[0].digest, /^[a-f0-9]{64}$/)
  assert.doesNotMatch(
    text + JSON.stringify(summary) + JSON.stringify(progress.mock.calls.map((c) => c.arguments)),
    /secret-|referenceFrames|author|moves|proof|digest|rows|frames|error/,
  )
  assert.ok(!text.includes(out))
  await assert.rejects(match([...args, '--solver', extra]), /EEXIST/)
})

test('单独复测仅导出通过的公开图按键，保密图通关证明只留在原始报告中', async (t) => {
  const { out, args, extra, solution } = fixture(t)
  const [card] = developmentDeck()
  const privateMoves = JSON.parse(readFileSync(solution, 'utf8'))
  writeFileSync(
    extra,
    `export function solve(map) {
      if (map.name === 'map-001') return ${JSON.stringify(privateMoves)}
      if (map.name === ${JSON.stringify(card.map.name)}) return ${JSON.stringify(card.author.moves)}
      return []
    }`,
  )
  await match([...args, '--maps', 'all', '--solver', extra])
  const text = readFileSync(join(out, 'results.json'), 'utf8')
  const results = parseResults(JSON.parse(text))
  assert.equal(standings(results, 'private')[0].solved, 1)
  assert.equal(standings(results, 'public')[0].solved, 1)
  assert.doesNotMatch(text, /moves|proof|mapId/)
  const replays = JSON.parse(readFileSync(join(out, 'replays.json'), 'utf8'))
  assert.deepEqual(replays, { [card.id]: card.author })
})

test('对抗中断时仅留下本机对局记录，不生成可发布的残缺成绩', async (t) => {
  const { args, extra, out, progress } = fixture(t)
  progress.mock.mockImplementation(() => {
    throw new Error('模拟评测中断')
  })
  await assert.rejects(match([...args, '--solver', extra]), /模拟评测中断/)
  const partial = join(out, 'partial.jsonl')
  if (process.platform !== 'win32') assert.equal(statSync(partial).mode & 0o777, 0o600)
  const lines = readFileSync(partial, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  assert.equal(lines.length, 2)
  assert.equal(lines[0].solvers[0].id, 'submission')
  assert.equal(lines[1].map, 'practice-1')
  assert.equal(lines[1].status, 'unsolved')
  assert.equal(existsSync(join(out, 'results.json')), false)
  assert.equal(existsSync(join(out, 'replays.json')), false)
  assert.equal(existsSync(join(out, 'report.json')), false)
})

test('只有内置基线能加载 SDK，--solver 默认单独测试且同名也不能获得特权', async (t) => {
  const { args, out, privateSolver, extra } = fixture(t)
  writeFileSync(privateSolver, "import '../sdk/game.ts'; export function solve(){return []}")
  await match([...args, '--maps', 'private', '--solvers', 'all'])
  const { solvers, maps } = parseResults(
    JSON.parse(readFileSync(join(out, 'results.json'), 'utf8')),
  )
  assert.equal(maps[0].games[solvers.findIndex((s) => s.id === 'sprint')].status, 'ok')
  assert.equal(maps[0].games.at(-1)!.status, 'error')
  writeFileSync(extra, publicPrograms().sprint)
  const second = await match([
    '--root',
    args[1],
    '--out',
    out + '2',
    '--maps',
    'private',
    '--solver',
    extra,
    '--name',
    'sprint',
  ])
  assert.deepEqual(second.standings.private, [
    { solver: { id: 'sprint', pool: 'public' }, solved: 0, total: 1, score: 0 },
  ])
})

test('先拒绝匿名编号冲突、重复程序、错误证明与开发图复用，失败不创建输出目录', async (t) => {
  const { args, mapPath, solution, extra, privateSolver, out } = fixture(t)
  await assert.rejects(match([...args, '--solver', extra, '--name', 'solver-001']), /编号/)
  await assert.rejects(
    match([...args, '--solvers', 'public', '--solver', extra, '--name', 'beam']),
    /重复/,
  )
  writeFileSync(privateSolver, publicPrograms().beam)
  await assert.rejects(match([...args, '--solvers', 'private']), /重复/)
  writeFileSync(
    privateSolver,
    readFileSync(new URL('../packages/engine/switchrun/benchmarks/beam.ts', import.meta.url)),
  )
  await assert.rejects(match([...args, '--solvers', 'all']), /重复/)
  const card = developmentDeck()[0]
  writeFileSync(solution, JSON.stringify(card.author))
  await assert.rejects(match([...args, '--maps', 'private']), /证明/)
  writeFileSync(mapPath, JSON.stringify({ ...card.map, name: 'different' }))
  await assert.rejects(match([...args, '--maps', 'private']), /重复/)
  assert.equal(existsSync(out), false)
})
