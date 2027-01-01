import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import type { Catalog } from '../src/lib/data'

const url = 'benchmarks/poker-rogue/'
const catalog: Catalog = JSON.parse(readFileSync('dist/data/catalog.json', 'utf8'))
const benchmark = catalog.benchmarks.find((b) => b.id === 'poker-rogue')!
const entries = benchmark.runs.filter((r) => !r.example && !r.reference)
const total = benchmark.runs.length + benchmark.poker!.baselines.length

async function openPoker(page: Page, query = '') {
  await page.goto(url + query)
  await page.locator('astro-island:not([ssr])').waitFor()
}

test('本地试跑只展示控制台命令，手动指南指向 GitHub', async ({ page }) => {
  await openPoker(page)
  await page.getByRole('button', { name: '本地试跑' }).click()
  await expect(page).toHaveURL(/#rules$/)
  const local = page.locator('.local-guide')
  const repo = 'https://github.com/litzh/llmbench'
  await expect(local.getByRole('link', { name: '仓库根目录' })).toHaveAttribute('href', repo)
  await expect(local.getByRole('link', { name: 'GitHub 手动测试指南' })).toHaveAttribute(
    'href',
    repo + '/blob/master/tools/poker-rogue/README.md',
  )
  await expect(local.locator('pre')).toHaveText(
    'npm ci --ignore-scripts\ndocker pull node:24-slim\nnpm run bench:serve',
  )
  await expect(page.locator('.pk-page')).not.toContainText('npm run poker:serve')
  await page.setViewportSize({ width: 375, height: 812 })
  await expect(local.getByRole('button', { name: '复制启动命令' })).toHaveCount(1)
  expect(await local.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
})

test('趣味测试、可交互到达率和逐局数据下载，基线不算作参评模型', async ({ page }) => {
  await page.goto('fun/')
  await page.locator('astro-island:not([ssr])').waitFor()
  await page.getByRole('button', { name: /智能体编程/ }).click()
  const topic = catalog.benchmarks.filter(
    (item) => item.category === 'fun' && item.topic === benchmark.topic,
  )
  await expect(page.locator('.benchmark')).toHaveCount(topic.length)
  const card = page.locator('a.benchmark[href$="/poker-rogue/"]')
  if (entries.length) {
    await expect(card).toContainText(new Set(entries.map((r) => r.model)).size + ' 个模型')
  } else {
    await expect(card).toContainText('2 种基线')
    await expect(card).not.toContainText('个模型')
  }
  await card.click()
  await expect(page.locator('.pk-series')).toHaveCount(total)
  const colors = await page
    .locator('.pk-series')
    .evaluateAll((lines) => lines.map((line) => getComputedStyle(line).color))
  expect(new Set(colors).size).toBe(total)
  await page.getByRole('button', { name: /^底注 7，/ }).click()
  await expect(page.locator('.pk-focus')).toContainText('0.1%')
  await page.getByRole('button', { name: '随机策略', exact: true }).click()
  await expect(page.locator('.pk-series')).toHaveCount(total - 1)
  await expect(page.getByRole('table', { name: '策略成绩' })).toContainText('3.14')
  const get = page.waitForEvent('download')
  await page.getByLabel('下载贪心策略逐局数据').click()
  expect((await get).suggestedFilename()).toEqual('greedy.json')
  await page.getByRole('button', { name: '策略与评价' }).click()
  await expect(page.locator('.pk-health')).toHaveCount(total)
  await page.getByRole('button', { name: '测试说明' }).click()
  await expect(page.locator('.local-guide')).toContainText('335 条图鉴')
  await expect(page.getByText('复制提示词')).toHaveCount(0)
  await expect(page.getByRole('link', { name: /下载模型任务包/ })).toHaveCount(0)
  const kit = await page.request.get('data/poker-rogue/poker-rogue-task.zip')
  expect(kit.ok()).toBe(true)
  expect(await kit.body()).toEqual(readFileSync('dist/data/poker-rogue/poker-rogue-task.zip'))
  await expect(page.getByRole('link', { name: /下载接口/ })).toHaveAttribute(
    'href',
    /protocol\.md$/,
  )
  await page.getByRole('navigation').getByText('排行榜').click()
  await expect(page.locator('.board-head')).toBeVisible()
  await expect(page.locator('a.modelrow[href*="poker-rogue"]')).toHaveCount(0)
})

test('真实同种子回放按需加载，播放、定位和单策略切换在窄屏可用', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 810 })
  const requests: string[] = []
  page.on('request', (r) => {
    if (r.url().includes('/replays/')) requests.push(r.url())
  })
  await openPoker(page, '?pair=greedy')
  await expect(page.locator('.pk-results')).toBeVisible()
  expect(requests).toHaveLength(0)
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(360)
  await page.getByText('查看精选回放').click()
  const greedy = page.locator('article[data-strategy=greedy]'),
    random = page.locator('article[data-strategy=random]')
  await expect(greedy).toContainText('打出两对')
  await expect(random).toContainText('打出一对')
  await expect(greedy.locator('.pr-result')).toContainText('+116')
  await expect(random.locator('.pr-result')).toContainText('+60')
  await expect(random.locator('.pr-consumables')).toContainText('本局未使用')
  await expect(greedy.locator('.pr-card[data-selected=true]')).toHaveCount(5)
  expect(requests).toHaveLength(1)
  const seek = page.getByLabel('回放进度')
  await page.getByLabel('下一步').click()
  await expect(seek).toHaveValue('3')
  await page.getByLabel('上一步').click()
  await expect(seek).toHaveValue('2')
  await page.getByLabel('播放速度').selectOption('4')
  await page.getByRole('button', { name: '播放', exact: true }).click()
  await expect(seek).not.toHaveValue('2')
  await page.getByText('暂停', { exact: true }).click()
  await page.getByLabel('跳转轮次').selectOption({ label: '第 2 轮' })
  await expect(greedy.locator('header')).toContainText('第 2 轮')
  await page.getByLabel('最后一步').click()
  await expect(seek).toHaveValue('55')
  await expect(greedy).toContainText('差 102 分')
  await expect(random).toContainText('差 194 分')
  await page.getByRole('button', { name: '贪心策略', exact: true }).click()
  await expect(random).toHaveCount(0)
  await page.getByLabel('对局种子').selectOption('TEST12FI')
  await greedy.getByText(/最高单手 24,012/).click()
  await expect(greedy.locator('.pr-result')).toContainText('+24,012')
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(360)
  await page.getByLabel('对局种子').selectOption('TEST127P')
  await expect(greedy).toContainText('底注 7 · 21 轮')
  await page.getByRole('button', { name: '并排对比' }).click()
  await page.getByLabel('对局种子').selectOption('TEST12CT')
  await expect(random).toContainText('最高单手 308')
  await page.reload()
  await expect(page.getByLabel('对局种子')).toHaveValue('TEST12CT')
  await expect(greedy).toContainText('弃掉 5 张牌')
})

