import { structureIds, shortIds, withTag } from './structure-fixture'
import { test, expect, type Page } from '@playwright/test'
import { markdownToHast } from 'satteri'
import { strFromU8, unzipSync } from 'fflate'
import type { Catalog, ExternalRun } from '../src/lib/data'
const errors: string[] = []
test.beforeEach(async ({ page }) => {
  errors.length = 0
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.url())
  })
  page.on('request', (r) => {
    if (/^https?:/.test(r.url()) && new URL(r.url()).hostname !== '127.0.0.1') errors.push(r.url())
  })
})
test.afterEach(() => expect(errors).toEqual([]))
async function start(page: Page, path: string) {
  await page.goto(path)
  await page.locator('astro-island:not([ssr])').waitFor()
}
test('首页只列三项正式测试，趣味测试支持主题筛选、切换视图和搜索', async ({ page }) => {
  await start(page, './')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('正式测试')
  const cards = page.locator('a.fc-card')
  await expect(cards.locator('h2')).toHaveText(['Switch Maze', 'BlackBox', 'MRBench'])
  for (const slug of ['switchmaze', 'blackbox', 'mrbench']) {
    await expect(page.locator('a.fc-card[href$="/tests/' + slug + '/"]')).toHaveCount(1)
  }
  await expect(page.locator('a.fc-card[href$="/tests/mrbench/"]')).toContainText(
    structureIds.length + ' 道题',
  )
  await expect(page.locator('.benchmark')).toHaveCount(0)
  await page.getByRole('navigation').getByText('趣味测试').click()
  await expect(page).toHaveURL(/\/fun\/$/)
  await page.locator('astro-island:not([ssr])').waitFor()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('趣味测试')
  await expect(page.locator('.benchmark')).toHaveCount(5)
  for (const title of [
    /Poker Rogue · 求解器测试/,
    /Poker Rogue · 直接闯关/,
    /魔金永/,
    /听音复现/,
    /Switch · Run/,
  ]) {
    await expect(page.getByRole('heading', { level: 3, name: title })).toBeVisible()
  }
  await page.getByRole('button', { name: /空间智能/ }).click()
  await page.getByRole('button', { name: '列表视图' }).click()
  await expect(page.locator('.list .benchmark')).toHaveText([/魔金永/])
  const search = page.getByRole('searchbox', { name: '搜索评测' })
  await search.fill('趣味测试')
  await expect(page.locator('.list .benchmark')).toHaveText([/魔金永/])
  await search.fill('没有这项评测')
  await page.getByRole('button', { name: '清除筛选' }).click()
  await expect(page.locator('.benchmark')).toHaveCount(5)
  await page.getByRole('button', { name: '卡片视图' }).click()
  await page.locator('.grid .benchmark[href$="/switchrun/"]').click()
  await expect(page.locator('.crumb a')).toHaveText('趣味测试')
  await expect(page.locator('.crumb a')).toHaveAttribute('href', /\/fun\/$/)
})

test('排行榜只展示正式项目，分项目筛选保留公开成绩和答卷链接', async ({ page }) => {
  await start(page, 'models/')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('排行榜')
  const filter = page.getByRole('group', { name: '按正式测试筛选' })
  const projects = [
    ['switchmaze', 'Switch Maze'],
    ['blackbox', 'BlackBox'],
    ['mrbench-structures', 'MRBench'],
  ]
  await expect(filter.getByRole('button')).toHaveText([
    '综合榜',
    ...projects.map(([, name]) => name),
  ])
  const rows = page.locator('.modelrow')
  const total = await rows.count()
  const catalog: Catalog = JSON.parse(readFileSync('dist/data/catalog.json', 'utf8'))
  let selected = 0
  for (const [id, name] of projects) {
    const project = catalog.benchmarks.find((b) => b.id === id)!
    const runs = project.runs.filter((r) => !r.reference && !r.example && !r.local)
    await filter.getByRole('button', { name }).click()
    await expect(page.locator('.board-head h2')).toHaveText(name)
    await expect(page).toHaveURL(new RegExp('project=' + id + '$'))
    const links = page.locator('a.modelrow')
    const hrefs = await links.evaluateAll((list) => list.map((a) => a.getAttribute('href')))
    if (runs.length) expect(hrefs.length).toBeGreaterThan(0)
    expect(new Set(hrefs).size).toBe(hrefs.length)
    for (const href of hrefs) {
      const url = new URL(href!, page.url())
      expect(url.pathname.endsWith('/benchmarks/' + id + '/')).toBe(true)
      expect(runs.map((r) => r.id)).toContain(url.searchParams.get('run'))
    }
    const count = await rows.count()
    if (!count) await expect(page.locator('.board-zero')).toContainText('尚无公开成绩')
    selected += count
  }
  expect(selected).toBe(total)
  await filter.getByRole('button', { name: '综合榜' }).click()
  await expect(rows).toHaveCount(total)
  const replay = page.locator('a.modelrow').first()
  if (await replay.count()) {
    await replay.click()
    await expect(page.locator('.crumb a').first()).toHaveText('正式测试')
    await expect(page.locator('.crumb a').last()).toHaveText('题库')
  }
})

