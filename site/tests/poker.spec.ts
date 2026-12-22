import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import type { Catalog } from '../src/lib/data'

const url = 'benchmarks/poker-rogue/'
const id = 'deepseek-v4.1-flash-1214-high-dsh'
const kimi = 'kimi-k3.1-pro-high-kimi-code'
const gemini = 'gemini-4-neon-high-antigravity-cli'
const catalog: Catalog = JSON.parse(readFileSync('dist/data/catalog.json', 'utf8'))
const benchmark = catalog.benchmarks.find((b) => b.id === 'poker-rogue')!
const entries = benchmark.runs.filter((r) => !r.example && !r.reference)
const total = benchmark.runs.length + benchmark.poker!.baselines.length

function strategyCard(page: Page, name: string) {
  // Reviews can mention other models after they load.
  return page.locator('.pk-run').filter({ has: page.getByRole('heading', { level: 3, name }) })
}

test('本地试跑只展示控制台命令，手动指南指向 GitHub', async ({ page }) => {
  await page.goto(url)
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

test('首页、可交互到达率和逐局数据下载，基线不算作参评模型', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('button', { name: /智能体编程/ }).click()
  const topic = catalog.benchmarks.filter((item) => item.topic === benchmark.topic)
  await expect(page.locator('.benchmark')).toHaveCount(topic.length)
  const card = page.locator('a.benchmark[href$="/poker-rogue/"]')
  await expect(card).toContainText(new Set(entries.map((r) => r.model)).size + ' 个模型')
  await card.click()
  await expect(page.locator('.pk-focus')).toContainText('398 / 1,000 局')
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
  await page.getByRole('navigation').getByText('模型').click()
  await expect(page.locator('a.modelrow[href*="poker-rogue"]')).toHaveCount(entries.length)
})

test('从模型页查看正式成绩、开发用量与策略评价', async ({ page }) => {
  await page.goto('models/')
  const entry = page.locator('a.modelrow[href$="/poker-rogue/?run=' + id + '"]')
  await expect(entry).toContainText('DeepSeek-V4.1-Flash-1214 (high)')
  await expect(entry).toContainText('通关率')
  await entry.click()
  const row = page.locator('.pk-results .pk-active')
  await expect(row).toContainText('参评')
  await expect(row.locator('[data-metric="开发局数"]')).toHaveText('474')
  await expect(
    page
      .locator('.pk-results tr')
      .filter({ hasText: '贪心策略' })
      .locator('[data-metric="开发局数"]'),
  ).toHaveText('—')
  const link = row.getByRole('link')
  const response = await page.request.get((await link.getAttribute('href'))!)
  const results = await response.json()
  expect(results.games).toHaveLength(1000)
  const wins = results.games.filter((g: { status: string }) => g.status === 'win').length
  await expect(row.locator('[data-metric="通关率"]')).toHaveText(wins / 10 + '%')
  await page.getByRole('button', { name: '策略与评价' }).click()
  const strategy = strategyCard(page, 'DeepSeek-V4.1-Flash-1214 (high)')
  const details = strategy.locator('.runDetails')
  for (const value of [
    'DeepSeek Harness 0.3.0-rc.3',
    'high',
    '26 分 58 秒',
    '474 / 1,000 局',
    '189,036',
    '40,594,816',
    '247,622',
    '41,031,474',
    '99.5%',
  ]) {
    await expect(details).toContainText(value)
  }
  await expect(strategy.locator('.reviewBody')).toHaveCount(2)
  await page.setViewportSize({ width: 360, height: 800 })
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(360)
})

for (const { run, name, development, usage } of [
  {
    run: 'kimi-k3.2-flash-high-kimi-code-cli',
    name: 'Kimi-K3.2-Flash (high)',
    development: '950',
    usage: [
      'Kimi Code CLI 2.10.1',
      'high',
      '950 / 1,000 局',
      '46 分 37 秒',
      '模型调用次数98',
      '410,862',
      '23,728,199',
      '缓存写入 Token0',
      '245,199',
      '24,384,260',
      '24,139,061',
      '98.3%',
    ],
  },
  {
    run: 'gemini-helium-high-antigravity-cli',
    name: 'Gemini-Helium (high)',
    development: '1,000',
    usage: [
      'antigravity-cli 1.6.0',
      'high',
      '1,000 / 1,000 局',
      '21 分 25 秒',
      '622,669',
      '14,167,978',
      '168,896',
      '14,959,543',
      '76 次',
      '14,790,647',
      '95.8%',
      '791,565',
    ],
  },
  {
    run: 'minimax-m4-high-dsh',
    name: 'MiniMax-M4 (high)',
    development: '996',
    usage: [
      'DeepSeek Harness 0.3.0-rc.4',
      'high',
      '996 / 1,000 局',
      '1 小时 6 分 3 秒',
      '124,346',
      '28,714,208',
      '195,094',
      '29,033,648',
      '28,838,554',
      '99.6%',
    ],
  },
  {
    run: kimi,
    name: 'Kimi-K3.1-Pro (high)',
    development: '1,000',
    usage: [
      'Kimi Code 1.7.1',
      'high',
      '1,000 / 1,000 局',
      '33 分 20.888 秒',
      '228,703',
      '15,670,159',
      '66,542',
      '15,965,404',
      '15,898,862',
      '缓存创建为 0',
    ],
  },
  {
    run: gemini,
    name: 'Gemini-4-Neon (high)',
    development: '983',
    usage: [
      'antigravity-cli 1.5.32',
      'high',
      '983 / 1,000 局',
      '42 分 34 秒',
      '532,755',
      '27,925,633',
      '262,134',
      '28,720,522',
      '94 次',
      '28,458,388',
      '98.1%',
      '459,293',
      '46,420',
    ],
  },
]) {
  test(name + ' 的开发用量与正式成绩分开展示，从策略页直达同种子回放', async ({ page }) => {
    await page.goto('models/')
    const entry = page.locator('a.modelrow[href$="/poker-rogue/?run=' + run + '"]')
    await expect(entry).toContainText(name)
    await entry.click()
    const row = page.locator('.pk-results .pk-active')
    await expect(row).toContainText(name)
    await expect(row.locator('[data-metric="开发局数"]')).toHaveText(development)
    const results = await (
      await page.request.get((await row.getByRole('link').getAttribute('href'))!)
    ).json()
    expect(results.games).toHaveLength(1000)
    const wins = results.games.filter((g: { status: string }) => g.status === 'win').length
    await expect(row.locator('[data-metric="通关率"]')).toHaveText(wins / 10 + '%')
    await page.getByRole('button', { name: '策略与评价' }).click()
    const strategy = strategyCard(page, name)
    const details = strategy.locator('.runDetails')
    for (const text of usage) {
      await expect(details).toContainText(text)
    }
    await expect(details).not.toContainText('人工干预次数')
    await expect(strategy.locator('.reviewBody')).toHaveCount(2)
    await expect(strategy.locator('.reviewBody').filter({ hasText: name })).toBeVisible()
    await strategy.getByText('与贪心策略同种子回放').click()
    const model = page.locator('article[data-strategy="' + run + '"]')
    const seeds = page.getByLabel('对局种子')
    await expect(page.getByLabel('对比组合')).toHaveValue(run)
    await expect(page.getByLabel('对比组合').locator('option:checked')).toHaveText(
      name + ' vs 贪心',
    )
    await expect(model.locator('h3')).toHaveText(name)
    await expect(page.getByRole('button', { name, exact: true })).toBeVisible()
    await expect(seeds.locator('option')).toHaveCount(4)
    await expect(page.locator('article[data-strategy=greedy]')).toBeVisible()
    await model.getByTitle('跳至最高单手').click()
    const peak = Math.max(...results.games.map((g: { bestHandScore: number }) => g.bestHandScore))
    await expect(model.locator('.pr-result')).toContainText('+' + peak.toLocaleString('en-US'))
    await page.setViewportSize({ width: 360, height: 810 })
    await page.reload()
    await expect(model.locator('.pr-result')).toContainText('+' + peak.toLocaleString('en-US'))
    expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(360)
    await page.getByLabel('对比组合').selectOption(id)
    await expect(model).toHaveCount(0)
    await expect(page.locator('article[data-strategy="' + id + '"]')).toBeVisible()
  })
}

test('Gemini 十位数得分在窄屏不挤占相邻指标，最高分回放保留倍率精度', async ({ page }) => {
  await page.goto(url + '?run=' + gemini)
  const row = page.locator('.pk-results .pk-active')
  await expect(row.locator('[data-metric="最高单手"]')).toHaveText('1,113,833,905')
  for (const width of [320, 360, 711, 800]) {
    await page.setViewportSize({ width, height: 810 })
    const overflow = await row
      .locator('[data-metric]')
      .evaluateAll((cells) =>
        cells
          .filter((cell) => cell.scrollWidth > cell.clientWidth + 1)
          .map((cell) => cell.textContent),
      )
    expect(overflow).toEqual([])
  }
  await page.getByText('查看精选回放').click()
  const model = page.locator('article[data-strategy="' + gemini + '"]')
  await model.getByTitle('跳至最高单手').click()
  await expect(model.locator('.pr-math')).toContainText('2,017,815.046875')
  await expect(model.locator('header')).toContainText('通关')
  await model.locator('.pr-consumables select').selectOption('193')
  await expect(model.locator('.pr-use')).toContainText('皇后')
  await expect(model.locator('.pr-card[data-selected=true][data-enhancement=Mult]')).toHaveCount(2)
  await expect(model.getByRole('img', { name: '背面牌' })).toHaveCount(1)
})

test('DeepSeek 精选回放切换组合、跳至最高单手、通关和失利，对照保留同种子', async ({ page }) => {
  await page.goto(url + '?pair=' + id)
  await page.getByText('查看精选回放').click()
  const model = page.locator('article[data-strategy="' + id + '"]')
  const greedy = page.locator('article[data-strategy=greedy]')
  const seeds = page.getByLabel('对局种子')
  const pairs = page.getByLabel('对比组合')
  await expect(pairs).toHaveValue(id)
  await expect(seeds).toHaveValue('TEST12GU')
  await expect(model).toContainText('DeepSeek-V4.1-Flash-1214 (high)')
  await expect(greedy).toBeVisible()
  await model.getByText('最高单手 9,098,800').click()
  await expect(page.getByLabel('回放进度')).toHaveValue('186')
  await expect(model.getByRole('img', { name: /红桃K，选牌顺序 1/ })).toBeVisible()
  await expect(model.locator('.pr-math')).toContainText('42,320')
  await expect(model.locator('.pr-effects span:not(:first-child)')).toHaveText([
    '未断选票',
    '蓝图',
    '照片',
    '头脑风暴',
    '喜与悲',
  ])
  await expect(greedy).toContainText('差 4,305 分')
  await page.reload()
  await expect(model.locator('.pr-result')).toContainText('+9,098,800')
  await page.getByLabel('最后一步').click()
  await expect(model.locator('header')).toContainText('通关')
  await page.setViewportSize({ width: 360, height: 810 })
  await seeds.selectOption('TEST127P')
  await model.getByText('最高单手 56,109').click()
  await expect(model).toContainText('103,092')
  await expect(model.locator('.pr-effects span').filter({ hasText: '?' })).toHaveCount(6)
  await expect(model.locator('.pr-joker')).toHaveCount(0)
  await expect(greedy).toContainText('底注 7 · 21 轮')
  const single = page.getByRole('button', { name: 'DeepSeek-V4.1-Flash-1214 (high)', exact: true })
  expect(await single.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await single.click()
  await expect(greedy).toHaveCount(0)
  await seeds.selectOption('TEST12Q8')
  await model.getByText('最高单手 740,880').click()
  await page.getByLabel('最后一步').click()
  await expect(model).toContainText('差 198,554 分')
  await seeds.selectOption('TEST128M')
  await page.getByRole('button', { name: '并排对比' }).click()
  await expect(model).toContainText('底注 4 · 9 轮')
  await expect(greedy).toContainText('底注 6 · 16 轮')
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(360)
  await pairs.selectOption('greedy')
  await seeds.selectOption('TEST127P')
  await expect(page.locator('article[data-strategy=random]')).toBeVisible()
  await expect(model).toHaveCount(0)
  await page.getByRole('button', { name: '策略与评价' }).click()
  await strategyCard(page, 'DeepSeek-V4.1-Flash-1214 (high)')
    .getByRole('button', { name: '与贪心策略同种子回放' })
    .click()
  await expect(model).toBeVisible()
})

test('小丑牌悬停与键盘提示、当前版本和当步手牌增强', async ({ page }) => {
  await page.goto(url + '?pair=' + id + '&seed=TEST12GU&step=186#replay')
  const model = page.locator('article[data-strategy="' + id + '"]')
  const tip = page.getByRole('tooltip')
  await model.getByRole('button', { name: '未断选票' }).hover()
  await expect(tip).toContainText('第一张额外触发 2 次')
  await page.mouse.move(0, 0)
  await expect(tip).toHaveCount(0)
  await model.getByRole('button', { name: '头脑风暴' }).focus()
  await expect(tip).toContainText('复制最左侧小丑牌')
  await expect(tip).toContainText('闪箔 · 筹码加 50')
  await page.keyboard.press('Escape')
  await expect(tip).toHaveCount(0)
  const played = model.locator('.pr-card[data-selected=true]')
  await expect(played).toHaveAttribute('data-enhancement', 'Mult')
  await played.hover()
  await expect(tip).toContainText('永久筹码 +10')
  await model.locator('.pr-consumables select').selectOption('182')
  await expect(played).toHaveAttribute('data-enhancement', 'Glass')
  await expect(played).toContainText('玻璃')
  await played.hover()
  await expect(tip).toContainText('本步使用「正义」变为玻璃牌')
  await expect(tip).toContainText('倍率乘 2')
  await expect(tip).toContainText('永久筹码 +100')
  await page.getByLabel('对局种子').selectOption('TEST127P')
  await model.locator('.pr-consumables select').selectOption('192')
  await expect(model.locator('[data-enhancement=Glass]')).toHaveCount(2)
  await expect(played).toHaveAttribute('aria-label', /梅花A.*玻璃牌/)
})

test('窄屏点按可看蜡封和小丑牌效果，特殊版本与增强可并存', async ({ browser }) => {
  const page = await browser.newPage({ hasTouch: true, viewport: { width: 360, height: 810 } })
  // Exercise all three editions in one hand. Change only this test's response.
  await page.route('**/replays/**/TEST12Q8.json*', async (route) => {
    const response = await route.fetch()
    const replay = await response.json()
    const hand = replay.traces[0].frames[137].handModifiers
    hand[0] = { edition: 'Foil' }
    hand[1] = { edition: 'Holographic' }
    hand[2] = { edition: 'Polychrome', enhancement: 'Glass' }
    await route.fulfill({ response, json: replay })
  })
  await page.goto(url + '?pair=' + id + '&seed=TEST12Q8&step=138#replay')
  const model = page.locator('article[data-strategy="' + id + '"]')
  const tip = page.getByRole('tooltip')
  const card = model.locator('.pr-card[data-seal=Red]')
  await expect(card).toHaveAttribute('aria-label', /梅花J.*玻璃牌.*多彩版.*红色蜡封/)
  await expect(model.locator('.pr-face small')).toHaveText(['闪箔', '全息', '多彩'])
  await card.tap()
  await expect(tip).toContainText('额外触发一次')
  await expect(tip).toContainText('倍率乘 1.5')
  await expect(tip).toContainText('玻璃牌')
  await model.locator('.pr-joker').last().tap()
  await expect(tip).toContainText('旗帜')
  const rect = await tip.boundingBox()
  expect(rect!.x).toBeGreaterThanOrEqual(0)
  expect(rect!.x + rect!.width).toBeLessThanOrEqual(360)
  await model.locator('header').tap()
  await expect(tip).toHaveCount(0)
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(360)
  await page.close()
})

test('消耗牌跳转显示库存变化、开包即用和实际效果，刷新能恢复进度', async ({ page }) => {
  await page.goto(url + '?pair=' + id + '&seed=TEST12GU&step=64#replay')
  const model = page.locator('article[data-strategy="' + id + '"]')
  const greedy = page.locator('article[data-strategy=greedy]')
  const uses = model.getByRole('combobox', { name: /消耗牌使用记录/ })
  const other = greedy.getByRole('combobox', { name: /消耗牌使用记录/ })
  const effect = model.locator('.pr-use')
  const stock = model.locator('.pr-stock')
  await expect(uses.locator('option:enabled')).toHaveCount(21)
  await expect(other.locator('option:enabled')).toHaveCount(3)
  await expect(effect).toContainText('生成 世界 · 隐者')
  await expect(stock.locator('span')).toHaveText(['消耗牌', '皇帝', '世界', '隐者'])
  await page.getByLabel('下一步').click()
  await expect(effect).toContainText('隐者')
  await expect(effect).toContainText('获得 20 元')
  await expect(model.locator('.pr-result')).toContainText('$46')
  await uses.selectOption('91')
  await expect(effect).toContainText('3 张手牌转为黑桃')
  await expect(model.locator('.pr-card[data-selected=true]')).toHaveCount(3)
  await other.selectOption('21')
  await expect(page.getByLabel('回放进度')).toHaveValue('21')
  await expect(greedy.locator('.pr-use')).toContainText('天王星')
  await expect(effect).toHaveCount(0)
  await page.setViewportSize({ width: 360, height: 810 })
  await uses.selectOption('166')
  await expect(effect).toContainText('高牌升级至 5 级')
  await uses.selectOption('182')
  await expect(page).toHaveURL(/step=182#replay/)
  await page.reload()
  await expect(effect).toContainText('开包即用 · 塔罗牌')
  await expect(effect).toContainText('正义')
  await expect(stock.locator('span')).toHaveText(['消耗牌', '审判', '魔术师'])
  await page.getByLabel('对局种子').selectOption('TEST127P')
  await uses.selectOption('126')
  await expect(effect).toContainText('幻灵牌')
  await expect(effect).toContainText('销毁 5 张手牌 · 获得 20 元')
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(360)
})

test('真实同种子回放按需加载，播放、定位和单策略切换在窄屏可用', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 810 })
  const requests: string[] = []
  page.on('request', (r) => {
    if (r.url().includes('/replays/')) requests.push(r.url())
  })
  await page.goto(url + '?pair=greedy')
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
  await page.goto(url)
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
  await d.getByLabel('实验名称').fill('本地复测')
  await d.getByText('导入并对比').click()
  await expect(page.locator('.pk-active')).toContainText('本地复测')
  await expect(page.locator('.pk-active')).toContainText('3.14')
  // The previous prompt had a different question hash for the same public seed set.
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const db = indexedDB.open('llmbench-v1')
        db.onerror = () => reject(db.error)
        db.onsuccess = () => {
          const tx = db.result.transaction('records', 'readwrite')
          const table = tx.objectStore('records')
          const request = table.getAll()
          request.onsuccess = () => {
            const [record] = request.result
            record.hash = 'f178c471b4c95691581584d807adbe33d255138c6777924c272a4724e0d61add'
            table.put(record)
          }
          tx.oncomplete = () => resolve()
          tx.onabort = () => reject(tx.error)
          db.result.close()
        }
      }),
  )
  await page.reload()
  await expect(page.locator('.pk-results tbody tr')).toHaveCount(total + 1)
  await page.getByRole('navigation').getByText('我的实验').click()
  await expect(page.locator('.record')).toContainText('平均底注 3.14')
  await expect(page.locator('.record').getByRole('link', { name: '对比' })).toBeVisible()
  await page.locator('.record').getByText('本地复测').click()
  await d.getByText('删除').click()
  await d.getByText('确认删除').click()
  await expect(page.locator('.record')).toHaveCount(0)
})
