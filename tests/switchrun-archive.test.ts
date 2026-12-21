import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { archiveSolver } from '../packages/cli/switchrun-archive.ts'
import { archiveRoot, repo } from '../packages/engine/switchrun/paths.ts'
import { LEAGUE, type Results } from '../packages/engine/switchrun/league.ts'
import { mapsFor, redactResults } from '../packages/engine/switchrun/tournament.ts'

const archive = join(repo, archiveRoot)
const content = join(repo, 'content/benchmarks/switchrun')
const sha = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')

test('每份 SwitchRun 正式成绩都有独立的冻结源码和匹配的 SHA-256 摘要', () => {
  const runs = join(content, 'runs')
  if (!existsSync(runs)) return
  for (const id of readdirSync(runs).filter((name) => !name.startsWith('.'))) {
    const dir = join(archive, id)
    assert.ok(existsSync(dir), id + ' 缺少归档，请运行 npm run switchrun -- archive')
    assert.ok(lstatSync(dir).isDirectory())
    assert.deepEqual(
      readdirSync(dir)
        .filter((name) => name !== '.DS_Store')
        .sort(),
      ['solver.sha256', 'solver.ts'],
    )
    for (const file of ['solver.ts', 'solver.sha256'])
      assert.ok(lstatSync(join(dir, file)).isFile())
    const source = readFileSync(join(dir, 'solver.ts'))
    assert.ok(source.length)
    assert.equal(
      readFileSync(join(dir, 'solver.sha256'), 'utf8').trimEnd(),
      sha(source) + '  solver.ts',
      id,
    )
  }
})

test('每版保密图均可复验作者解法，未复用公开图，且与归档摘要一致', () => {
  const sets = JSON.parse(readFileSync(join(content, 'map-sets.json'), 'utf8'))
  for (const version of Object.keys(sets)) {
    const root = join(archive, 'private', version)
    const hidden = mapsFor(root, 'private')
    assert.equal(hidden.length, sets[version].privateCount, version)
    const sums = hidden.flatMap((card) => {
      const files = readdirSync(join(root, 'maps', card.id)).filter((name) => name !== '.DS_Store')
      assert.deepEqual(files.sort(), ['map.json', 'solution.json'])
      return files.map((file) => {
        const path = ['maps', card.id, file].join('/')
        return sha(readFileSync(join(root, path))) + '  ' + path
      })
    })
    assert.deepEqual(readFileSync(join(root, 'SHA256SUMS'), 'utf8').trimEnd().split(/\r?\n/), sums)
  }
})

test('v2-1 保留 v2 保密图及作者证明的内容和顺序', () => {
  const sums = (version: string) =>
    readFileSync(join(archive, 'private', version, 'SHA256SUMS'), 'utf8')
      .trimEnd()
      .split(/\r?\n/)
  const original = sums('v2')
  assert.deepEqual(sums('v2-1').slice(0, original.length), original)
})

test('归档核对源码与已收录成绩，只写入源码和摘要，拒绝覆盖', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'switchrun-archive-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const id = 'model-v1.0'
  const dir = join(root, 'content/benchmarks/switchrun/runs', id)
  mkdirSync(dir, { recursive: true })
  const source = "throw Error('归档时不应执行源码')\n"
  const solver = join(root, 'solver.ts')
  const args = ['--from', root, '--solver', solver]
  const results: Results = {
    protocol: LEAGUE,
    sandbox: 'local',
    timeoutMs: 30000,
    solvers: [{ id, pool: 'public' }],
    maps: [
      { id: 'hidden', pool: 'private', games: [{ status: 'unsolved', elapsedMs: 2, points: 0 }] },
    ],
  }
  const report = { ...results, solvers: [{ ...results.solvers[0], digest: sha(source) }] }
  writeFileSync(join(root, 'report.json'), JSON.stringify(report))
  writeFileSync(solver, source + '// changed')
  assert.throws(() => archiveSolver(args, root), /源码摘要/)
  writeFileSync(solver, source)
  writeFileSync(join(dir, 'results.json'), '{}')
  assert.throws(() => archiveSolver(args, root), /成绩与复测结果不符/)
  assert.ok(!existsSync(join(root, archiveRoot)))
  writeFileSync(join(dir, 'results.json'), JSON.stringify(redactResults(report)))
  const saved = archiveSolver(args, root)
  assert.equal(saved.dir, join(root, archiveRoot, id))
  assert.deepEqual(readdirSync(saved.dir).sort(), ['solver.sha256', 'solver.ts'])
  assert.equal(readFileSync(join(saved.dir, 'solver.ts'), 'utf8'), source)
  assert.equal(
    readFileSync(join(saved.dir, 'solver.sha256'), 'utf8'),
    sha(source) + '  solver.ts\n',
  )
  assert.throws(() => archiveSolver(args, root), /EEXIST/)
})