test('作品只在沙箱中执行，导入与重载要求手动预览', async ({ page }) => {
  // Keep this import test independent of the gallery's 3D renderers.
  const html = `<button onclick="this.textContent='继续'">暂停</button>`
  await page.route('**/data/cast-infinity/runs/*.json', (route) =>
    route.fulfill({ json: { results: { default: { html } } } }),
  )
  await start(page, 'benchmarks/cast-infinity/')
  const frame = page.locator('iframe').first().contentFrame()
  await frame.getByText('暂停').click()
  await expect(frame.getByText('继续')).toBeVisible()
  await page.getByText('并排对比').first().click()
  await page.getByText('导入我的作品').click()
  await page.locator('[type=file]').setInputFiles({
    name: 'demo.html',
    mimeType: 'text/html',
    buffer: Buffer.from('<b>导入成功</b>'),
  })
  await page.getByText('导入并对比').click()
  await page.getByText('运行本次预览').click()
  await expect(page.locator('iframe')).toHaveCount(2)
  await expect(frame.getByText('导入成功')).toBeVisible()
  await expect(page.locator('iframe').first()).toHaveAttribute('sandbox', 'allow-scripts')
  await page.reload()
  await expect(page.getByText('运行本次预览')).toBeVisible()
})
test('窄屏页面不越界', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 820 })
  for (const path of [
    './',
    'fun/',
    'models/',
    'lab/',
    'benchmarks/mrbench/',
    'benchmarks/mrbench-hard/',
    'benchmarks/poker-rogue/',
    'benchmarks/poker-challenge/',
    'benchmarks/cast-infinity/',
  ]) {
    await start(page, path)
    if (path.includes('mrbench')) await page.locator('.numbers, .stat').first().waitFor()
    if (path.includes('poker-rogue')) await page.getByRole('table', { name: '策略成绩' }).waitFor()
    if (path.includes('infinity')) {
      await page.locator('.work').first().waitFor()
      await page.getByText('展开完整提示词').click()
      await expect(page.locator('.prompt tbody tr')).toHaveCount(9)
    }
    expect(await page.evaluate(() => document.body.scrollWidth), path).toBeLessThanOrEqual(360)
  }
})

async function captureClipboard(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text: string) => {
          document.body.dataset.copied = text
        },
      },
    })
  })
  return () => page.locator('body').getAttribute('data-copied')
}

const refId = 'reference-chatgpt'

test('魔金永只复制题面，可预览和下载参考图', async ({ page }) => {
  await start(page, 'benchmarks/cast-infinity/')
  const clipboard = await captureClipboard(page)
  await page.getByRole('button', { name: '复制提示词' }).click()
  const original = readFileSync('../../content/benchmarks/cast-infinity/prompt.md', 'utf8').trim()
  expect(await clipboard()).toBe(original)
  expect(original).not.toMatch(/https?:|ChatGPT|DeepSeek/i)
  await expect(page.locator('.thumbnails img')).toHaveCount(3)
  await page.getByLabel('查看斜前方参考图').click()
  await expect(page.getByRole('dialog').getByText('下载原图')).toBeVisible()
  await page.keyboard.press('Escape')
  const download = page.waitForEvent('download')
  await page.getByText('下载全部图片').click()
  expect((await download).suggestedFilename()).toBe('cast-infinity-images.zip')
})

test('魔金永区分参考作品，展示评测来源，项目不计入排行榜', async ({ page }) => {
  await start(page, 'benchmarks/cast-infinity/')
  const reference = page.locator(`[data-run="${refId}"]`)
  await expect(reference.locator('.workHead h3')).toContainText('GPT-6.3-Astra (max)')
  await expect(reference).toContainText('参考实现')
  await expect(reference).toContainText('未使用本题提示词')
  await page.getByText('评测说明').click()
  await expect(page.getByRole('link', { name: /Huzzle/ })).toHaveAttribute(
    'href',
    'https://www.huzzle.eu/wp-content/uploads/2017/12/515117-Huzzle-Cast-Infinity-Oct-2017.pdf',
  )
  await expect(page.getByRole('link', { name: /哔哩哔哩/ })).toHaveAttribute(
    'href',
    'https://www.bilibili.com/video/BV1hv411i7fS',
  )
  await page.getByRole('navigation').getByText('排行榜').click()
  await expect(page.locator('.board-head')).toBeVisible()
  await expect(page.locator('.modelrow[href*="/cast-infinity/"]')).toHaveCount(0)
})

test('魔金永参考实现沙箱可切换「分层」视图', async ({ page }) => {
  await start(page, `benchmarks/cast-infinity/?run=${refId}`)
  const work = page.locator(`[data-run="${refId}"]`)
  const toggle = work.frameLocator('iframe').getByRole('button', { name: '分层', exact: true })
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
})

test('逐条查看和复制附加提示词，长文可滚动，保留原题和盲测行为', async ({ page }) => {
  const first = '请检查 **第 3 层**。\n\n<script>throw Error()</script>\n\n[链接](javascript:alert)'
  const second = '## 逆向验证\n\n' + '- 记录每一步的旋转方向和层移。\n'.repeat(80)
  await page.route(`**/data/cast-infinity/runs/${refId}.json`, (route) =>
    route.fulfill({
      json: {
        results: { default: { html: '<p>样例</p>' } },
        additional_prompts: [first, second].map((text, i) => ({
          title: i ? '验证' : undefined,
          text,
          tree: markdownToHast(text),
        })),
      },
    }),
  )
  await page.setViewportSize({ width: 360, height: 740 })
  await start(page, `benchmarks/cast-infinity/?run=${refId}`)
  const clipboard = await captureClipboard(page)
  const work = page.locator(`[data-run="${refId}"]`)
  const open = work.getByRole('button', { name: '附加提示词（2）' })
  await open.click()
  const dialog = page.getByRole('dialog', { name: /附加提示词/ })
  const body = dialog.locator('.reviewBody')
  await expect(body.locator('strong')).toHaveText('第 3 层')
  await expect(body.locator('script, a')).toHaveCount(0)
  await dialog.getByText('查看原文').click()
  expect(await body.textContent()).toBe(first)
  await dialog.getByText('复制原文').click()
  expect(await clipboard()).toBe(first)
  await dialog.getByText('查看排版').click()
  await dialog.getByLabel('选择附加提示词').selectOption({ label: '第 2 条 · 验证' })
  await expect(body.locator('h2')).toHaveText('逆向验证')
  expect(await body.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await dialog.getByText('复制原文').click()
  expect(await clipboard()).toBe(second)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '复制提示词' }).click()
  expect(await clipboard()).toBe(
    readFileSync('../../content/benchmarks/cast-infinity/prompt.md', 'utf8').trim(),
  )
  await page.getByText('并排对比').first().click()
  await expect(open).toBeVisible()
  await page.getByText('隐藏名称').click()
  await expect(open).toHaveCount(0)
})

