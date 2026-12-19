import assert from 'node:assert/strict'
import fs, {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { strToU8, zipSync } from 'fflate'
import { admit, review } from '../packages/engine/switchrun/acceptance.ts'
import { readInput } from '../packages/engine/switchrun/check.ts'
import { developmentDeck } from '../packages/engine/switchrun/development.ts'
import { parseResults } from '../packages/engine/switchrun/league.ts'
import { Action, Game, MapBuilder } from '../packages/engine/switchrun/sdk.ts'
import { mapsFor, match } from '../packages/engine/switchrun/tournament.ts'

function course(goal = 5) {
  const map = new MapBuilder(16, 10, '私有-' + goal)
    .setSpawn(1, 8)
    .setGoal(goal, 8)
    .fill(0, 9, 16, 1, '#')
    .export()
  const game = new Game(map)
  while (!game.isFinished() && !game.isDead()) game.step(Action.RIGHT)
  const frames = game.snapshot().frame
  return { map, author: game.replay([[frames, Action.RIGHT]]), frames }
}

function put(dir: string, { map, author }: { map: unknown; author: unknown }) {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'map.json'), JSON.stringify(map))
  writeFileSync(join(dir, 'solution.json'), JSON.stringify(author))
}

function fixture(t: TestContext) {
  const tmp = mkdtempSync(join(tmpdir(), 'switchrun-accept-'))
  t.after(() => rmSync(tmp, { recursive: true, force: true }))
  t.mock.method(console, 'error', () => {})
  const root = join(tmp, 'library')
  const out = join(tmp, 'review')
  const input = join(tmp, 'submission')
  const args = ['--root', root, '--out', out]
  const commit = ['--root', root, '--from', out, '--confirm']
  return { root, input, out, args, commit }
}

test('单图 ZIP 复验、三基准实测、保密脱敏与明确确认后入库，难度目标仅供参考', async (t) => {
  const { root, input, out, args, commit } = fixture(t)
  const zip = input + '-候选.zip'
  const { map, author, frames } = course()
  writeFileSync(
    zip,
    zipSync({
      'map.json': strToU8(JSON.stringify({ ...map, referenceFrames: 1 })),
      'solution.json': strToU8(JSON.stringify(author)),
    }),
  )
  await assert.rejects(review([...args, '--input', zip]), /编号/)
  const { maps } = await review([...args, '--input', zip, '--id', 'local-first'])
  assert.equal(maps.length, 1)
  assert.equal(maps[0].frames, frames)
  assert.equal(maps[0].alias, 'map-001')
  assert.equal(maps[0].targetMet, false)
  const text = readFileSync(join(out, 'results.json'), 'utf8')
  const results = parseResults(JSON.parse(text))
  assert.equal(results.solvers.length, 3)
  assert.equal(results.maps.length, 1)
  assert.equal(results.maps[0].pool, 'private')
  assert.equal(results.maps[0].games[0].status, 'ok')
  assert.doesNotMatch(text, /local-first|私有|referenceFrames|author|moves|rows/)
  assert.throws(() => admit(commit.slice(0, -1)), /--confirm/)
  assert.throws(() => admit([...commit, '--id', 'unknown']), /无此地图/)
  assert.equal(existsSync(root), false)
  writeFileSync(zip, 'changed')
  const stage = join(root, '.admit')
  mkdirSync(stage, { recursive: true })
  assert.throws(() => admit(commit), /EEXIST/)
  assert.deepEqual(readdirSync(root), ['.admit'])
  rmSync(stage, { recursive: true })
  if (process.platform !== 'win32') {
    const destination = input + '-outside'
    mkdirSync(destination)
    const link = join(root, 'maps')
    symlinkSync(destination, link)
    assert.throws(() => admit(commit), /保密库目录/)
    assert.deepEqual(readdirSync(destination), [])
    rmSync(link)
  }
  assert.deepEqual(admit(commit).added, ['local-first'])
  const [saved] = mapsFor(root, 'private')
  assert.deepEqual(saved.author, author)
  assert.deepEqual(saved.map, map)
  const solution = join(root, 'maps', 'local-first', 'solution.json')
  if (process.platform !== 'win32') assert.equal(statSync(solution).mode & 0o777, 0o600)
  assert.throws(() => admit(commit), /编号重复/)
})

