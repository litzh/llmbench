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
  symlinkSync,
} from 'node:fs'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { unzipSync, strFromU8 } from 'fflate'
import {
  archiveTask,
  compileSwitchRun,
  compileSwitchRunSubmission,
} from '../packages/cli/switchrun.ts'
import { kitFiles } from '../packages/engine/switchrun/kit.ts'
import { compile, validate } from '../packages/engine/switchrun/game.ts'
import { layoutKey } from '../packages/engine/switchrun/arena.ts'
import { Game, MapBuilder, preview } from '../packages/engine/switchrun/sdk.ts'
import { judge, mapId } from '../packages/engine/switchrun/judge.ts'
import { developmentDeck } from '../packages/engine/switchrun/development.ts'
import { designTargets, parseResults, standings } from '../packages/engine/switchrun/league.ts'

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

// 正式成绩可以为空。用独立的虚构提交检查收录流程，避免依赖某次模型实验。
function submissionFixture(t: TestContext) {
  const { folder, out } = fixture(t)
  const { info } = compileSwitchRun(folder, out)
  const dir = join(folder, 'runs', 'trial')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'run.yaml'), 'map_set: v2\n')
  const miss = { status: 'unsolved', points: 0, elapsedMs: 300 }
  const ok = { status: 'ok', points: 100, elapsedMs: 200 }
  const results = {
    protocol: 'switchrun-league-1',
    sandbox: 'local',
    timeoutMs: 30000,
    solvers: [{ id: 'trial', pool: 'public' }],
    maps: [
      ...Object.keys(info.mapSets.v2.public).map((id, i) => ({
        id,
        pool: 'public',
        games: [i < 12 ? ok : miss],
      })),
      ...Array.from({ length: info.mapSets.v2.privateCount }, (_, i) => ({
        id: 'map-' + String(i + 1).padStart(3, '0'),
        pool: 'private',
        games: [miss],
      })),
    ],
  }
  const file = join(dir, 'results.json')
  writeFileSync(file, JSON.stringify(results))
  return { folder, info, dir, file, load: () => compileSwitchRunSubmission(dir, info) }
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
  assert.equal(deck.length, 15)
  assert.equal(info.mapSets.v2.privateCount, 10)
  assert.deepEqual(info.mapSets['v2-1'], { public: info.mapSets.v2.public, privateCount: 12 })
  assert.deepEqual(
    info.mapSets.v2.public,
    Object.fromEntries(info.examples.map((m) => [m.id, m.mapId])),
  )
  for (const card of deck) {
    const map = read(out, 'maps', card.id + '.json')
    assert.deepEqual(map, JSON.parse(JSON.stringify(card.map)))
    assert.equal('referenceFrames' in map, false)
    assert.equal(info.examples.find((m) => m.id === card.id)?.mapId, mapId(compile(map)))
    assert.ok(judge(compile(map), card.author).valid)
  }
  const files = unzipSync(readFileSync(join(out, 'task.zip')))
  const task = strFromU8(files['TASK.md'])
  assert.match(task, /SwitchRun v2/)
  assert.match(task, /15 张公开图/)
  assert.match(task, /开发期间不可见的保密图/)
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
  assert.equal(info.baselineMapSet, 'v2-1')
  assert.deepEqual(
    results.maps.filter((m) => m.pool === 'public').map((m) => m.id),
    deck.map((m) => m.id),
  )
  const targets = designTargets(results)!
  for (const id of ['hub', 'needle', 'phase-lock', 'rebound', 'twin-well']) {
    const i = results.maps.findIndex((m) => m.id === id)
    assert.ok(targets[i].targetMet, id)
    assert.ok(
      results.maps[i].games.every((g) => ['ok', 'unsolved'].includes(g.status)),
      id,
    )
  }
  assert.deepEqual(
    standings(results, 'public').map((r) => [r.solver.id, r.solved]),
    [
      ['explore', 12],
      ['beam', 7],
      ['sprint', 5],
    ],
  )
  const hidden = standings(results, 'private')
  assert.equal(hidden.length, 3)
  assert.ok(hidden.every((r) => r.total === info.mapSets['v2-1'].privateCount))
})