test('按实验配置展示运行详情和 Markdown 评价，盲测隐藏数据', async ({ page }) => {
  const catalog: Catalog = JSON.parse(readFileSync('dist/data/catalog.json', 'utf8'))
  const run = catalog.benchmarks
    .find((b) => b.id === 'cast-infinity')!
    .runs.find((r): r is ExternalRun => r.protocol === 'external' && r.id === refId)!
  const review =
    '## 试玩要点\n\n- **层色**\n\n<script>throw Error()</script>\n\n[危险链接](javascript:alert)'
  await page.route(`**/data/cast-infinity/runs/${refId}.json`, (route) =>
    route.fulfill({
      json: {
        results: { default: { html: '<p>样例</p>' } },
        review,
        reviewTree: markdownToHast(review),
      },
    }),
  )
  await start(page, `benchmarks/cast-infinity/?run=${refId}`)
  const work = page.locator(`[data-run="${refId}"]`)
  await expect(work.getByRole('button', { name: /附加提示词/ })).toHaveCount(0)
  await expect(work).toContainText(run.name)
  const note = work.locator('.referenceNote')
  await expect(note.locator('.reviewBody h2').last()).toHaveText('试玩要点')
  await expect(note.locator('li strong').first()).toHaveText('层色')
  await expect(note.locator('script, a')).toHaveCount(0)
  await page.getByText('隐藏名称').click()
  await expect(page.locator('.works')).not.toContainText(run.name)
  await expect(work.locator('.referenceNote')).toHaveCount(0)
})
import { createServer } from 'node:http'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
const requests: Record<string, any>[] = []
let hold: ReturnType<typeof Promise.withResolvers<void>> | undefined
test.afterEach(() => {
  hold?.resolve()
  hold = undefined
})
const gateway = createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', 'http://127.0.0.1:4337')
  res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type')
  res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS')
  if (req.method === 'OPTIONS') {
    res.end()
    return
  }
  if (
    req.url !== '/v1/chat/completions' ||
    req.headers.authorization !== 'Bearer secret-browser-test'
  ) {
    res.writeHead(403)
    res.end()
    return
  }
  let raw = ''
  for await (const data of req) raw += data
  const body = JSON.parse(raw)
  requests.push(body)
  const call = body.tools && body.messages.length === 1
  const msg = call
    ? {
        reasoning_content: 'never-store-reasoning',
        tool_calls: [
          {
            index: 0,
            id: 'abc',
            type: 'function',
            function: { name: 'checkpoint', arguments: '{"answer":"ANSWER: A"}' },
          },
        ],
      }
    : {
        content: JSON.stringify(body.messages).includes('bends')
          ? JSON.stringify({
              count: 7,
              bends: 2,
              match: body.model === 'Gemini Helium' ? 'B' : 'C',
            })
          : 'ANSWER: B',
      }
  const finish_reason = call ? 'tool_calls' : 'stop'
  const usage = { prompt_tokens: 12, completion_tokens: 5 }
  if (body.model === 'held') await hold?.promise
  if (body.model === 'slow') await new Promise((done) => setTimeout(done, 350))
  if (body.stream) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.write(
      'data: ' + JSON.stringify({ choices: [{ delta: msg, finish_reason }], usage }) + '\n\n',
    )
    res.end('data: [DONE]\n\n')
  } else {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ choices: [{ message: msg, finish_reason }], usage }))
  }
})
let url = ''
test.beforeAll(async () => {
  gateway.listen(0, '127.0.0.1')
  await once(gateway, 'listening')
  const addr = gateway.address()
  if (!addr || typeof addr === 'string') throw Error()
  url = 'http://127.0.0.1:' + addr.port + '/v1'
})
test.afterAll(() => {
  gateway.closeAllConnections()
  gateway.close()
})
async function fill(page: Page, model = 'test') {
  await page.getByLabel('服务地址').fill(url)
  await page.getByLabel('API Key').fill('secret-browser-test')
  await page.getByLabel('模型 ID').fill(model)
  await page.getByLabel('思考档位').fill('high')
}
test('单题 Strict、无答案外泄、在 CLI 复算、模型间对比', async ({ page }) => {
  test.setTimeout(90000)
  requests.length = 0
  await start(page, './')
  await page.getByRole('searchbox', { name: '搜索正式题目' }).fill(structureIds[0])
  await page.locator('a[href$="/tests/mrbench/?case=' + structureIds[0] + '"]').click()
  await page.getByRole('link', { name: /专项工作台/ }).click()
  await page.locator('.numbers, .stat').first().waitFor()
  if (await page.locator('.stat').count()) await page.getByText('完整题库').click()
  await expect(page.locator('.numbers button')).toHaveCount(structureIds.length)
  await page.locator('.numbers button').first().click()
  await expect(page.locator('.objectView')).toHaveCount(5)
  await page.getByText('测试本题').click()
  await fill(page, 'kimi-k3.2-flash')
  await page.getByText('保存预设').click()
  await expect(page.getByLabel('本地预设').locator('option:checked')).toContainText(
    'Kimi-K3.2-Flash (high)',
  )
  await page.locator('dialog').getByText('开始测试').click()
  await expect(page.getByText('查看结果')).toBeVisible()
  expect(requests.length).toBe(1)
  const req = requests[0]
  expect(req.model).toBe('kimi-k3.2-flash')
  await expect(page.locator('.liveStats h3')).toHaveText(
    'Kimi-K3.2-Flash (high) · 综合三问 · 双视图',
  )
  expect(req.tools).toBeUndefined()
  expect(req.messages).toHaveLength(1)
  expect(req.messages[0].content[1].image_url.url).toMatch(/^data:image\/png;base64,/)
  expect(req.reasoning_effort).toBe('high')
  expect(req.messages[0].content[0].text).toEqual(
    JSON.parse(readFileSync('dist/data/mrbench-structures/questions.json', 'utf8'))[0].prompt,
  )
  const event = page.waitForEvent('download')
  await page.getByText('导出').click()
  const file = await (await event).path()
  const json = readFileSync(file, 'utf8')
  expect(json).not.toContain('secret-browser-test')
  expect(json).not.toContain(url)
  const output = execFileSync(process.execPath, [resolve('../cli/main.ts'), 'score', file], {
    encoding: 'utf8',
  })
  expect(output).toContain('"completed": 1')
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(
    'secret-browser-test',
  )
  await page.getByText('查看结果').click()
  await expect(page.locator('.stat').first()).toContainText('Kimi-K3.2-Flash (high)')
  if (await page.getByLabel('对比试验 2').count())
    await page.getByLabel('对比试验 2').selectOption({ label: '仅看本次' })
  await expect(page.locator('.stat')).toHaveCount(1)
  await page.getByText('逐题浏览').click()
  await page.getByText('测试本题').click()
  await expect(page.getByLabel('API Key')).toHaveValue('')
  await fill(page, 'Gemini Helium')
  await page.getByLabel('思考档位').fill('')
  await page.locator('dialog').getByText('开始测试').click()
  await page.getByText('查看结果').click()
  await expect(page.locator('.stat')).toHaveCount(2, { timeout: 15000 })
  await expect(page.locator('.buckets')).toBeVisible()
  await expect(page.locator('.buckets')).toContainText(
    '仅 Kimi-K3.2-Flash (high) · 综合三问 · 双视图 答对',
  )
  await expect(page.locator('.buckets')).toContainText('仅 Gemini-Helium · 综合三问 · 双视图 答对')
  await page.getByLabel('对比试验 2').selectOption({ label: '仅看本次' })
  await expect(page.locator('.stat')).toHaveCount(1)
  await page.reload()
  await expect(page.getByLabel('对比试验 2')).toHaveValue('-')
  await page.getByLabel('对比试验 2').selectOption({ index: 1 })
  await expect(page.locator('.stat')).toHaveCount(2)
})
test('流式 Checkpoint 续轮、导出、删除与重新导入', async ({ page }) => {
  requests.length = 0
  await start(page, 'benchmarks/mrbench/')
  await page.getByRole('button', { name: '模型测试' }).click()
  await fill(page)
  await page.getByLabel('评测协议').selectOption('checkpoint')
  await page.getByText('检测连接').click()
  await expect(page.getByText(/工具往返成功/)).toBeVisible()
  requests.length = 0
  await page.locator('dialog').getByText('开始测试').click()
  await expect(page.getByText('查看结果')).toBeVisible({ timeout: 15000 })
  expect(requests.length).toBe(structureIds.length * 2)
  expect(requests[1].messages[1].reasoning_content).toBe('never-store-reasoning')
  expect(requests[1].messages[2].tool_call_id).toBe('abc')
  expect(requests[1].messages[2].content).not.toContain('correct')
  const event = page.waitForEvent('download')
  await page.getByText('导出').click()
  const buffer = readFileSync(await (await event).path())
  expect(buffer.toString()).not.toContain('never-store-reasoning')
  await page.getByText('查看结果').click()
  await expect(page.locator('.budget')).toBeVisible()
  await page.getByText('逐题浏览').click()
  await page.getByText('回答与时间线').first().click()
  await expect(page.locator('.timeline')).toContainText('ANSWER: A')
  await page.keyboard.press('Escape')
  await page.getByRole('link', { name: '我的试验' }).click()
  await page.getByRole('button', { name: '详情' }).click()
  await page.getByText('删除', { exact: true }).click()
  await page.getByText('确认删除').click()
  await expect(page.locator('.record')).toHaveCount(0)
  await page
    .getByLabel('导入试验')
    .setInputFiles({ name: 'run.json', mimeType: 'application/json', buffer })
  await expect(page.locator('.record')).toHaveCount(1)
  await expect(page.getByText('已校验题库并重新评分。')).toBeVisible()
  await expect(page.locator('.record .name')).toHaveText('test (high) · 导入')
})
test('暂停派题、刷新和续跑不重问已完成题目', async ({ page }) => {
  requests.length = 0
  await start(page, 'benchmarks/mrbench/')
  await page.getByRole('button', { name: '模型测试' }).click()
  await fill(page, 'slow')
  await page.locator('dialog').getByText('开始测试').click()
  await page.getByText('暂停派题').click()
  await page.locator('dialog').getByRole('link', { name: '我的试验' }).click()
  await expect(page.locator('.record .pill')).toHaveText('已暂停')
  await page.reload()
  await page.getByText('继续', { exact: true }).click()
  await page.getByLabel('服务地址').fill(url)
  await page.getByLabel('API Key').fill('secret-browser-test')
  await page.getByText('继续运行').click()
  await expect(page.getByText('查看结果')).toBeVisible({ timeout: 15000 })
  expect(requests.length).toBe(structureIds.length)
})