test('三张候选只对阵指定库，验收后检查快照改动，入库再次查重，支持单独选择', async (t) => {
  const { root, input, out, args, commit } = fixture(t)
  const maps = join(root, 'maps')
  const bots = join(root, 'solvers')
  mkdirSync(bots, { recursive: true })
  writeFileSync(join(bots, 'secret.ts'), 'export function solve(){return []}')
  put(join(maps, 'existing'), course(4))
  for (const [i, id] of ['a', 'b', 'c'].entries()) put(join(input, id), course(5 + i))
  const summary = await review([...args, '--input', input, '--solvers', 'private'])
  assert.deepEqual(
    summary.maps.map((m) => m.id),
    ['a', 'b', 'c'],
  )
  assert.ok(summary.maps.every((m) => m.targetMet === null && m.defeated === null))
  const text = readFileSync(join(out, 'results.json'), 'utf8')
  assert.equal(parseResults(JSON.parse(text)).solvers[0].id, 'solver-001')
  assert.doesNotMatch(text, /secret|existing|私有/)
  for (const file of ['report.json', 'results.json']) {
    const path = join(out, file)
    const data = readFileSync(path, 'utf8')
    writeFileSync(path, data + ' ')
    assert.throws(() => admit(commit), /重新验收/)
    writeFileSync(path, data)
  }
  put(join(maps, 'other'), course(7))
  assert.throws(() => admit(commit), /布局重复/)
  assert.deepEqual(readdirSync(maps).sort(), ['existing', 'other'])
  assert.deepEqual(admit([...commit, '--id', 'b']).added, ['b'])
  assert.deepEqual(admit([...commit, '--id', 'a']).added, ['a'])
  assert.deepEqual(readdirSync(maps).sort(), ['a', 'b', 'existing', 'other'])
})

test('验收前拒绝错误通关证明、公开图复用、保密库撞图及批内重复', async (t) => {
  const { root, input, out, args } = fixture(t)
  const inspect = () => review([...args, '--input', input])
  await assert.rejects(
    review(['--root', root, '--input', input, '--out', join(root, 'maps', 'wrong')]),
    /验收目录/,
  )
  put(input, { map: course().map, author: course(8).author })
  await assert.rejects(inspect(), /证明无效/)
  put(input, developmentDeck()[0])
  await assert.rejects(inspect(), /布局重复/)
  put(input, course())
  put(join(root, 'maps', 'other'), course())
  await assert.rejects(inspect(), /布局重复/)
  const batch = input + '-group'
  put(join(batch, 'one'), course(6))
  put(join(batch, 'two'), course(6))
  await assert.rejects(review([...args, '--input', batch]), /布局重复/)
  assert.equal(existsSync(out), false)
})

test('只读取规定的两个 JSON，拒绝归档额外路径、非法编号、符号链接及超限文件', async (t) => {
  const { root, input, out, args } = fixture(t)
  const zip = input + '.zip'
  const inspect = (path: string, ...extra: string[]) => review([...args, '--input', path, ...extra])
  const { map, author } = course()
  const files = {
    'map.json': strToU8(JSON.stringify(map)),
    'solution.json': strToU8(JSON.stringify(author)),
  }
  writeFileSync(zip, zipSync({ ...files, '../file': strToU8('x') }))
  await assert.rejects(inspect(zip), /ZIP 根目录/)
  writeFileSync(zip, zipSync({ ...files, 'map.json': new Uint8Array(129 * 1024) }))
  await assert.rejects(inspect(zip), /128 KiB/)
  put(input, { map, author })
  for (const id of ['../outside', 'map-001', 'solver-004', 'X', 'z'.repeat(65)])
    await assert.rejects(inspect(input, '--id', id), /编号/)
  if (process.platform !== 'win32') {
    const folder = input + '-other'
    mkdirSync(folder)
    symlinkSync(zip, input + '.zip-link.zip')
    await assert.rejects(inspect(input + '.zip-link.zip'), /符号链接/)
    symlinkSync(join(input, 'map.json'), join(folder, 'map.json'))
    assert.throws(() => readInput(join(folder, 'map.json')), /普通 JSON/)
    writeFileSync(join(folder, 'solution.json'), JSON.stringify(author))
    await assert.rejects(inspect(folder), /普通文件/)
  }
  writeFileSync(join(input, 'extra.ts'), 'throw new Error()')
  await assert.rejects(inspect(input), /普通文件/)
  assert.equal(existsSync(out), false)
  assert.equal(existsSync(root), false)
})

