import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { inspectHtmlRuntime } from '../packages/engine/local/html.ts'

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'llmbench-html-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const html = join(dir, 'artifact.html')
  const out = join(dir, 'evidence')
  const report = () => JSON.parse(readFileSync(join(out, 'runtime-report.json'), 'utf8'))
  return { html, out, report }
}

test('作品读取失败会明确记录失败状态，报告不包含本地路径', async (t) => {
  const { html, out, report } = fixture(t)
  const result = await inspectHtmlRuntime(html, out)
  assert.equal(result.status, 'failed')
  assert.equal(result.captured, false)
  assert.equal(result.screenshots.length, 0)
  assert.deepEqual(report(), result)
  assert.ok(!JSON.stringify(result).includes(html))
})

test(
  'HTML 取证可离线运行内联脚本、拦截外部资源并记录截图和错误',
  { skip: process.env.LLMBENCH_BROWSER !== '1' },
  async (t) => {
    const { html, out, report } = fixture(t)
    writeFileSync(
      html,
      `<!doctype html>
      <script>
        console.error('document: ' + location.protocol)
        window.onmousedown = () => console.error('drag')
        throw Error('page error')
      </script>
      <img src="https://external.invalid/x.png" onerror="console.error('blocked')">`,
    )
    const result = await inspectHtmlRuntime(html, out)
    assert.equal(result.status, 'completed', result.note)
    assert.ok(result.captured)
    assert.ok(result.consoleErrors.includes('document: https:'))
    assert.ok(result.consoleErrors.includes('blocked'))
    assert.ok(result.consoleErrors.includes('drag'))
    assert.ok(result.pageErrors.includes('page error'))
    assert.deepEqual(result.screenshots, ['screenshot-initial.png', 'screenshot-dragged.png'])
    for (const file of result.screenshots) {
      assert.equal(readFileSync(join(out, file)).subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
    }
    assert.deepEqual(report(), result)
  },
)