import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
test('CLI 连接兼容网关，非流式结果可导入浏览器', async ({ page }, info) => {
  test.setTimeout(90000)
  requests.length = 0
  const file = info.outputPath('cli.json')
  await promisify(execFile)(
    process.execPath,
    [
      resolve('../cli/main.ts'),
      'run',
      'mrbench',
      '--model',
      'test-cli',
      '--base-url',
      url,
      '--suite',
      'combined-original',
      '--tag',
      '无闭环',
      '--protocol',
      'checkpoint',
      '--no-stream',
      '--out',
      file,
    ],
    { env: { ...process.env, OPENAI_API_KEY: 'secret-browser-test' } },
  )
  const str = readFileSync(file, 'utf8')
  expect(str).not.toContain('secret-browser-test')
  expect(str).not.toContain('never-store-reasoning')
  expect(requests).toHaveLength(withTag('无闭环').length * 2)
  expect(requests[0].stream).toBe(false)
  await start(page, 'lab/')
  await page.getByLabel('导入试验').setInputFiles(file)
  await page.locator('.record a').click()
  await expect(page.locator('.stat').first()).toContainText('test-cli')
  await expect(page.locator('.budget')).toBeVisible()
  await page.getByText('完整题库').click()
  await expect(page.locator('.numbers button')).toHaveCount(structureIds.length)
})

