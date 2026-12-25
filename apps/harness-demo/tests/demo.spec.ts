import { expect, test, type Page } from '@playwright/test'

const click = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click()
const message = (page: Page) => page.getByRole('textbox', { name: '消息', exact: true })

test.afterEach(async ({ page }) => {
  expect(await page.pageErrors()).toEqual([])
})

test('离线自测从 Demo 目录加载 Worker 和 QuickJS，重开后能回放文件变更', async ({
  page,
  baseURL,
}) => {
  const resources = new Set<string>()
  const workers = new Set<string>()
  const wasm = new Set<string>()
  page.on('request', (request) => resources.add(request.url()))
  page.on('response', (response) => {
    if (response.ok() && response.url().endsWith('.wasm')) wasm.add(response.url())
  })
  page.on('worker', (worker) => workers.add(worker.url()))
  await page.goto('./')
  await expect(message(page)).toBeVisible()
  await click(page, '从测试项目新建')
  await page.getByRole('button', { name: /虚拟文件系统/ }).click()
  await click(page, '离线演示')
  await click(page, '运行离线演示')
  const result = page.locator('.wh-grade-banner.ok')
  await expect(result).toContainText('测试通过', { timeout: 15000 })
  await page.reload()
  await expect(result).toContainText('测试通过')
  await expect(page.locator('.wh-record')).toHaveCount(1)
  await click(page, '查看轨迹')
  await page.getByRole('tab', { name: /工作区文件/ }).click()
  const file = page.getByRole('button', { name: /src\/discount\.js/ })
  await file.click()
  await expect(page.locator('.wh-vfs-content pre')).toContainText('subtotal >= 100 ? 0.85 : 0.9')
  await click(page, '选择第 1 轮')
  await file.click()
  await expect(page.locator('.wh-vfs-content pre')).toContainText('subtotal > 100 ? 0.9 : 0.85')
  expect(workers.size).toBeGreaterThan(0)
  expect(wasm.size).toBeGreaterThan(0)
  for (const url of [...workers, ...resources]) {
    expect(url === baseURL || url.startsWith(baseURL + 'assets/'), url).toBe(true)
  }
})

test('对话使用模拟模型，停止后刷新不会重发，也能按默认设置新建对话', async ({ page, baseURL }) => {
  const base = baseURL + 'model/v1'
  let calls = 0
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route(base + '/chat/completions', async (route) => {
    if (++calls === 1) await pending
    await route.fulfill({
      json: {
        choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '已回复' } }],
      },
    })
  })
  await page.goto('./')
  await click(page, '选择模型')
  await page.getByLabel(/服务地址/).fill(base)
  await page.getByLabel('模型 ID').fill('demo-model')
  await page.getByText('高级模型参数', { exact: true }).click()
  await page.getByLabel('流式输出').uncheck()
  await page.getByLabel('设为新对话默认配置').check()
  await click(page, '应用设置')
  await message(page).fill('等待取消')
  await click(page, '发送消息')
  await expect.poll(() => calls).toBe(1)
  await click(page, '停止生成')
  release()
  const thread = page.locator('.wh-thread')
  await expect(thread).toContainText('中止')
  await page.reload()
  await expect(thread).toContainText('等待取消')
  expect(calls).toBe(1)
  await click(page, '新建对话')
  await expect(page.getByRole('button', { name: '选择模型' })).toContainText('demo-model')
  await message(page).fill('再次发送')
  await click(page, '发送消息')
  await expect(thread).toContainText('已回复')
  await expect(page.locator('.wh-record')).toHaveCount(2)
  expect(calls).toBe(2)

  await page.goto('./?memory')
  await expect(message(page)).toBeVisible()
  await expect(page.getByRole('button', { name: '选择模型' })).not.toContainText('demo-model')
  await expect(page.locator('.wh-record')).toHaveCount(0)
  await page.goto('./')
  await expect(thread).toContainText('已回复')
})

test('内存宿主可手动执行并中止，刷新后不保留记录', async ({ page }) => {
  await page.goto('./?memory')
  await click(page, '从测试项目新建')
  await page.getByRole('button', { name: /有状态黑盒/ }).click()
  await click(page, '手动调试')
  await click(page, '开始手动调试')
  const manual = page.locator('.wh-manual')
  await expect(manual).toContainText('explore · 等待输入')
  await manual.getByLabel('工具 1', { exact: true }).selectOption('get_exam')
  await manual.getByRole('button', { name: '执行本轮' }).click()
  await expect(manual).toContainText('exam · 等待输入')
  await click(page, '中止运行')
  await expect(manual).toHaveCount(0)
  await expect(page.locator('.wh-record')).toHaveCount(1)
  await page.reload()
  await expect(message(page)).toBeVisible()
  await expect(page.locator('.wh-record')).toHaveCount(0)
  expect(await page.evaluate(() => indexedDB.databases())).toEqual([])
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0)
})
