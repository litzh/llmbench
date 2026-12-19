import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { strToU8, zipSync } from 'fflate'
import { admit, review } from '../packages/engine/switchrun/acceptance.ts'
import { developmentDeck } from '../packages/engine/switchrun/development.ts'
import { parseResults } from '../packages/engine/switchrun/league.ts'
import { Action, Game, MapBuilder } from '../packages/engine/switchrun/sdk.ts'
import { mapsFor } from '../packages/engine/switchrun/tournament.ts'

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
    symlinkSync(join(input, 'map.json'), join(folder, 'map.json'))
    writeFileSync(join(folder, 'solution.json'), JSON.stringify(author))
    await assert.rejects(inspect(folder), /普通文件/)
  }
  writeFileSync(join(input, 'extra.ts'), 'throw new Error()')
  await assert.rejects(inspect(input), /普通文件/)
  assert.equal(existsSync(out), false)
  assert.equal(existsSync(root), false)
})