test('投影对照逐题预览，DSL 只发文本，合并组发送相同坐标和 PNG', async ({ page }) => {
  const prompts: string[] = []
  const root = 'dist/data/mrbench-structures/'
  const bank: { id: string; prompt: string; image?: string }[] = JSON.parse(
    readFileSync(root + 'questions.json', 'utf8'),
  )
  for (const mode of ['dsl', 'both']) {
    requests.length = 0
    await start(page, 'benchmarks/mrbench/')
    await page.getByLabel('预览输入').selectOption(mode)
    await expect(page.locator('.numbers button')).toHaveCount(structureIds.length)
    await page.locator('.numbers button').nth(2).click()
    await expect(page).toHaveURL(
      (url) => url.searchParams.get('case') === 'Q0111' && url.searchParams.get('input') === mode,
    )
    const selected = bank.find((q) => q.id === 'q0111-combined-' + mode)!
    await page.reload()
    await expect(page.getByLabel('预览输入')).toHaveValue(mode)
    await expect(page.locator('.numbers .active')).toContainText('Q0111')
    if (mode === 'dsl') {
      await expect(page.locator('.projection-grid img')).toHaveCount(10)
      await expect(page.locator('.projection-grid img').first()).toHaveJSProperty(
        'naturalWidth',
        256,
      )
    } else await expect(page.locator('.objectView')).toHaveCount(5)
    await page.getByText('测试本题').click()
    await fill(page)
    await page.getByRole('button', { name: '检测连接' }).click()
    await expect(
      page.getByText((mode === 'dsl' ? '文本' : '图片') + '请求已接受，连接正常。'),
    ).toBeVisible()
    await page.locator('dialog').getByText('开始测试').click()
    await expect(page.getByText('查看结果')).toBeVisible()
    expect(requests.length).toBe(2)
    for (const request of requests) {
      const input = request.messages[0].content
      if (mode === 'dsl') expect(typeof input).toBe('string')
      else expect(input[1].image_url.url).toMatch(/^data:image\/png;base64,/)
    }
    const content = requests[1].messages[0].content
    prompts.push(mode === 'dsl' ? content : content[0].text)
    expect(prompts.at(-1)).toBe(selected.prompt)
    if (mode === 'both')
      expect(content[1].image_url.url).toBe(
        'data:image/png;base64,' + readFileSync(root + selected.image, 'base64'),
      )
  }
  expect(prompts[0]).toBe(prompts[1])
  expect(prompts[0]).toContain('[TARGET 1]\nV 256 256\nP ')
  expect(prompts[0]).not.toContain('imageHash')
  await page.getByText('查看结果').click()
  await expect(page.getByText(/按同一道题配对，共 1 题/)).toBeVisible()
  await expect(page.locator('.stat')).toHaveCount(2)
  await page.getByText('逐题浏览').click()
  await expect(page.locator('.answergrid .answer')).toHaveCount(2)
})

async function startHeld(page: Page) {
  requests.length = 0
  hold = Promise.withResolvers<void>()
  await start(page, 'benchmarks/mrbench/')
  for (const id of structureIds.slice(0, 4)) await page.getByLabel('选择 ' + id).check()
  await page.getByRole('button', { name: '测试已选 4 题' }).click()
  await fill(page, 'held')
  await page.locator('dialog').getByText('开始测试').click()
  await expect.poll(() => requests.length).toBe(1)
}

test('跨标签页改名保留已完成成绩，运行中的进度写入也保留新名称', async ({ page, context }) => {
  await startHeld(page)
  const other = await context.newPage()
  await start(other, 'lab/')
  const detail = other.getByRole('button', { name: '详情' })
  await detail.click()
  await expect(other.locator('.liveStats')).toContainText('0 / 4 题')
  const rename = async (name: string) => {
    await other.getByLabel('试验名称').fill(name)
    await other.getByRole('button', { name: '保存名称' }).click()
    await expect(other.locator('.record .name')).toHaveText(name)
  }
  await rename('运行时改名')
  await detail.click()
  await other.getByLabel('试验名称').fill('最终名称')
  hold!.resolve()
  await expect(page.getByText('查看结果')).toBeVisible()
  await expect(other.locator('.record .name')).toHaveText('运行时改名')
  await expect(other.locator('.liveStats')).toContainText('4 / 4 题')
  await rename('最终名称')
  await other.reload()
  await detail.click()
  await expect(other.locator('.liveStats')).toContainText('4 / 4 题')
  await expect(other.getByLabel('试验名称')).toHaveValue('最终名称')
})