test('本地策略文件校验、重新评分、持久化和删除', async ({ page }) => {
  await openPoker(page)
  await page.getByText('导入策略成绩').click()
  const d = page.getByRole('dialog')
  const file = d.locator('input[type=file]')
  await file.setInputFiles({
    name: 'empty.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{}'),
  })
  await d.getByText('导入并对比').click()
  await expect(d.getByRole('alert')).toContainText('完整逐局 JSON')
  await file.setInputFiles({
    name: 'test.json',
    mimeType: 'application/json',
    buffer: readFileSync('dist/data/poker-rogue/baselines/greedy.json'),
  })
  await d.getByLabel('试验名称').fill('本地复测')
  await d.getByText('导入并对比').click()
  await expect(page.locator('.pk-active')).toContainText('本地复测')
  await expect(page.locator('.pk-active')).toContainText('3.14')
  await page.reload()
  await expect(page.locator('.pk-results tbody tr')).toHaveCount(total + 1)
  await page.getByRole('navigation').getByText('我的试验').click()
  await expect(page.locator('.record')).toContainText('平均底注 3.14')
  await expect(page.locator('.record').getByRole('link', { name: '对比' })).toBeVisible()
  await page.locator('.record').getByText('本地复测').click()
  await d.getByText('删除').click()
  await d.getByText('确认删除').click()
  await expect(page.locator('.record')).toHaveCount(0)
})
