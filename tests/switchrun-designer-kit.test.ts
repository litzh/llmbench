import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { unzipSync } from 'fflate'
import { archiveTask } from '@llmbench/publishing/switchrun'
import { baselineIds, challengeTarget } from '@llmbench/switchrun/arena'
import { designerKitFiles } from '@llmbench/switchrun/designer-kit'
import { developmentDeck } from '@llmbench/switchrun/development'

function unpack(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'sr-designer-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const files = unzipSync(archiveTask(designerKitFiles()))
  for (const [name, bytes] of Object.entries(files)) {
    const path = join(root, name)
    mkdirSync(name.endsWith('/') ? path : dirname(path), { recursive: true })
    if (!name.endsWith('/')) writeFileSync(path, bytes)
  }
  function run(args: string[], status = 0) {
    const result = spawnSync(process.execPath, args, {
      cwd: root,
      encoding: 'utf8',
      timeout: 15000,
    })
    assert.equal(result.status, status, result.stderr + result.stdout)
    return result.stdout
  }
  run(['example.ts'])
  return { root, run }
}

test('制图包在空目录生成示例、静态检查、验证通关证明并运行内置三基准', (t) => {
  const { root, run } = unpack(t)
  assert.deepEqual(readdirSync(join(root, 'submission')), [])
  for (const file of ['TASK.md', 'SDK.md']) {
    const guide = readFileSync(join(root, file), 'utf8')
    assert.match(guide, /\]\(RULES\.md\)/)
    assert.doesNotMatch(guide, /\.\.\//)
  }
  assert.match(readFileSync(join(root, 'RULES.md'), 'utf8'), /游戏规则/)
  // A baseline must load both as an ordinary SDK module and as a staged solver.
  for (const id of baselineIds) run(['benchmarks/' + id + '.ts'])
  assert.deepEqual(
    JSON.parse(readFileSync(join(root, 'public-layouts.json'), 'utf8')).map(([id]: string[]) => id),
    developmentDeck().map(({ id }) => id),
  )
  const map = 'example/map.json'
  const result = JSON.parse(run(['check.ts', 'validate', map]))
  assert.equal(result.valid, true)
  assert.equal(result.cost, 1)
  const proof = JSON.parse(
    run(['check.ts', 'verify', map, 'example/solution.json', '--preview', 'path.svg']),
  )
  assert.equal(proof.frames, 146)
  assert.equal(proof.valid, true)
  assert.match(readFileSync(join(root, 'path.svg'), 'utf8'), /<polyline/)
  const calibration = JSON.parse(run(['calibrate.ts', 'example']))
  assert.equal(calibration.valid, true)
  const [entry] = calibration.maps
  assert.equal(entry.frames, proof.frames)
  assert.equal(entry.defeated, 0)
  assert.equal(entry.targetMet, false)
  assert.deepEqual(
    entry.games.map((g: { solver: string }) => g.solver),
    baselineIds,
  )
  for (const g of entry.games) {
    assert.equal(g.status, 'ok')
    assert.ok(g.frames > 0)
  }
})

test('离线校准支持批次，拒绝重复布局、无效证明和额外文件', (t) => {
  const { root, run } = unpack(t)
  const folder = join(root, 'submission', 'first')
  const second = join(root, 'submission', 'second')
  const batch = ['calibrate.ts', 'submission']
  cpSync(join(root, 'example'), folder, { recursive: true })
  assert.equal(JSON.parse(run(batch)).maps[0].id, 'first')
  cpSync(folder, second, { recursive: true })
  assert.match(JSON.parse(run(batch, 1)).error, /布局.*重复/)
  const { map, author } = developmentDeck()[0]
  writeFileSync(join(second, 'map.json'), JSON.stringify({ ...map, name: '换名' }))
  writeFileSync(join(second, 'solution.json'), JSON.stringify(author))
  assert.match(JSON.parse(run(batch, 1)).error, /布局与 practice-1 重复/)
  writeFileSync(join(second, 'solution.json'), '[]')
  assert.match(JSON.parse(run(batch, 1)).error, /通关证明无效/)
  writeFileSync(join(folder, 'notes.md'), 'notes')
  assert.match(JSON.parse(run(batch, 1)).error, /普通文件/)
})

test('挑战目标只计入未解和超时，程序异常、非法操作都不能抵数', () => {
  const target = (...statuses: string[]) => challengeTarget(statuses.map((status) => ({ status })))
  assert.deepEqual(target('unsolved', 'timeout', 'ok'), { defeated: 2, targetMet: true })
  assert.deepEqual(target('unsolved', 'error', 'invalid'), { defeated: 1, targetMet: false })
  assert.throws(() => target('unsolved', 'timeout'))
})