test('另一个标签页删除实验后，在途请求不会重建记录或继续派题', async ({ page, context }) => {
  await startHeld(page)
  const other = await context.newPage()
  await start(other, 'lab/')
  await other.getByRole('button', { name: '详情' }).click()
  await other.getByRole('button', { name: '删除', exact: true }).click()
  await other.getByRole('button', { name: '确认删除' }).click()
  await expect(other.locator('.record')).toHaveCount(0)
  hold!.resolve()
  await expect(page.locator('dialog')).toContainText('其他页面更新或删除')
  await other.reload()
  await expect(other.getByText('暂无专项记录')).toBeVisible()
  expect(requests).toHaveLength(1)
})

async function backupPanel(page: Page) {
  await start(page, 'lab/?tab=backup')
  await expect(page.locator('.wh-backup-layout')).toBeVisible()
}
async function pickBackup(page: Page, buffer: Buffer, zip = true) {
  await page.locator('.wh-drop input[type=file]').setInputFiles({
    name: zip ? 'backup.zip' : 'record.json',
    mimeType: zip ? 'application/zip' : 'application/json',
    buffer,
  })
}
async function mergeBackup(page: Page, strategy = 'keep_newer') {
  await page.getByLabel('冲突策略').selectOption(strategy)
  await page.getByRole('button', { name: /确认执行合并/ }).click()
  await expect(page.locator('.wh-alert.info')).toContainText('合并完成')
}

test('合并前拒绝不兼容的实验，已有坏记录隔离后仍可打开实验列表和下载原件', async ({ page }) => {
  const raw = { id: 'old-run', name: '旧实验', created: 1700000000000 }
  await backupPanel(page)
  for (const record of [raw, { ...raw, kind: 'live', experiment: { id: raw.id }, scored: {} }]) {
    await pickBackup(page, Buffer.from(JSON.stringify(record)), false)
    await expect(page.locator('.wh-backup-layout [role=alert]')).toContainText('无法导入试验')
    await expect(page.locator('.wh-merge-preview')).toHaveCount(0)
  }
  await page.evaluate(
    (row) =>
      new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('llmbench')
        req.onsuccess = () => {
          const tx = req.result.transaction('records', 'readwrite')
          tx.objectStore('records').add(row)
          tx.oncomplete = () => {
            req.result.close()
            resolve()
          }
          tx.onerror = () => reject(tx.error)
        }
        req.onerror = () => reject(req.error)
      }),
    raw,
  )
  await start(page, 'lab/')
  await expect(page.getByText(/已隔离 1 条/)).toBeVisible()
  await expect(page.locator('.record')).toHaveCount(0)
  const download = page.waitForEvent('download')
  await page.getByText('下载原始记录').click()
  expect(JSON.parse(readFileSync(await (await download).path(), 'utf8'))).toEqual(raw)
  page.once('dialog', (d) => d.accept())
  await page.getByText('删除隔离记录').click()
  await expect(page.getByText(/已隔离 1 条/)).toHaveCount(0)
  await page.reload()
  await expect(page.getByText('暂无专项记录')).toBeVisible()
  await expect(page.getByText('删除隔离记录')).toHaveCount(0)
})

test('整库备份按最近进度合并，保留两份的副本可续跑，单条 JSON 可重新评分', async ({
  page,
  browser,
}) => {
  const snapshot = async (done: number) => {
    await page.getByText('暂停派题').click()
    hold!.resolve()
    await page.locator('dialog').getByRole('link', { name: '我的试验' }).click()
    await expect(page.locator('.record .pill')).toHaveText('已暂停')
    await expect(page.locator('.record')).toContainText(done + ' / 4 题')
    await backupPanel(page)
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: /导出整库备份/ }).click()
    return readFileSync(await (await download).path())
  }
  const resume = async (p: Page, which: string) => {
    await p
      .locator('.record')
      .filter({ hasText: which })
      .getByRole('button', { name: '继续', exact: true })
      .click()
    await p.getByLabel('服务地址').fill(url)
    await p.getByLabel('API Key').fill('secret-browser-test')
    await p.getByText('继续运行').click()
  }
  await startHeld(page)
  const first = await snapshot(1)
  await start(page, 'lab/')
  hold = Promise.withResolvers<void>()
  await resume(page, '1 / 4 题')
  await expect.poll(() => requests.length).toBe(2)
  const second = await snapshot(2)
  const files = unzipSync(first)
  const { entries } = JSON.parse(strFromU8(files['manifest.json']))
  const legacy = JSON.parse(strFromU8(files[entries[0].file]))
  delete legacy.updated
  // A corrupt entry invalidates the entire preview, including its valid siblings.
  await pickBackup(page, Buffer.from(JSON.stringify([legacy, { id: 'broken' }])), false)
  await expect(page.locator('.wh-backup-layout [role=alert]')).toContainText('无法导入试验')
  await expect(page.locator('.wh-merge-preview')).toHaveCount(0)
  await pickBackup(page, Buffer.from(JSON.stringify(legacy)), false)
  await expect(page.locator('.wh-merge-preview')).toContainText(/本地 2\/4 题.*导入 1\/4 题/)
  const confirm = page.getByRole('button', { name: /确认执行合并/ })
  await expect(confirm).toBeDisabled()
  // A manual conflict decision still cannot overwrite changes made after preview.
  const other = await page.context().newPage()
  await start(other, 'lab/')
  await other.getByRole('button', { name: '详情' }).click()
  await other.getByLabel('试验名称').fill('预览后改名')
  await other.getByRole('button', { name: '保存名称' }).click()
  await expect(other.locator('.record .name')).toHaveText('预览后改名')
  await page.getByLabel('冲突策略').selectOption('overwrite')
  await confirm.click()
  await expect(page.locator('.wh-backup-layout [role=alert]')).toContainText('预览后试验已变化')
  await other.reload()
  await expect(other.locator('.record')).toContainText('2 / 4 题')
  await expect(other.locator('.record .name')).toHaveText('预览后改名')
  await other.close()
  const fresh = await browser.newPage()
  try {
    for (const [file, strategy, status] of [
      [first, 'keep_newer', '新增 1'],
      [second, 'keep_newer', '冲突 1'],
      [second, 'keep_newer', '完全一致 1'],
      [first, 'keep_both', '冲突 1'],
    ] as const) {
      await backupPanel(fresh)
      await pickBackup(fresh, file)
      await expect(fresh.locator('.wh-merge-preview')).toContainText(status)
      await mergeBackup(fresh, strategy)
    }
    await start(fresh, 'lab/')
    await expect(fresh.locator('.record')).toHaveCount(2)
    await expect(fresh.locator('.record').filter({ hasText: '合并副本' })).toContainText('1 / 4 题')
    await resume(fresh, '合并副本')
    await expect(fresh.getByText('查看结果')).toBeVisible()
    expect(requests).toHaveLength(5)
    const download = fresh.waitForEvent('download')
    await fresh.locator('dialog').getByText('导出').click()
    const single = readFileSync(await (await download).path())
    await start(fresh, 'lab/')
    await expect(fresh.locator('.record').filter({ hasText: '2 / 4 题' })).toHaveCount(1)
    await backupPanel(page)
    await pickBackup(page, single, false)
    await mergeBackup(page)
    await start(page, 'lab/')
    await expect(page.locator('.record').filter({ hasText: '导入' })).toContainText('已完成')
  } finally {
    await fresh.close()
  }
})

