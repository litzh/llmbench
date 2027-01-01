import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const link = (page: Page, name: string) => page.getByRole('link', { name, exact: true })
const goto = async (page: Page, path: string) => {
  await page.goto(path)
  await page.locator('astro-island:not([ssr])').waitFor()
}

test('全站导航区分正式与趣味测试，题库保留选择，不加载自由对话', async ({ page }) => {
  await goto(page, './')
  const nav = page.getByRole('navigation')
  await expect(nav.getByRole('link')).toHaveText(['正式测试', '趣味测试', '排行榜', '我的试验'])
  await nav.getByText('我的试验').click()
  await link(page, '浏览题库').click()
  await expect(page).toHaveURL(/questions\//)
  await expect(page.getByLabel('选择 Q0001')).toBeVisible()
  await expect(page.locator('.wh-sidebar, .wh-composer')).toHaveCount(0)
  await page.getByLabel('选择 Q0001').check()
  await page.getByLabel('搜索题目').fill('Q0115')
  await page.getByLabel('选择 Q0115').check()
  await expect(page).toHaveURL(/edit=1/)
  await page.reload()
  await expect(page.getByLabel('选择 Q0001')).toBeChecked()
  await button(page, '配置并测试').click()
  await expect(button(page, '预览 Q0115')).toBeVisible()
  await expect(button(page, '预览 Q0001')).toBeVisible()
  await expect(page).not.toHaveURL(/edit=1/)
  await goto(page, 'questions/?bank=all&pick=Q0001,Q99999999')
  await expect(page.getByRole('alert')).toContainText('重新选择')
  await expect(button(page, '配置并测试')).toBeDisabled()
  await nav.getByText('排行榜').click()
  await page.locator('astro-island:not([ssr])').waitFor()
  await expect(page.getByRole('heading', { name: '综合榜' })).toBeVisible()
  const projects = page.getByRole('group', { name: '按正式测试筛选' })
  await expect(projects.getByRole('button')).toHaveText([
    '综合榜',
    'Switch Maze',
    'BlackBox',
    'MRBench',
  ])
  await projects.getByRole('button', { name: 'Switch Maze' }).click()
  await expect(page.locator('.board-head')).toContainText('Switch Maze')
  await page.getByText('排名怎么算').click()
  await expect(page.locator('.board-rules p').last()).toContainText('同分并列')
  await nav.getByText('我的试验').click()
  await expect(page.locator('.lab-tabs a')).toHaveText([
    '试验记录',
    '成绩对比',
    'Harness 配置',
    '导入与备份',
  ])
})

test('专项页带上勾选或筛选范围，预览题面和专用工具不会发起测试', async ({ page }) => {
  const calls: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'POST') calls.push(request.url())
  })
  await goto(page, 'benchmarks/mrbench/')
  for (const id of ['Q0109', 'Q0116']) await page.getByLabel('选择 ' + id, { exact: true }).check()
  await link(page, '到题库配置 · 2 题').click()
  await expect(button(page, '预览 Q0109')).toBeVisible()
  await expect(button(page, '预览 Q0116')).toBeVisible()
  await expect(page.locator('.wh-ex-brief')).toContainText('题图')
  await button(page, '预览首题提示词').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('初始提示词与题面')
  await expect(dialog.locator('img').first()).toBeVisible()
  await expect(dialog).not.toContainText('题目专用工具')
  await page.keyboard.press('Escape')
  await button(page, '调整选题').click()
  await page.reload()
  await expect(page.locator('.wh-q-list input:checked')).toHaveCount(2)
  await goto(page, 'benchmarks/blackbox/?case=41')
  await button(page, '追加挑战 6').click()
  await button(page, '极值策略 4').click()
  await link(page, '到题库配置 · 4 题').click()
  await expect(page.locator('.wh-ex-brief code')).toHaveText(['query', 'get_exam'])
  await expect(page.getByRole('button', { name: /^预览 Q/ })).toHaveCount(4)
  await button(page, '预览 Q0107').click()
  await expect(dialog).toContainText('题目专用工具')
  await expect(dialog).toContainText('get_exam')
  await page.keyboard.press('Escape')
  await page.reload()
  await expect(button(page, '预览 Q0107')).toBeVisible()
  expect(calls).toEqual([])
})