test('正式提交从脱敏逐局数据分组计分，空解计零，不允许混入其他程序或私有材料', (t) => {
  const { dir, file, load, info } = submissionFixture(t)
  const { results, summary } = load()
  assert.equal(summary.mapSet, 'v2')
  const count = info.mapSets.v2.privateCount
  assert.deepEqual(summary.private, { solved: 0, total: count, score: 0 })
  assert.deepEqual(summary.public, { solved: 12, total: 15, score: 80 })
  assert.deepEqual(results, read(file))
  for (const data of [
    { ...results, solvers: [{ id: 'explore', pool: 'public' }] },
    { ...results, solvers: [{ id: 'solver-001', pool: 'private' }] },
    { ...results, maps: results.maps.filter((m) => m.pool === 'public') },
    { ...results, maps: results.maps.filter((m) => m.pool === 'private') },
    { ...results, maps: results.maps.filter((m) => m.id !== 'sprint') },
    { ...results, maps: results.maps.slice(0, -1) },
    {
      ...results,
      maps: [
        ...results.maps,
        {
          ...results.maps.at(-1),
          id: 'map-' + String(count + 1).padStart(3, '0'),
          pool: 'private',
        },
      ],
    },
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

test('公开回放必须绑定当前地图、规则版本、通关判定和速度分', (t) => {
  const { dir, file, load, info } = submissionFixture(t)
  const { id, author } = developmentDeck()[0]
  const path = join(dir, 'replays.json')
  const put = (data: unknown) => writeFileSync(path, JSON.stringify(data))
  assert.deepEqual(load().replays, [])
  put({ [id]: author })
  const { replays, summary, results } = load()
  const frames = author.moves.reduce((sum, [n]) => sum + n, 0)
  assert.deepEqual(replays, [{ id, frames, proof: author }])
  assert.deepEqual(summary.replays, [{ id, frames }])
  assert.doesNotMatch(JSON.stringify({ results, summary }), /"moves"|"proof"|"author"/)
  for (const invalid of [
    { 'map-001': author },
    { 'unknown-map': author },
    { [id]: author.moves },
    { [id]: { ...author, moves: [] } },
    { [id]: { ...author, moves: [...author.moves, [1, 0]] } },
    { [id]: { ...author, version: '0.1' } },
    { [id]: { ...author, mapId: '0000000000000000' } },
    { [id]: { ...author, history: [] } },
    { [id]: { ...author, solver: 'private' } },
  ]) {
    put(invalid)
    assert.throws(load)
  }
  put({ [id]: author })
  const game = results.maps.find((m) => m.id === id)!.games[0]
  game.points = 99
  writeFileSync(file, JSON.stringify(results))
  assert.throws(load, /速度分/)
  game.status = 'unsolved'
  game.points = 0
  writeFileSync(file, JSON.stringify(results))
  assert.throws(load, /已通关公开图/)
  game.status = 'ok'
  game.points = 100
  writeFileSync(file, JSON.stringify(results))
  info.mapSets.v2.public[id] = '0000000000000000'
  assert.throws(load, /回放地图/)
  if (process.platform !== 'win32') {
    rmSync(path)
    symlinkSync(file, path)
    assert.throws(load, /普通文件/)
  }
})

test('正式成绩绑定冻结评测集，独立于开发库变化，拒绝未知版本、链接文件和空条目', (t) => {
  const { folder, dir, load, info } = submissionFixture(t)
  info.examples.pop()
  assert.equal(load().summary.public.total, 15)
  const run = join(dir, 'run.yaml')
  const original = readFileSync(run, 'utf8')
  writeFileSync(run, original.replace('map_set: v2', 'map_set: v1'))
  assert.throws(load, /未登记/)
  writeFileSync(run, 'map_set: v2-1\n')
  assert.throws(load, /保密地图数量应为 12/)
  writeFileSync(run, original)
  const { results } = load()
  for (const key of ['maps', 'solvers']) {
    assert.throws(() => parseResults({ ...results, [key]: [null] }), /字段缺失/)
    assert.throws(() => parseResults({ ...results, [key]: null }), /数组/)
  }
  if (process.platform !== 'win32') {
    rmSync(join(dir, 'results.json'))
    symlinkSync(join(folder, 'results.json'), join(dir, 'results.json'))
    assert.throws(load, /普通文件/)
  }
})

test('ZIP 固定本地日历时间，跨时区生成相同字节', () => {
  const saved = process.env.TZ
  try {
    process.env.TZ = 'UTC'
    const zip = archiveTask()
    for (const tz of ['Asia/Shanghai', 'America/Los_Angeles']) {
      process.env.TZ = tz
      assert.deepEqual(archiveTask(), zip)
    }
  } finally {
    if (saved === undefined) delete process.env.TZ
    else process.env.TZ = saved
  }
})

test('判重区分运动轴和通道关系，忽略整体换色、周期、留白和镜像', () => {
  const builder = new MapBuilder(22, 10)
    .setSpawn(1, 8)
    .setGoal(19, 8)
    .fill(0, 9, 22, 1, '#')
    .set(4, 2, '<')
    .set(10, 4, '>')
    .set(2, 8, '1')
    .set(5, 8, '2')
    .set(8, 6, 'r')
    .set(14, 6, 'B')
  const original = builder.export()
  const key = layoutKey(original)
  assert.equal(layoutKey(builder.setMotion(4, 2, 'x', 60).export()), key)
  const up = builder.setMotion(4, 2, 'y', 120).export()
  assert.notEqual(layoutKey(up), key)
  assert.notEqual(layoutKey(builder.setMotion(10, 4, 'y', 120).export()), layoutKey(up))
  const renamed = builder.setMotion(10, 4, 'x', 240).set(2, 8, '2').set(5, 8, '1')
  assert.notEqual(layoutKey(renamed.export()), layoutKey(up))
  const recolored = renamed.set(8, 6, 'b').set(14, 6, 'R').export()
  assert.equal(layoutKey(recolored), layoutKey(up))
  const mirrored = {
    ...recolored,
    rows: ['.'.repeat(24), ...recolored.rows.map((r) => '..' + [...r].reverse().join(''))],
    motion: [{ x: 19, y: 3, axis: 'y' as const, period: 60 }],
  }
  assert.deepEqual(validate(mirrored).errors, [])
  assert.equal(layoutKey(mirrored), layoutKey(up))
})

test('编辑诊断去重，拒绝控制字符、非法快照和非有限轨迹', () => {
  const builder = new MapBuilder(16, 10).setSpawn(1, 8).setGoal(12, 8).fill(0, 9, 16, 1, '#')
  const map = builder.export()
  assert.equal(compile({ ...map, name: '  ' + '图'.repeat(24) + '  ' }).name, '图'.repeat(24))
  for (const c of ['\u007f', '\u0086', '\u202e'])
    assert.throws(() => compile({ ...map, name: '图' + c }), /名称/)
  assert.equal(builder.set(15, 2, '<').setMotion(15, 2, 'y', 120).validate().errors.length, 1)
  const game = new Game(map)
  const valid = game.snapshot()
  for (const patch of [{ frame: 3601 }, { mask: 8 }, { input: 3 }, { y: NaN }])
    assert.throws(() => game.restore({ ...valid, ...patch }), /快照/)
  assert.deepEqual(game.snapshot(), valid)
  assert.throws(() => preview(map, [{ ...valid, x: Infinity }]), /坐标/)
})

test('内置基准只接受三个内置求解器和指定评测集的完整脱敏成绩', (t) => {
  const { folder, out } = fixture(t)
  const path = join(folder, 'results.json')
  const config = join(folder, 'baselines.yaml')
  const original = parseResults(read(path))
  const publish = () => compileSwitchRun(folder, out)
  const last = original.maps.at(-1)!
  for (const data of [
    { ...original, report: {} },
    { ...original, solvers: [{ id: 'new-entry', pool: 'public' }, ...original.solvers.slice(1)] },
    { ...original, solvers: [{ id: 'solver-001', pool: 'private' }, ...original.solvers.slice(1)] },
    { ...original, maps: original.maps.slice(1) },
    { ...original, maps: original.maps.slice(0, -1) },
    { ...original, maps: [...original.maps.slice(0, -1), { ...last, id: 'hidden' }] },
    { ...original, maps: [...original.maps.slice(0, -1), { ...last, map: {} }] },
    {
      ...original,
      maps: [
        ...original.maps.slice(0, -1),
        { ...last, games: last.games.map((g) => ({ ...g, proof: [] })) },
      ],
    },
  ]) {
    writeFileSync(path, JSON.stringify(data))
    assert.throws(publish, /地图|脱敏|内置求解器/)
  }
  writeFileSync(path, JSON.stringify(original))
  writeFileSync(config, 'map_set: v2\n')
  assert.throws(publish, /保密地图数量应为 10/)
  writeFileSync(config, 'map_set: unknown\n')
  assert.throws(publish, /未登记/)
  rmSync(config)
  assert.throws(publish, /公开地图/)
  const maps = original.maps.filter((m) => m.pool === 'public')
  writeFileSync(path, JSON.stringify({ ...original, maps }))
  assert.equal(publish().info.baselineMapSet, undefined)
  rmSync(path)
  assert.equal(publish().info.published, false)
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