test('投影组合题的组别与题号可刷新和分享，旧链接反查题组，失效题号给出提示', async ({ page }) => {
  const path = 'benchmarks/mrbench-projection/?bank=1'
  await start(page, path)
  const suite = page.getByLabel('浏览题组')
  await suite.selectOption('both')
  await page.locator('.numbers button').nth(9).click()
  await expect(page).toHaveURL(
    (url) => url.searchParams.get('suite') === 'both' && url.searchParams.has('case'),
  )
  const id = new URL(page.url()).searchParams.get('case')!
  await page.reload()
  await expect(suite).toHaveValue('both')
  await expect(page.locator('.numbers .active')).toHaveText('10')
  for (const suffix of ['&case=' + id, '&suite=png&case=' + id]) {
    await start(page, path + suffix)
    await expect(suite).toHaveValue('both')
    await expect(page.locator('.numbers .active')).toHaveText('10')
    await expect(page).toHaveURL(
      (url) => url.searchParams.get('suite') === 'both' && url.searchParams.get('case') === id,
    )
  }
  await suite.selectOption('png')
  const clean = (url: URL) =>
    url.searchParams.get('suite') === 'png' && !url.searchParams.has('case')
  await expect(page).toHaveURL(clean)
  await page.reload()
  await expect(suite).toHaveValue('png')
  await start(page, path + '&suite=png&case=missing')
  await expect(page.getByText(/链接中的题目不在当前范围/)).toBeVisible()
  await expect(page.locator('.numbers .active')).toHaveText('01')
  await expect(page).toHaveURL(clean)
})