test('我的试验管理默认设置与配置库，题库采用新默认值且不把密钥写入配置', async ({ page }) => {
  const secret = 'test-secret-never-in-harness-config'
  await page.addInitScript((apiKey) => {
    if (!localStorage.getItem('llmbench-connections-v1'))
      localStorage.setItem(
        'llmbench-connections-v1',
        JSON.stringify([
          {
            name: '本机连接',
            base: location.origin + '/mock/v1',
            apiKey,
            options: { api: 'openai-chat', model: 'demo-model', stream: false },
          },
        ]),
      )
  }, secret)
  await goto(page, 'lab/?tab=settings')
  await button(page, '使用此连接').click()
  await expect(page.locator('.lab-setting-grid')).toContainText('demo-model')
  await button(page, '编辑默认配置').click()
  await page.getByRole('tab', { name: '系统提示词' }).click()
  await page.getByLabel('自定义系统提示词').fill('按题面格式作答。')
  await button(page, '应用设置').click()
  await expect(page.locator('.lab-setting-grid')).toContainText('按题面格式作答。')
  await button(page, '管理配置库').click()
  await page.getByLabel('Harness 配置名称').fill('本机预设')
  await button(page, '保存配置').click()
  const download = page.waitForEvent('download')
  await button(page, '导出配置').click()
  const json = readFileSync(await (await download).path(), 'utf8')
  expect(JSON.parse(json).name).toBe('本机预设')
  expect(json).not.toContain(secret)
  expect(json).not.toContain('demo-model')
  await page.reload()
  await expect(page.locator('.lab-config-row').filter({ hasText: '本机预设' })).toHaveCount(1)
  await expect(page.locator('.lab-setting-grid')).toContainText('按题面格式作答。')
  const defaults = await page.evaluate(() => localStorage.getItem('llmbench-harness-default-v3'))
  expect(defaults).toContain('按题面格式作答。')
  expect(defaults).not.toContain(secret)
  await goto(page, 'questions/?bank=all&pick=Q0001')
  await expect(page.locator('.wh-ex-plan')).toContainText('按题面格式作答。')
  await expect(page.locator('.wh-ex-plan')).toContainText('demo-model')
})
test('混合试题逐题发送，BlackBox 工具和答复不会带到下一题', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'llmbench-connections-v1',
      JSON.stringify([
        {
          name: '本机模拟',
          base: location.origin + '/mock/v1',
          apiKey: 'test-local-key',
          options: { api: 'openai-chat', model: 'fake', stream: false },
        },
      ]),
    )
  })
  const calls: Array<{ tools?: { function: { name: string } }[]; messages: unknown[] }> = []
  await page.route('**/mock/v1/chat/completions', (route) => {
    calls.push(route.request().postDataJSON())
    return route.fulfill({
      json: {
        choices: [
          {
            finish_reason: 'stop',
            message: {
              role: 'assistant',
              content: calls.length === 1 ? 'first-response-only' : '233168',
            },
          },
        ],
      },
    })
  })
  await goto(page, 'questions/?bank=all&pick=B41,Q0001')
  await button(page, '真实模型').click()
  await button(page, '配置模型连接').click()
  await page.getByLabel('复用本地预设').selectOption('本机模拟')
  await button(page, '应用设置').click()
  expect(calls).toHaveLength(0)
  await button(page, '开始测试').click()
  await expect(button(page, '比较成绩')).toBeEnabled()
  expect(calls).toHaveLength(2)
  const names = calls.map((request) => request.tools?.map((tool) => tool.function.name) ?? [])
  expect(names[0]).toEqual(expect.arrayContaining(['get_exam', 'query']))
  expect(names[1]).not.toContain('query')
  expect(names[1]).not.toContain('get_exam')
  expect(JSON.stringify(calls[0].messages)).toContain('get_exam')
  expect(JSON.stringify(calls[1].messages)).not.toContain('first-response-only')
  expect(JSON.stringify(calls[1].messages)).toContain('1000')
  expect(JSON.stringify(calls[1].messages)).not.toContain('233168')
})

