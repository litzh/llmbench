import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'

const base = 'benchmarks/switchmaze/'
const buttons = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
test('Switch Maze 按机关对比，回放隐蔽死局与绕路通关，支持手动验题', async ({ page }) => {
  await page.goto(base)
  const rows = page.locator('.sm-matrix tbody tr')
  await expect(rows).toHaveCount(40)
  const summary = page.locator('.sm-summary')
  await expect(summary).toContainText('38/40 · 94.96')
  await expect(summary).toContainText('33/40 · 82.50')
  await buttons(page, '含松发').click()
  await expect(rows).toHaveCount(20)
  await expect(summary).toContainText('19/20 · 94.93')
  await page.getByLabel('筛选难度').selectOption('专家')
  await expect(rows).toHaveCount(5)
  await page.getByRole('button', { name: /Sol.*第 28 题/ }).click()
  await expect(page.getByLabel('回放步数')).toHaveValue('45')
  await expect(page.locator('.sm-view')).toContainText('此后又走了 9 步')
  await buttons(page, '上一步').click()
  await expect(page.getByLabel('回放步数')).toHaveValue('44')
  await buttons(page, '定位首次死局').click()
  await expect(page.getByLabel('回放步数')).toHaveValue('45')
  await page.getByLabel('选择迷宫').selectOption('maze-32')
  await expect(page.locator('.sm-view')).toContainText('98.54 分')
  await page.reload()
  await expect(page.locator('.sm-view')).toContainText('98.54 分')
  await buttons(page, '重置筛选').click()
  await page.getByLabel('选择迷宫').selectOption('maze-06')
  await page.getByLabel('选择迷宫').blur()
  await page.keyboard.press('ArrowLeft')
  await expect(page.locator('.sm-view')).toContainText('已走 1 步')
  await buttons(page, '撤销').click()
  await expect(page.locator('.sm-view')).toContainText('已走 0 步')
  await buttons(page, '验证路线').click()
  await page.getByLabel('移动序列').fill('LLLLLLUUUUUUUURRRRDDRRDD')
  await buttons(page, '验证并回放').click()
  await expect(page.locator('.sm-view')).toContainText('第 7 步进入不可逆死局')
  await page.setViewportSize({ width: 360, height: 820 })
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(360)
  await buttons(page, '结果对比').click()
  await page.getByLabel('筛选答题结果').selectOption('dead')
  await expect(rows).toHaveCount(12)
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(360)
})

test('Switch Maze 单题发送纯文本并支持无密钥导出、重新导入和评分', async ({ page, context }) => {
  const bodies: any[] = []
  const prompt = JSON.parse(readFileSync('dist/data/switchmaze/questions.json', 'utf8'))[0].prompt
  await context.route('http://127.0.0.1:9876/**', (route) => {
    const request = route.request()
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'authorization, content-type',
      'access-control-allow-methods': 'POST, OPTIONS',
    }
    if (request.method() === 'OPTIONS') return route.fulfill({ headers })
    const body = request.postDataJSON()
    bodies.push(body)
    const choices = [
      {
        delta: { content: bodies.length === 1 ? 'OK' : 'RRUURRUULLUULLDD' },
        finish_reason: 'stop',
      },
    ]
    return route.fulfill({
      headers,
      contentType: 'text/event-stream',
      body: 'data: ' + JSON.stringify({ choices }) + '\n\ndata: [DONE]\n\n',
    })
  })
  await page.goto('tests/switchmaze/?case=Q0118')
  await buttons(page, '测试本题').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel('评测协议')).toHaveValue('Strict')
  await expect(dialog.getByLabel('网络重试次数')).toHaveCount(0)
  await dialog.getByLabel('服务地址').fill('http://127.0.0.1:9876/v1')
  await dialog.getByLabel('模型 ID').fill('maze-browser-test')
  await dialog.getByLabel('API Key').fill('not-a-real-key')
  await dialog.getByText('检测连接', { exact: true }).click()
  await expect(dialog).toContainText('文本请求已接受')
  await dialog.getByText('开始测试', { exact: true }).click()
  await expect(dialog.getByText('查看结果')).toBeVisible()
  expect(bodies).toHaveLength(2)
  expect(bodies[0].messages).toEqual([{ role: 'user', content: '只回复 OK。' }])
  expect(bodies[1].messages).toEqual([{ role: 'user', content: prompt }])
  for (const body of bodies) expect(body.tools).toBeUndefined()
  const download = page.waitForEvent('download')
  await dialog.getByText('导出', { exact: true }).click()
  const data = readFileSync(await (await download).path(), 'utf8')
  expect(data).not.toContain('not-a-real-key')
  const raw = JSON.parse(data)
  expect(raw.benchmark).toBe('switchmaze')
  expect(raw.config).toMatchObject({ protocol: 'strict', retries: 0 })
  expect(raw.ids).toEqual(['maze-01'])
  await dialog.getByText('查看结果').click()
  await expect(page.locator('.sm-selected')).toContainText('1/1 · 100.00')
  await expect(page.locator('.sm-matrix tbody tr')).toHaveCount(1)
  await page.goto('lab/')
  await expect(page.locator('.record')).toHaveCount(1)
  await expect(page.locator('.record')).toContainText('均分 100.00')
  raw.id = crypto.randomUUID()
  raw.predictions[0].response = 'L'
  await page
    .getByLabel('导入试验')
    .setInputFiles({
      name: 'new.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(raw)),
    })
  await expect(page.getByText('已校验题库并重新评分。')).toBeVisible()
  await page.reload()
  await expect(page.locator('.record')).toHaveCount(2)
  await expect(page.locator('.records')).toContainText('均分 100.00')
  await expect(page.locator('.records')).toContainText('均分 0.00')
})