test('验收和对抗在创建新目录前识别锁目录与链接指向的保密库', async (t) => {
  const { root, input, out, commit } = fixture(t)
  put(input, course())
  const inspect = (dest: string, base = root) =>
    review(['--input', input, '--root', base, '--out', dest])
  const rejected = async (dest: string) => {
    await assert.rejects(inspect(dest), /验收目录/)
    await assert.rejects(match(['--root', root, '--out', dest]), /对抗输出目录/)
    assert.equal(existsSync(dest), false)
  }
  await rejected(join(root, '.admit'))
  await rejected(join(root, '.admit', 'test'))
  await rejected(join(root, 'solvers', 'missing', 'session'))
  assert.equal(existsSync(root), false)
  if (process.platform === 'win32') return
  const alias = join(dirname(root), 'alias')
  symlinkSync(dirname(root), alias)
  await rejected(join(alias, 'library', 'maps', 'session'))
  assert.equal(existsSync(root), false)
  await inspect(out, join(alias, 'library'))
  assert.deepEqual(admit(commit).added, ['submission'])
  assert.equal(statSync(join(out, 'review.json')).mode & 0o777, 0o600)
})

test('保密库、验收快照与对抗报告均不能写到已解压的求解器工作区', async (t) => {
  const { root, input, out } = fixture(t)
  put(input, course())
  const workspace = input + '-dev'
  mkdirSync(workspace)
  for (const name of ['TASK.md', 'client.ts', 'test.ts']) writeFileSync(join(workspace, name), '')
  const nested = join(workspace, 'new', 'report')
  for (const args of [
    ['--root', root, '--out', nested],
    ['--root', nested, '--out', out],
  ]) {
    await assert.rejects(review([...args, '--input', input]), /求解器工作区/)
    await assert.rejects(match(args), /求解器工作区/)
  }
  assert.equal(existsSync(out), false)
  assert.equal(existsSync(join(workspace, 'new')), false)
})

test('发布和回滚同时失败时继续回滚剩余地图，保留现场，阻止不完整的保密批次', async (t) => {
  const { root, input, out, args, commit } = fixture(t)
  const bots = join(root, 'solvers')
  mkdirSync(bots, { recursive: true })
  writeFileSync(join(bots, 'empty.ts'), 'export const solve = () => []')
  for (const [i, id] of ['a', 'b', 'c'].entries()) put(join(input, id), course(5 + i))
  await review([...args, '--input', input, '--solvers', 'private'])
  const base = realpathSync(root)
  const stage = join(base, '.admit')
  const dir = join(base, 'maps')
  const rename = fs.renameSync
  const mock = t.mock.method(fs, 'renameSync', (src: string, dest: string) => {
    if (src === join(stage, 'c')) throw new Error('模拟发布失败')
    if (src === join(dir, 'a')) throw new Error('模拟回滚失败')
    rename(src, dest)
  })
  syncBuiltinESMExports()
  try {
    assert.throws(() => admit(commit), /模拟发布失败.*回滚：a.*manifest/)
  } finally {
    mock.mock.restore()
    syncBuiltinESMExports()
  }
  assert.deepEqual(readdirSync(dir), ['a'])
  assert.deepEqual(readdirSync(stage).sort(), ['b', 'c', 'manifest.json'])
  const manifest = JSON.parse(readFileSync(join(stage, 'manifest.json'), 'utf8'))
  assert.deepEqual(manifest.ids, ['a', 'b', 'c'])
  assert.equal(manifest.from, out)
  assert.throws(() => admit(commit), /上次入库中断/)
  await assert.rejects(
    match(['--maps', 'private', '--root', root, '--out', out + '2']),
    /上次入库中断/,
  )
  rename(stage, join(base, 'backup'))
  for (const id of ['b', 'c']) assert.deepEqual(admit([...commit, '--id', id]).added, [id])
  assert.deepEqual(readdirSync(dir).sort(), ['a', 'b', 'c'])
})
