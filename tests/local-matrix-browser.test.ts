import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { serve } from '../packages/engine/local/server.ts'

// Build site/bench-console first. No real secrets, model services or user workspaces are used.
test(
  '本地矩阵在页面关闭后继续执行，重新打开可查看批次',
  {
    skip: process.env.LLMBENCH_BROWSER !== '1',
    timeout: 45000,
  },
  async (t) => {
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
    await click('测试任务')
    await click('新建实验')
    await page.getByRole('checkbox', { name: /Q0001/ }).check()
    await page.getByRole('checkbox', { name: /浏览器离线测试/ }).check()
    await page.getByRole('checkbox', { name: 'L3', exact: true }).check()
    await click('添加 2 个组合')
    await page.getByLabel('独立重复次数').fill('2')
    await click('预检')
    await page.getByText(/预检通过.*4 个批次/).waitFor()
    assert.equal(calls, 0)
    await click('确认并启动实验')
    await sent.promise
    await page.close()
    gate.resolve()
    const next = await open()
    await next.getByRole('button', { name: /^测试任务/ }).click()
    await next.getByText('4 / 4 已交卷').waitFor()
    assert.equal(calls, 4)
    assert.equal(app.work.db.library().rows.filter((r) => r.evaluation?.grade?.passed).length, 4)
    await next.getByText('批次和作答详情', { exact: false }).click()
    await next.setViewportSize({ width: 375, height: 840 })
    assert.ok(await next.evaluate(() => document.documentElement.scrollWidth <= 375))
  },
)