test('听音复现从新建试验进入在线试听，仅手工评测接受 HTML 作品', async ({ page }) => {
  await start(page, 'lab/')
  await page.getByRole('button', { name: '新建试验' }).click()
  const dialog = page.getByRole('dialog')
  const ear = dialog.getByRole('button', { name: /听音复现/ })
  await expect(ear).toContainText('在线试听')
  await expect(dialog.getByRole('button', { name: /导入本地 HTML 作品/ })).toHaveCount(1)
  await expect(dialog.getByRole('button', { name: /导入本地 HTML 作品/ })).toContainText('魔金永')
  await ear.click()
  await expect(page).toHaveURL(/benchmarks\/strudel-ear\//)
  await expect(page.getByText('曲目列表')).toBeVisible()
  await expect(page.locator('input[accept*="html"]')).toHaveCount(0)
})

test('空间推理跨标签保留手动勾选，不同输入按同一结构配对并分别保存', async ({ page }) => {
  requests.length = 0
  await start(page, 'benchmarks/mrbench/')
  await expect(page.locator('.numbers button')).toHaveCount(structureIds.length)
  await page.getByLabel('标签', { exact: true }).selectOption('短结构')
  await page.getByLabel('选择 Q0109', { exact: true }).check()
  await page.getByLabel('标签', { exact: true }).selectOption('长结构')
  await page.getByLabel('难度', { exact: true }).selectOption('5')
  await page.getByLabel('选择 Q0116', { exact: true }).check()
  await page.getByRole('button', { name: '查看已选 (2)' }).click()
  await expect(page.getByLabel('状态', { exact: true })).toHaveValue('picked')
  await expect(page.getByLabel('标签', { exact: true })).toHaveValue('')
  await expect(page.getByLabel('难度', { exact: true })).toHaveValue('')
  await expect(page.locator('.numbers button')).toHaveCount(2)
  await page.locator('.numbers button').last().click()
  await expect(page.locator('.question h3')).toContainText('Q0116 分级悬臂')
  await expect(page.locator('.objectView')).toHaveCount(5)
  await page.getByRole('button', { name: '测试已选 2 题' }).click()
  await expect(page.getByLabel('双视图', { exact: true })).toBeChecked()
  await page.getByLabel('投影坐标 DSL').check()
  await expect(page.locator('.modelFooter')).toContainText('4 题次')
  await fill(page)
  await page.locator('dialog').getByText('开始测试').click()
  await expect(page.getByText('查看结果')).toBeVisible({ timeout: 15000 })
  expect(requests).toHaveLength(4)
  const bank = JSON.parse(readFileSync('dist/data/mrbench-structures/questions.json', 'utf8'))
  for (const [i, id] of ['q0109', 'q0116', 'q0109-combined-dsl', 'q0116-combined-dsl'].entries()) {
    const q = bank.find((v: { id: string }) => v.id === id)
    const content = requests[i].messages[0].content
    expect(i >= 2 ? content : content[0].text).toEqual(q.prompt)
    expect(JSON.stringify(requests[i])).not.toMatch(
      /"edits"|"blocks"|"differences"|"fields"|"pose"/,
    )
  }
  await page.reload()
  await expect(page.locator('.question h3')).toContainText('Q0116 分级悬臂')
  await page.getByRole('button', { name: '成绩与比较' }).click()
  await expect(page.locator('.spatial-record')).toHaveCount(2)
  const compare = page.locator('.spatial-entry input')
  await compare.first().check()
  await compare.last().check()
  await expect(page.getByRole('table', { name: '共同题目成绩' }).locator('tbody tr')).toHaveText([
    /Q0109/,
    /Q0116/,
  ])
  await page.locator('.spatial-record').first().click()
  await expect(page.locator('.stat').first()).toBeVisible()
  await page.getByRole('navigation').getByText('我的试验').click()
  await page.getByRole('link', { name: '对比专项记录' }).click()
  await expect(page.locator('.lab-table').first()).toContainText('共同题目正确率')
  await expect(page.locator('.lab-table').last().locator('tbody tr th')).toHaveText(['Q0109', 'Q0116'])
})

test('新建试验只有一个 MRBench，范围、问题和输入形式可独立选择', async ({ page }) => {
  requests.length = 0
  await start(page, 'lab/')
  await page.getByRole('button', { name: '新建试验' }).click()
  const entries = page.getByRole('dialog').getByRole('button', { name: /MRBench/ })
  await expect(entries).toHaveCount(1)
  await entries.click()
  const scope = page.getByLabel('测试范围')
  await scope.selectOption('spatial-all')
  for (const name of ['投影线稿 PNG', '投影坐标 DSL', '线稿 + 坐标'])
    await page.getByLabel(name, { exact: true }).check()
  await expect(page.locator('.modelFooter')).toContainText(structureIds.length * 4 + ' 题次')
  await scope.selectOption('tag-短结构')
  await expect(page.locator('.modelFooter')).toContainText(shortIds.length * 4 + ' 题次')
  for (const name of ['双视图', '投影线稿 PNG', '投影坐标 DSL', '线稿 + 坐标'])
    await page.getByLabel(name, { exact: true }).uncheck()
  await expect(page.getByRole('button', { name: '开始测试' })).toBeDisabled()
  await page.getByLabel('投影坐标 DSL').check()
  await page.getByLabel('作答方式').selectOption('reconstruct')
  await expect(page.locator('.modelFooter')).toContainText(shortIds.length + ' 道题')
  await page.getByRole('button', { name: '手动勾选题目' }).click()
  const choices = page.getByRole('group', { name: '手动勾选结构题' })
  await choices.getByLabel(/全选当前/).check()
  await page.getByRole('button', { name: '清空勾选' }).click()
  await expect(choices.getByLabel(/Q0109/)).not.toBeChecked()
  await choices.getByLabel(/Q0113/).check()
  await scope.selectOption('tag-长结构')
  await expect(page.locator('.modelFooter')).toContainText('1 道题')
  await choices.getByLabel(/Q0117/).check()
  await scope.selectOption('tag-短结构')
  await expect(page.locator('.modelPick')).toContainText('Q0113、Q0117')
  await expect(page.locator('.modelFooter')).toContainText('2 道题')
  await expect(page.getByLabel('投影坐标 DSL')).toBeChecked()
  await fill(page)
  await page.getByRole('button', { name: '开始测试' }).click()
  await expect(page.getByText('查看结果')).toBeVisible({ timeout: 15000 })
  const bank = JSON.parse(readFileSync('dist/data/mrbench-structures/questions.json', 'utf8'))
  expect(requests.map((request) => request.messages[0].content).sort()).toEqual(
    ['q0113', 'q0117']
      .map((id) => bank.find((q: { id: string }) => q.id === id + '-reconstruct-dsl').prompt)
      .sort(),
  )
})

test('正式 MRBench 单题只发送选中的输入变体并独立记录成绩', async ({ page }) => {
  requests.length = 0
  const code = structureIds[0]
  await start(page, 'tests/mrbench/?case=' + code)
  await page.getByLabel('选择输入').selectOption('dsl')
  await page.getByRole('button', { name: '测试本题' }).click()
  await fill(page, 'mr-prototype')
  const dialog = page.getByRole('dialog')
  await dialog.getByText('开始测试', { exact: true }).click()
  await expect(dialog.getByText('查看结果')).toBeVisible()
  const bank = JSON.parse(readFileSync('dist/data/mrbench-structures/questions.json', 'utf8'))
  const variant = bank.find((q: { id: string }) => q.id === code.toLowerCase() + '-combined-dsl')
  expect(requests).toHaveLength(1)
  expect(requests[0].messages).toEqual([{ role: 'user', content: variant.prompt }])
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '测试记录', exact: true }).click()
  await expect(page.locator('.fc-record')).toHaveCount(1)
  await page.getByRole('button', { name: '题目', exact: true }).click()
  await page.getByLabel('选择输入').selectOption('original')
  await page.getByRole('button', { name: '测试记录', exact: true }).click()
  await expect(page.locator('.fc-record-empty')).toBeVisible()
})
