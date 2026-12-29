import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import type { TaskView } from '@llmbench/local/matrix-plan'
import { presetForTier } from 'web-harness'
import { serve } from '../apps/console/server.ts'

// Build apps/console first. No real secrets, model services or user workspaces are used.
const options = { skip: process.env.LLMBENCH_BROWSER !== '1', timeout: 45000 }
async function fixture(t: TestContext, failures = 0) {
  const { chromium } = await import('@playwright/test')
  const root = mkdtempSync(join(tmpdir(), 'llmbench-matrix-browser-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  let calls = 0
  const deferred = () => {
    let resolve!: () => void
    const promise = new Promise<void>((done) => {
      resolve = done
    })
    return { promise, resolve }
  }
  const gate = deferred()
  const sent = deferred()
  const model = createServer(async (req, res) => {
    for await (const chunk of req) void chunk
    calls++
    sent.resolve()
    await gate.promise
    if (calls <= failures) {
      res.writeHead(503)
      res.end('temporarily unavailable')
      return
    }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(
      JSON.stringify({
        choices: [{ message: { role: 'assistant', content: '233168' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 20, completion_tokens: 3 },
      }),
    )
  })
  model.listen(0, '127.0.0.1')
  await once(model, 'listening')
  t.after(() => {
    gate.resolve()
    model.close()
    model.closeAllConnections()
  })
  const address = model.address()
  assert.ok(address && typeof address === 'object')
  const app = await serve(root, 0, [], 'local', resolve('.'))
  t.after(() => app.close())
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_BIN,
    chromiumSandbox: true,
  })
  t.after(() => browser.close())
  async function open() {
    const page = await browser.newPage()
    page.setDefaultTimeout(9000)
    await page.addInitScript((key) => sessionStorage.setItem('bench-console', key), app.db.admin)
    await page.goto(app.origin)
    return page
  }
  const page = await open()
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  await click('模型连接')
  await click('新增连接')
  await page.getByLabel('连接名称').fill('浏览器离线测试')
  await page.getByLabel('服务地址').fill('http://127.0.0.1:' + address.port + '/v1')
  await page.getByLabel('凭据来源').selectOption('none')
  await click('保存连接')
  await page.getByLabel('请求模型 ID').fill('fixture')
  await page.getByLabel('流式输出', { exact: true }).uncheck()
  await click('保存模型')
  await page.getByText('凭据就绪').waitFor()

  return { page, click, open, sent, gate, app, calls: () => calls }
}
async function until(done: () => boolean) {
  const timeout = Date.now() + 12000
  while (!done() && Date.now() < timeout) await wait(20)
  assert.ok(done())
}

test('本地矩阵在页面关闭后继续执行，重新打开可查看批次', options, async (t) => {
  const { page, click, open, sent, gate, app, calls } = await fixture(t)
  await click('测试任务')
  await click('新建实验')
  await page.getByRole('checkbox', { name: /Q0001/ }).check()
  await page.getByRole('checkbox', { name: /浏览器离线测试/ }).check()
  await page.getByRole('checkbox', { name: 'L3', exact: true }).check()
  await click('添加 2 个组合')
  await page.getByLabel('独立重复次数').fill('2')
  await click('预检')
  await page.getByText(/预检通过.*4 个批次/).waitFor()
  assert.equal(calls(), 0)
  await click('确认并启动实验')
  await sent.promise
  await page.close()
  gate.resolve()
  const next = await open()
  await next.getByRole('button', { name: /^测试任务/ }).click()
  await next.getByText('4 / 4 已交卷').waitFor()
  assert.equal(calls(), 4)
  assert.equal(app.work.db.library().rows.filter((r) => r.evaluation?.grade?.passed).length, 4)
  await next.getByText('批次和作答详情', { exact: false }).click()
  await next.setViewportSize({ width: 375, height: 840 })
  assert.ok(await next.evaluate(() => document.documentElement.scrollWidth <= 375))
})

test('本地题库预告包含重试的请求上限和关页行为，两次临时故障后成功交卷', options, async (t) => {
  const { page, click, sent, gate, app, calls } = await fixture(t, 2)
  await click('题库')
  await page.getByLabel('选择 Q0001').check()
  await click('配置并测试')
  await click('真实模型')
  await page
    .getByRole('button', { name: /模型与连接/ })
    .first()
    .click()
  await page.getByLabel('本地模型').selectOption({ index: 1 })
  await click('应用设置')
  await page.getByRole('button', { name: /单题预算/ }).click()
  await page.getByLabel('最大轮次').first().fill('1')
  await click('应用设置')
  const prompt = await page.locator('.wh-ex').innerText()
  assert.match(prompt, /最多发起 3 次模型请求/)
  assert.match(prompt, /自动重试 2 次/)
  assert.match(prompt, /关闭页面后仍在本地服务执行.*测试任务.*中止/)
  assert.doesNotMatch(prompt, /按顺序执行|关闭页面将中断/)
  await click('开始测试')
  await sent.promise
  await page.close()
  assert.equal(calls(), 1)
  gate.resolve()
  await until(() => app.work.matrix.active().count === 0)
  assert.equal(calls(), 3)
  assert.equal(app.work.db.library().rows.filter((r) => r.status === 'submitted').length, 1)
})

for (const action of ['继续测试', '中止']) {
  for (const held of [true, false]) {
    test(
      '从矩阵第一批' + action + (held ? '不激活另一个暂停批次' : '不干预另一个正常调度的批次'),
      options,
      async (t) => {
        const { app, page, click, gate, sent, calls } = await fixture(t)
        const matrix = app.work.matrix
        await matrix.handle('settings', { concurrency: 1 })
        const plan = {
          title: '批次范围',
          questions: ['Q0001', 'Q0002'],
          repeat: 2,
          entries: [
            { modelId: matrix.models()[0].id, name: '模拟连接', config: presetForTier('L2') },
          ],
        }
        const { stamp } = (await matrix.handle('preview', plan)) as { stamp: string }
        await matrix.handle('start', { plan, stamp })
        await sent.promise
        const task = async () => ((await matrix.handle('tasks')) as TaskView[])[0]
        const [first, second] = (await task()).runIds
        if (held) await matrix.control(second, 'pause')
        await page.reload()
        await page.getByRole('button', { name: /^测试任务/ }).click()
        await page.getByText('批次和作答详情', { exact: false }).click()
        await page.locator('details[open] .mx-row button').first().click()
        await page.getByText(/此处仅控制当前批次/).waitFor()
        if (action === '继续测试') {
          await click('暂停')
          await until(() => matrix.active().pausing.includes(first))
          gate.resolve()
          // Let any independently scheduled work drain before pressing continue.
          await until(() => matrix.active().count === 0)
          assert.equal(calls(), held ? 1 : 3)
          await click('继续测试')
          await until(() => calls() === (held ? 2 : 4))
        } else {
          await click('中止')
          await until(() => !matrix.active().runIds.includes(first))
          gate.resolve()
        }
        await until(() => matrix.active().count === 0)
        const { jobs, runs } = await task()
        assert.equal(calls(), (action === '继续测试' ? 2 : 1) + (held ? 0 : 2))
        assert.equal(runs[1].state, held ? 'paused' : 'completed')
        assert.deepEqual(
          jobs.filter((j) => j.runId === second).map((j) => j.state),
          held ? ['queued', 'queued'] : ['done', 'done'],
        )
        assert.ok(
          jobs
            .filter((j) => j.runId === first)
            .every((j) => j.state === (action === '中止' ? 'cancelled' : 'done')),
        )
      },
    )
  }
}