test('离线批次在我的试验中可查找、刷新、导出并在另一浏览器导入和对比', async ({
  page,
  browser,
}) => {
  await goto(page, 'questions/?bank=all&pick=Q0001,Q0002')
  await page.getByPlaceholder('使用默认名称').fill('一组基础题')
  await button(page, '离线演示').click()
  await button(page, '开始测试').click()
  await expect(button(page, '比较成绩')).toBeEnabled()
  await page.getByRole('navigation').getByText('我的试验').click()
  const batch = page.locator('.lab-batch')
  await expect(batch).toContainText('一组基础题')
  await expect(batch).toContainText('2 / 2 题')
  await page.getByLabel('搜索测试批次').fill('Q0109')
  await expect(batch).toHaveCount(0)
  await page.getByLabel('搜索测试批次').fill('Q0002')
  await batch.click()
  await expect(page).toHaveURL(/lab\/\?batch=/)
  await page.reload()
  await button(page, '导出结果').click()
  const download = page.waitForEvent('download')
  await button(page, '下载 ZIP').click()
  const path = await (await download).path()
  await page.keyboard.press('Escape')
  await button(page, '比较成绩').click()
  await expect(page.locator('.wh-ex-matrix tbody')).toContainText('2/2')
  await page.reload()
  await expect(page.locator('.wh-ex-matrix tbody')).toContainText('2/2')
  const other = await browser.newPage()
  try {
    await goto(other, 'lab/')
    await link(other, '导入结果与对比').click()
    await button(other, '导入结果').click()
    await other
      .getByLabel('选择结果包')
      .setInputFiles({ name: 'test.zip', mimeType: 'application/zip', buffer: readFileSync(path) })
    await expect(other.getByText('新增 2', { exact: true })).toBeVisible()
    await button(other, '确认导入').click()
    await expect(other.getByText('已导入测试结果。')).toBeVisible()
    await link(other, '试验记录').click()
    await expect(other.locator('.lab-batch')).toContainText('已导入')
    await other.locator('.lab-batch').click()
    await button(other, '比较成绩').click()
    await expect(other.locator('.wh-ex-matrix tbody')).toContainText('2/2')
  } finally {
    await other.close()
  }
})

test('专项作品对比需要分别同意运行，刷新后恢复沙箱锁定', async ({ page }) => {
  await page.route('**/data/cast-infinity/runs/*.json', (route) =>
    route.fulfill({ json: { results: { default: { html: '<p>example</p>' } } } }),
  )
  for (const id of ['one', 'two']) {
    await goto(page, 'benchmarks/cast-infinity/')
    await page.getByText('并排对比').first().click()
    await page.getByText('导入我的作品').click()
    await page.locator('[type=file]').setInputFiles({
      name: id + '.html',
      mimeType: 'text/html',
      buffer: Buffer.from('<p>' + id + '</p>'),
    })
    await Promise.all([
      page.waitForURL(/cast-infinity\/\?local=/),
      page.getByText('导入并对比').click(),
    ])
    await expect(button(page, '运行本次预览').first()).toBeVisible()
  }
  await goto(page, 'lab/')
  await link(page, '对比专项记录').click()
  await expect(page.locator('.lab-table')).toContainText('文件大小')
  await expect(button(page, '运行本次预览')).toHaveCount(2)
  await expect(page.locator('iframe')).toHaveCount(0)
  await button(page, '运行本次预览').first().click()
  await expect(page.locator('iframe')).toHaveCount(1)
  await expect(page.locator('iframe')).toHaveAttribute('sandbox', 'allow-scripts')
  await page.reload()
  await expect(button(page, '运行本次预览')).toHaveCount(2)
  await expect(page.locator('iframe')).toHaveCount(0)
})
test('窄屏深色模式下可从新建试验选题、切换各个记录和管理页面', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await goto(page, './')
  await button(page, '切换明暗').click()
  await page.getByRole('navigation').getByText('我的试验').click()
  await button(page, '新建试验').click()
  await page.getByRole('button', { name: /从题库选题/ }).click()
  await expect(page.getByLabel('选择 Q0001')).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  async function checkWidth() {
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      page.url(),
    ).toBeLessThanOrEqual(320)
  }
  await checkWidth()
  await page.getByLabel('选择 Q0001').check()
  await button(page, '配置并测试').click()
  await expect(button(page, '预览首题提示词')).toBeVisible()
  await checkWidth()
  for (const [url, locator] of [
    ['leaderboard/', '.board-head'],
    ['lab/', '.lab-batches'],
    ['lab/?tab=compare', '.wh-ex-title'],
    ['lab/?tab=settings', '.lab-setting-grid'],
    ['lab/?tab=backup', '.wh-backup-layout'],
  ]) {
    await goto(page, url)
    await expect(page.locator(locator).first()).toBeVisible()
    await checkWidth()
  }
})
