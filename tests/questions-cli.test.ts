import assert from 'node:assert/strict'
import { execFile, type ExecFileException } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { exportResults, readResults } from '@llmbench/experiments'
import { regrade } from '@llmbench/publishing/regrade'

const cli = join(import.meta.dirname, '../apps/cli/main.ts')
const results = join(import.meta.dirname, 'fixtures/v0.5/sessions-results.zip')
const run = promisify(execFile)

test('questions inspect 直接输出 JSON，仅包含附件元数据', async () => {
  const { stdout } = await run(process.execPath, [cli, 'questions', 'inspect', 'Q0003'])
  const q = JSON.parse(stdout)
  assert.equal(q.id, 'Q0003')
  assert.equal(q.assets[0].type, 'image')
  assert.equal('data' in q.assets[0], false)
})

test('复判服务遵从宿主题库，只有 CLI 根据复判报告设置退出状态', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'llmbench-regrade-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const before = process.exitCode
  const unavailable = await regrade(dir, results)
  assert.equal(unavailable.report.incompatible, 2)
  assert.equal(process.exitCode, before)

  const bundle = await readResults(await readFile(results))
  bundle.records[0].evaluations[0].grade!.score = 0
  await writeFile(join(dir, 'changed.zip'), await exportResults(bundle))
  await assert.rejects(
    run(process.execPath, [cli, 'questions', 'regrade', 'changed.zip'], { cwd: dir }),
    (error: ExecFileException & { stdout: string }) => {
      assert.equal(error.code, 1)
      const result = JSON.parse(error.stdout)
      assert.equal(result.report.mismatch, 1)
      assert.equal(result.results[0].evaluation.source, 'verified')
      assert.equal(result.results[0].evaluation.grade.score, 1)
      return true
    },
  )
})
