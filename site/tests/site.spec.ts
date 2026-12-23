import { test, expect, type Page } from '@playwright/test'
import { markdownToHast } from 'satteri'
import type { Catalog, ExternalRun, Work } from '../src/lib/data'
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
test('首页按评测定位分区，支持跨区筛选、切换视图和搜索', async ({ page }) => {
  await start(page, './')
  const formal = page.getByRole('region', { name: '正式评测' })
  const fun = page.getByRole('region', { name: '趣味评测' })
  await expect(formal.getByRole('heading', { level: 3 })).toHaveText([
    /SwitchRun/,
    /BlackBox/,
    /MRBench/,
  ])
  await expect(fun.getByRole('heading', { level: 3 })).toHaveText([/Poker Rogue/, /魔金永/])
  await page.getByRole('button', { name: /空间智能/ }).click()
  await page.getByRole('button', { name: '列表视图' }).click()
  await expect(formal.locator('.list .benchmark')).toHaveText([/心理旋转/])
  await expect(fun.locator('.list .benchmark')).toHaveText([/魔金永/])
  const search = page.getByRole('searchbox', { name: '搜索评测' })
  await search.fill('正式评测')
  await expect(formal.locator('.benchmark')).toHaveCount(1)
  await expect(fun).toHaveCount(0)
  await search.fill('没有这项评测')
  await page.getByRole('button', { name: '清除筛选' }).click()
  await expect(page.locator('.benchmark')).toHaveCount(5)
  await page.getByRole('button', { name: '卡片视图' }).click()
  await formal.getByRole('link', { name: /SwitchRun/ }).click()
  await expect(page.locator('.crumb .pill')).toHaveText('正式评测')
})

