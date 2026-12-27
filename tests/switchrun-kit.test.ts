import { unzipSync } from 'fflate'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { levels } from 'switch/run/levels'
import { solutions } from 'switch/run/solutions'
import { kitFiles } from '@llmbench/switchrun/kit'

function invoke(cwd: string, args: string[], status = 0) {
  const result = spawnSync(process.execPath, args, { cwd, encoding: 'utf8', timeout: 10000 })
  assert.equal(result.status, status, result.stderr + result.stdout)
  return result.stdout || result.stderr
}
const cli = fileURLToPath(new URL('../apps/cli/switchrun.ts', import.meta.url))

test('kit 命令仅分发求解器包，制图包独立生成，两者均拒绝覆盖文件', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'sr-task-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const path = join(cwd, 'offline.zip')
  const args = [cli, 'kit', '--out', path]
  const result = JSON.parse(invoke(cwd, args))
  assert.equal(result.path, path)
  const files = unzipSync(readFileSync(path))
  assert.ok(files['TASK.md'] && files['examples/solver.ts'] && files['test.ts'])
  assert.equal(files['sdk/game.ts'], undefined)
  assert.equal(JSON.parse(invoke(cwd, args, 1)).valid, false)
  const designer = join(cwd, 'designer.zip')
  const build = [cli, 'designer-kit', '--out', designer]
  assert.equal(JSON.parse(invoke(cwd, build)).path, designer)
  const author = unzipSync(readFileSync(designer))
  assert.ok(author['sdk.ts'] && author['calibrate.ts'] && !author['test.ts'])
  assert.equal(JSON.parse(invoke(cwd, build, 1)).valid, false)
  for (const cmd of ['kit', 'designer-kit'])
    assert.match(JSON.parse(invoke(cwd, [cli, cmd, '--out', ''], 1)).error, /--out/)
  for (const mode of ['solver', 'creator', 'designer', 'program']) {
    assert.equal(JSON.parse(invoke(cwd, [cli, 'kit', mode], 1)).valid, false)
  }
})

test('离线检查明确区分接口和通关，仅 --debug 在标准错误中显示截断日志', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'sr-debug-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  for (const [name, text] of Object.entries(kitFiles())) {
    const path = join(cwd, name)
    mkdirSync(name.endsWith('/') ? path : dirname(path), { recursive: true })
    if (!name.endsWith('/')) writeFileSync(path, text)
  }
  const path = 'submission/solver.ts'
  function check(...flags: string[]) {
    return spawnSync(process.execPath, ['check.ts', path, ...flags], {
      cwd,
      encoding: 'utf8',
      timeout: 10_000,
    })
  }
  writeFileSync(join(cwd, path), 'export function solve() {return [[1, 0]]}')
  const ok = JSON.parse(check().stdout)
  assert.equal(ok.valid, true)
  assert.match(ok.message, /尚未验证通关/)
  writeFileSync(
    join(cwd, path),
    `
    export function solve() {
      console.warn('discard-head' + 'x'.repeat(4096))
      console.error('\\x1b[31mrecent-log\\x1b[0m')
      throw Error('debug-tail')
    }
  `,
  )
  const normal = check()
  assert.equal(normal.status, 1)
  assert.equal(normal.stderr, '')
  const debug = check('--debug')
  assert.equal(debug.status, 1)
  assert.equal(JSON.parse(debug.stdout).status, 'error')
  assert.doesNotMatch(debug.stdout + normal.stdout, /debug-tail|recent-log/)
  assert.match(debug.stderr, /recent-log/)
  assert.match(debug.stderr, /debug-tail/)
  assert.doesNotMatch(debug.stderr, /discard-head|\x1b/)
  assert.ok(Buffer.byteLength(debug.stderr) <= 2048 + Buffer.byteLength('[求解器日志] \n'))
  writeFileSync(join(cwd, path), 'export function solve( {')
  assert.match(check('--debug').stderr, /SyntaxError|ERR_INVALID_TYPESCRIPT_SYNTAX/)
})

test('组织者可用 CLI 校验地图和通关证明，失败时能定位并检查轨迹', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'sr-verify-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  writeFileSync(join(cwd, 'map.json'), JSON.stringify(levels[1]))
  writeFileSync(join(cwd, 'proof.json'), JSON.stringify(solutions[1]))
  const validation = JSON.parse(invoke(cwd, [cli, 'validate', 'map.json', '--preview', 'out.svg']))
  assert.equal(validation.valid, true)
  assert.match(readFileSync(join(cwd, 'out.svg'), 'utf8'), /<svg/)
  const args = [cli, 'verify', 'map.json', 'proof.json']
  const report = JSON.parse(invoke(cwd, [...args, '--trace', 'frames.json']))
  assert.equal(report.mapId, validation.mapId)
  assert.equal(report.frames, 554)
  assert.equal(JSON.parse(readFileSync(join(cwd, 'frames.json'), 'utf8')).length, 555)
  writeFileSync(join(cwd, 'proof.json'), '[[1,2]]')
  assert.equal(JSON.parse(invoke(cwd, args, 1)).failureFrame, 1)
  writeFileSync(join(cwd, 'map.json'), JSON.stringify({ ...levels[1], extra: 1 }))
  assert.equal(JSON.parse(invoke(cwd, [cli, 'validate', 'map.json'], 1)).valid, false)
})
