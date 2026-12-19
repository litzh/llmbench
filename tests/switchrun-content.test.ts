import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
  cpSync,
  mkdirSync,
} from 'node:fs'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { unzipSync, strFromU8 } from 'fflate'
import { compileSwitchRun, compileSwitchRunSubmission } from '../packages/cli/switchrun.ts'
import { kitFiles } from '../packages/engine/switchrun/kit.ts'
import { compile } from '../packages/engine/switchrun/game.ts'
import { judge, mapId } from '../packages/engine/switchrun/judge.ts'
import { developmentDeck } from '../packages/engine/switchrun/development.ts'
import { parseResults, standings } from '../packages/engine/switchrun/league.ts'

const src = fileURLToPath(new URL('../content/benchmarks/switchrun/', import.meta.url))
const read = (...parts: string[]) => JSON.parse(readFileSync(join(...parts), 'utf8'))
function fixture(t: TestContext) {
  const base = mkdtempSync(join(tmpdir(), 'switchrun-build-'))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const folder = join(base, 'content')
  const out = join(base, 'public')
  cpSync(src, folder, { recursive: true })
  return { folder, out }
}

test('静态发布区分求解器包与制图包，只收录公开图和已登记的对抗快照', (t) => {
  const { folder, out } = fixture(t)
  mkdirSync(join(folder, 'solvers'), { recursive: true })
  writeFileSync(join(folder, 'solvers', 'other.ts'), "throw Error('do-not-publish')")
  writeFileSync(join(folder, 'report.json'), 'do-not-publish')
  const { info, bank } = compileSwitchRun(folder, out)
  assert.equal(info.published, true)
  assert.deepEqual(readdirSync(out).sort(), [
    'API.md',
    'RULES.md',
    'TASK.md',
    'designer.zip',
    'maps',
    'results.json',
    'task.zip',
  ])
  assert.equal(bank.questions.length, info.examples.length)
  assert.ok(info.solvers.includes('other'))
  assert.doesNotMatch(
    JSON.stringify({ info, bank }),
    /referenceFrames|authorFrames|do-not-publish|"moves"/,
  )
  const deck = developmentDeck(folder)
  for (const card of deck) {
    const map = read(out, 'maps', card.id + '.json')
    assert.deepEqual(map, JSON.parse(JSON.stringify(card.map)))
    assert.equal('referenceFrames' in map, false)
    assert.equal(info.examples.find((m) => m.id === card.id)?.mapId, mapId(compile(map)))
    assert.ok(judge(compile(map), card.author).valid)
  }
  const files = unzipSync(readFileSync(join(out, 'task.zip')))
  assert.deepEqual(
    Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strFromU8(v)])),
    kitFiles(),
  )
  for (const [path, content] of Object.entries(files)) {
    assert.doesNotMatch(path, /sdk|game\.ts|judge|solution|\.switchrun-dev|benchmarks|\.zip|maps\//)
    assert.doesNotMatch(
      strFromU8(content),
      /function (step|compile|simulate|judge)\(|referenceFrames|do-not-publish/,
    )
  }
  const designer = unzipSync(readFileSync(join(out, 'designer.zip')))
  for (const name of ['sdk.ts', 'example.ts', 'calibrate.ts', 'SDK.md']) {
    assert.ok(designer[name], name)
  }
  for (const [name, file] of Object.entries(designer)) {
    assert.doesNotMatch(name, /\.switchrun-dev|report\.json|solutions?\.|private\/|dev-runs\//)
    assert.doesNotMatch(strFromU8(file), /do-not-publish/)
  }
  const results = parseResults(read(out, 'results.json'))
  assert.deepEqual(
    standings(results, 'public').map((r) => [r.solver.id, r.solved]),
    [
      ['explore', 9],
      ['beam', 6],
      ['sprint', 5],
    ],
  )
  assert.deepEqual(standings(results, 'private'), [])
})

test('正式提交从脱敏逐局数据分组计分，空解计零，不允许混入其他程序或私有材料', (t) => {
  const { folder, out } = fixture(t)
  const { info } = compileSwitchRun(folder, out)
  const dir = join(folder, 'runs', 'deepseek-v4.1-flash-1214-high-dsh')
  const file = join(dir, 'results.json')
  const load = () => compileSwitchRunSubmission(dir, info)
  const { results, summary } = load()
  assert.deepEqual(summary.private, { solved: 0, total: 3, score: 0 })
  assert.equal(summary.public.solved, 8)
  assert.equal(summary.public.total, 10)
  assert.equal(summary.public.score.toFixed(2), '86.77')
  assert.deepEqual(results, read(file))
  for (const data of [
    { ...results, solvers: [{ id: 'explore', pool: 'public' }] },
    { ...results, solvers: [{ id: 'solver-001', pool: 'private' }] },
    { ...results, maps: results.maps.filter((m) => m.pool === 'public') },
    { ...results, maps: results.maps.filter((m) => m.pool === 'private') },
    { ...results, maps: [{ ...results.maps[0], id: 'unknown' }, ...results.maps.slice(1)] },
    {
      ...results,
      maps: results.maps.map((m) => ({ ...m, games: [{ ...m.games[0], proof: [] }] })),
    },
    {
      ...results,
      solvers: [...results.solvers, { id: 'another', pool: 'public' }],
      maps: results.maps.map((m) => ({ ...m, games: [...m.games, ...m.games] })),
    },
  ]) {
    writeFileSync(file, JSON.stringify(data))
    assert.throws(load, /公开图|参评求解器|地图|脱敏/)
  }
  writeFileSync(file, JSON.stringify(results))
  for (const name of ['report.json', 'solver.ts', '.switchrun-dev.json']) {
    writeFileSync(join(dir, name), 'not public')
    assert.throws(load, /提交目录/)
    rmSync(join(dir, name))
  }
})

test('公开基准拒绝夹带私密数据、未登记的编号和保密组静态快照', (t) => {
  const { folder, out } = fixture(t)
  const path = join(folder, 'results.json')
  const original = read(path)
  for (const data of [
    { ...original, report: {} },
    { ...original, solvers: [{ id: 'new-entry', pool: 'public' }, ...original.solvers.slice(1)] },
    { ...original, maps: [{ ...original.maps[0], pool: 'private', id: 'map-001' }] },
  ]) {
    writeFileSync(path, JSON.stringify(data))
    assert.throws(() => compileSwitchRun(folder, out), /公开|脱敏/)
  }
  rmSync(path)
  assert.equal(compileSwitchRun(folder, out).info.published, false)
})

test('保留历史单图提交，独立用原地图复验', () => {
  for (const [id, example, frames] of [
    ['gemini-helium-high-antigravity-cli', 'dusk-corridor', 3584],
    ['kimi-k3.1-pro-high-pi', 'switchback-clocktower', 1194],
  ] as const) {
    const map = read(src, 'examples', example, 'map.json')
    const author = read(src, 'examples', example, 'author.json')
    const proof = read(src, 'archive', 'single-map', id, 'solution.json')
    assert.notDeepEqual(proof.moves, author.moves)
    const result = judge(compile(map), proof)
    assert.equal(result.valid, true)
    assert.equal(result.frames, frames)
  }
})

test('公开库验证证明和编号，禁止同布局改名重复添加', (t) => {
  const { folder, out } = fixture(t)
  const dir = join(folder, 'practice', 'sprint')
  const other = join(folder, 'practice', 'copy')
  cpSync(dir, other, { recursive: true })
  assert.throws(() => compileSwitchRun(folder, out), /重复/)
  rmSync(other, { recursive: true })
  mkdirSync(join(folder, 'solvers'), { recursive: true })
  const reserved = join(folder, 'solvers', 'solver-123.ts')
  writeFileSync(reserved, '')
  assert.throws(() => compileSwitchRun(folder, out), /编号|条目/)
  rmSync(reserved)
  writeFileSync(join(dir, 'solution.json'), '[]')
  assert.throws(() => compileSwitchRun(folder, out), /解法|操作|通关/)
})