test('模型页按评测分类筛选公开实验，详情显示对应分类', async ({ page }) => {
  await start(page, 'models/')
  const filter = page.getByRole('group', { name: '按评测分类筛选' })
  const rows = page.locator('.modelrow')
  const total = await rows.count()
  const catalog: Catalog = JSON.parse(readFileSync('dist/data/catalog.json', 'utf8'))
  for (const [category, name] of [['formal', /正式评测/], ['fun', /趣味评测/]] as const) {
    await filter.getByRole('button', { name }).click()
    for (const b of catalog.benchmarks) {
      const count = b.category === category ? b.runs.filter((r) => !r.reference && !r.example).length : 0
      await expect(page.locator(`.modelrow[href*="/${b.id}/"]`)).toHaveCount(count)
    }
  }
  await filter.getByRole('button', { name: /全部/ }).click()
  await expect(rows).toHaveCount(total)
  await page.locator('.modelrow[href*="/poker-rogue/"]').first().click()
  await expect(page.locator('.crumb .pill')).toHaveText('趣味评测')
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
  await expect(page.locator('iframe')).toHaveCount(2)
  await page.getByText('导入我的作品').click()
  await page
    .locator('[type=file]')
    .setInputFiles({ name: 'demo.html', mimeType: 'text/html', buffer: Buffer.from('<b>导入成功</b>') })
  await page.getByText('导入并对比').click()
  await page.getByText('运行本次预览').click()
  await expect(frame.getByText('导入成功')).toBeVisible()
  await expect(page.locator('iframe').first()).toHaveAttribute('sandbox', 'allow-scripts')
  await page.reload()
  await expect(page.getByText('运行本次预览')).toBeVisible()
})
test('窄屏页面不越界', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 820 })
  for (const path of [
    './',
    'models/',
    'lab/',
    'benchmarks/mrbench/',
    'benchmarks/poker-rogue/',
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

const deepseekId = 'deepseek-v4.1-flash-1214-high-dsh'
const kimiId = 'kimi-k3.1-pro-high-kimi-code'

test('魔金永只复制题面，可预览和下载参考图', async ({ page }) => {
  await start(page, 'benchmarks/cast-infinity/')
  const clipboard = await captureClipboard(page)
  await page.getByRole('button', { name: '复制提示词' }).click()
  const original = readFileSync('../content/benchmarks/cast-infinity/prompt.md', 'utf8').trim()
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

test('魔金永区分参评与参考作品，展示评测来源', async ({ page }) => {
  await start(page, 'benchmarks/cast-infinity/')
  const submission = page.locator(`[data-run="${deepseekId}"]`)
  const reference = page.locator('[data-run="reference-chatgpt"]')
  await expect(submission.locator('.workHead h3')).toContainText('DeepSeek-V4.1-Flash-1214 (high)')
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
  await page.getByRole('navigation').getByText('模型').click()
  const results = page.locator('.modelrow[href*="/cast-infinity/"]')
  await expect(results.and(page.locator(`[href$="?run=${deepseekId}"]`))).toBeVisible()
  await expect(results.and(page.locator(`[href$="?run=${kimiId}"]`))).toContainText(
    'Kimi-K3.1-Pro (high)',
  )
  await expect(results.and(page.locator('[href$="?run=reference-chatgpt"]'))).toHaveCount(0)
})

// Open each 3D work first so the interaction doesn't depend on scrolling past other lazy iframes.
for (const [run, name] of [
  [deepseekId, '层色'],
  ['reference-chatgpt', '分层'],
]) {
  test(`魔金永沙箱可切换「${name}」视图`, async ({ page }) => {
    await start(page, `benchmarks/cast-infinity/?run=${run}`)
    const work = page.locator(`[data-run="${run}"]`)
    const toggle = work.frameLocator('iframe').getByRole('button', { name, exact: true })
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  })
}

test('魔金永的 MiniMax 作品在画廊和放大预览中都能完成首帧绘制', async ({ page }) => {
  await start(page, 'benchmarks/cast-infinity/?run=minimax-m4-high-dsh')
  const work = page.locator('[data-run="minimax-m4-high-dsh"]')
  const preview = work.locator('iframe')
  await preview.scrollIntoViewIfNeeded()
  // The readout is populated only after the first canvas draw succeeds.
  await expect(preview.contentFrame().locator('#readout')).toContainText('重叠区')
  await work.getByRole('button', { name: '放大作品' }).click()
  const large = page.getByRole('dialog').frameLocator('iframe')
  await expect(large.locator('#readout')).toContainText('重叠区')
  await expect(large.locator('#layerMap')).toHaveAttribute('width', /^[1-9]\d*$/)
})

test('带版本号的 Kimi 作品可直接定位，评价和单条附加提示词分开查看', async ({ page }) => {
  const data: Work = JSON.parse(readFileSync(`dist/data/cast-infinity/runs/${kimiId}.json`, 'utf8'))
  const prompt = data.additional_prompts![0]
  await start(page, `benchmarks/cast-infinity/?run=${kimiId}`)
  const work = page.locator('.work').first()
  await expect(work).toHaveAttribute('data-run', kimiId)
  await expect(work).toContainText('Kimi-K3.1-Pro (high)')
  const dialog = page.getByRole('dialog')
  await work.getByText('详细评价').click()
  await expect(dialog.locator('.reviewBody h2').first()).toBeVisible()
  await page.keyboard.press('Escape')
  await work.getByText('附加提示词（1）').click()
  await expect(dialog.locator('h3')).toHaveText(prompt.title || '第 1 条')
  await dialog.getByText('查看原文').click()
  expect(await dialog.locator('.reviewBody').textContent()).toBe(prompt.text)
})

test('逐条查看和复制附加提示词，长文可滚动，保留原题和盲测行为', async ({ page }) => {
  const first = '请检查 **第 3 层**。\n\n<script>throw Error()</script>\n\n[链接](javascript:alert)'
  const second = '## 逆向验证\n\n' + '- 记录每一步的旋转方向和层移。\n'.repeat(80)
  await page.route(`**/data/cast-infinity/runs/${deepseekId}.json`, (route) =>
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
  await start(page, `benchmarks/cast-infinity/?run=${deepseekId}`)
  const clipboard = await captureClipboard(page)
  const work = page.locator(`[data-run="${deepseekId}"]`)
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
    readFileSync('../content/benchmarks/cast-infinity/prompt.md', 'utf8').trim(),
  )
  await page.getByText('并排对比').first().click()
  await expect(open).toBeVisible()
  await page.getByText('隐藏名称').click()
  await expect(open).toHaveCount(0)
})

test('按实验配置展示运行详情、用量和 Markdown 评价，盲测隐藏数据', async ({ page }) => {
  const catalog: Catalog = JSON.parse(readFileSync('dist/data/catalog.json', 'utf8'))
  const run = catalog.benchmarks
    .find((b) => b.id === 'cast-infinity')!
    .runs.find((r): r is ExternalRun => r.protocol === 'external' && r.id === deepseekId)!
  const review =
    '## 试玩要点\n\n- **层色**\n\n<script>throw Error()</script>\n\n[危险链接](javascript:alert)'
  await page.route(`**/data/cast-infinity/runs/${deepseekId}.json`, (route) =>
    route.fulfill({
      json: {
        results: { default: { html: '<p>样例</p>' } },
        review,
        reviewTree: markdownToHast(review),
      },
    }),
  )
  await start(page, `benchmarks/cast-infinity/?run=${deepseekId}`)
  const work = page.locator(`[data-run="${deepseekId}"]`)
  await expect(work.getByRole('button', { name: /附加提示词/ })).toHaveCount(0)
  await expect(work).toContainText(run.name)
  if (run.tool) await expect(work).toContainText(run.tool)
  if (run.effort) await expect(work).toContainText(run.effort)
  const metrics = work.locator('.workMetrics')
  const u = run.usage
  if (u?.total_tokens != null)
    await expect(metrics).toContainText(u.total_tokens.toLocaleString('zh-CN') + ' Token')
  if (u?.cached_input_tokens != null && u.total_tokens != null)
    await expect(metrics).toContainText('含缓存')
  if (run.execution?.turns != null)
    await expect(metrics).toContainText(run.execution.turns.toLocaleString('zh-CN') + ' 轮')
  if (u?.cost_usd == null) await expect(metrics).not.toContainText('$')
  else await expect(metrics).toContainText('$')
  await work.getByText('运行详情').click()
  const dialog = page.getByRole('dialog')
  for (const [field, value] of [
    [u?.cached_input_tokens == null ? '输入 Token' : '未命中输入 Token', u?.input_tokens],
    ['缓存命中 Token', u?.cached_input_tokens],
    ['输出 Token', u?.output_tokens],
    [u?.cached_input_tokens == null ? '总 Token' : '总 Token（含缓存）', u?.total_tokens],
    ['人工干预次数', run.execution?.human_interventions],
  ] as const) {
    const label = dialog.getByText(field, { exact: true })
    if (value == null) await expect(label).toHaveCount(0)
    else
      await expect(label.locator('xpath=following-sibling::dd[1]')).toHaveText(
        value.toLocaleString('zh-CN'),
      )
  }
  if (u?.cost_usd == null) await expect(dialog).not.toContainText('费用')
  if (u?.note) await expect(dialog).toContainText(u.note)
  await page.keyboard.press('Escape')
  await work.getByText('详细评价').click()
  await expect(dialog.locator('.reviewBody h2').last()).toHaveText('试玩要点')
  await expect(dialog.locator('li strong').first()).toHaveText('层色')
  await expect(dialog.locator('script, a')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.getByText('隐藏名称').click()
  await expect(page.locator('.works')).not.toContainText('DeepSeek')
  await expect(page.locator('.workMetrics')).toHaveCount(0)
  await expect(page.getByText('运行详情')).toHaveCount(0)
  await expect(page.getByText('详细评价')).toHaveCount(0)
})
import { createServer } from 'node:http'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
const requests: Record<string, any>[] = []
const gateway = createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', 'http://127.0.0.1:4337')
  res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type')
  res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS')
  if (req.method === 'OPTIONS') {
    res.end()
    return
  }
  if (req.url !== '/v1/chat/completions' || req.headers.authorization !== 'Bearer secret-browser-test') {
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
    : { content: 'ANSWER: B' }
  const finish_reason = call ? 'tool_calls' : 'stop'
  const usage = { prompt_tokens: 12, completion_tokens: 5 }
  if (body.model === 'slow') await new Promise((done) => setTimeout(done, 350))
  if (body.stream) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.write('data: ' + JSON.stringify({ choices: [{ delta: msg, finish_reason }], usage }) + '\n\n')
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
  requests.length = 0
  await start(page, './')
  await page.getByRole('searchbox').fill('心理')
  await page.locator('.benchmark[href$="/mrbench/"]').click()
  await page.locator('.numbers, .stat').first().waitFor()
  if (await page.locator('.stat').count()) await page.getByText('完整题库').click()
  await expect(page.locator('.numbers button')).toHaveCount(48)
  await page.locator('.numbers button').nth(9).click()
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
  await expect(page.locator('.liveStats h3')).toHaveText('Kimi-K3.2-Flash (high) · 所选题目')
  expect(req.tools).toBeUndefined()
  expect(req.messages).toHaveLength(1)
  expect(req.messages[0].content[1].image_url.url).toMatch(/^data:image\/png;base64,/)
  expect(req.reasoning_effort).toBe('high')
  expect(req.messages[0].content[0].text).toEqual(
    JSON.parse(readFileSync('dist/data/mrbench/questions.json', 'utf8'))[9].prompt,
  )
  const event = page.waitForEvent('download')
  await page.getByText('导出').click()
  const file = await (await event).path()
  const json = readFileSync(file, 'utf8')
  expect(json).not.toContain('secret-browser-test')
  expect(json).not.toContain(url)
  const output = execFileSync(process.execPath, [resolve('../packages/cli/main.ts'), 'score', file], {
    encoding: 'utf8',
  })
  expect(output).toContain('"completed": 1')
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('secret-browser-test')
  await page.getByText('查看结果').click()
  await expect(page.locator('.stat').first()).toContainText('Kimi-K3.2-Flash (high)')
  if (await page.getByLabel('对比实验 2').count())
    await page.getByLabel('对比实验 2').selectOption({ label: '仅看本次' })
  await expect(page.locator('.stat')).toHaveCount(1)
  await page.getByText('逐题浏览').click()
  await page.getByText('测试本题').click()
  await expect(page.getByLabel('API Key')).toHaveValue('')
  await fill(page, 'Gemini Helium')
  await page.getByLabel('思考档位').fill('')
  await page.locator('dialog').getByText('开始测试').click()
  await page.getByText('查看结果').click()
  await expect(page.locator('.stat')).toHaveCount(2)
  await expect(page.locator('.buckets')).toBeVisible()
  await expect(page.locator('.buckets')).toContainText('仅 Kimi-K3.2-Flash (high) · 所选题目 答对')
  await expect(page.locator('.buckets')).toContainText('仅 Gemini-Helium · 所选题目 答对')
  await page.getByLabel('对比实验 2').selectOption({ label: '仅看本次' })
  await expect(page.locator('.stat')).toHaveCount(1)
  await page.reload()
  await expect(page.getByLabel('对比实验 2')).toHaveValue('-')
  await page.getByLabel('对比实验 2').selectOption({ index: 1 })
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
  await expect(page.getByText('查看结果')).toBeVisible()
  expect(requests.length).toBe(8)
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
  await page.getByRole('link', { name: '我的实验' }).click()
  await page.getByRole('button', { name: '详情' }).click()
  await page.getByText('删除', { exact: true }).click()
  await page.getByText('确认删除').click()
  await expect(page.locator('.record')).toHaveCount(0)
  await page
    .getByLabel('导入实验')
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
  await page.locator('dialog').getByRole('link', { name: '我的实验' }).click()
  await expect(page.locator('.record .pill')).toHaveText('已暂停')
  await page.reload()
  await page.getByText('继续', { exact: true }).click()
  await page.getByLabel('服务地址').fill(url)
  await page.getByLabel('API Key').fill('secret-browser-test')
  await page.getByText('继续运行').click()
  await expect(page.getByText('查看结果')).toBeVisible()
  expect(requests.length).toBe(4)
})

import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
test('CLI 连接兼容网关，非流式结果可导入浏览器', async ({ page }, info) => {
  requests.length = 0
  const file = info.outputPath('cli.json')
  await promisify(execFile)(
    process.execPath,
    [
      resolve('../packages/cli/main.ts'),
      'run',
      'mrbench',
      '--model',
      'test-cli',
      '--base-url',
      url,
      '--suite',
      'sample',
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
  expect(requests).toHaveLength(8)
  expect(requests[0].stream).toBe(false)
  await start(page, 'lab/')
  await page.getByLabel('导入实验').setInputFiles(file)
  await page.locator('.record a').click()
  await expect(page.locator('.stat').first()).toContainText('test-cli')
  await expect(page.locator('.budget')).toBeVisible()
  await page.getByText('完整题库').click()
  await expect(page.locator('.numbers button')).toHaveCount(48)
})
