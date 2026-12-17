import { test, expect, type Page } from '@playwright/test'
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
test('作品只在沙箱中执行，导入与重载要求手动预览', async ({ page }) => {
  await start(page, 'benchmarks/double-pendulum/')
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
    'benchmarks/double-pendulum/',
    'benchmarks/cast-infinity/',
  ]) {
    await start(page, path)
    if (path.includes('mrbench')) await page.locator('.numbers, .stat').first().waitFor()
    if (path.includes('pendulum')) await page.locator('.work').first().waitFor()
    if (path.includes('infinity')) {
      await page.locator('.work').first().waitFor()
      await page.getByText('展开完整提示词').click()
      await expect(page.locator('.prompt tbody tr')).toHaveCount(9)
    }
    expect(await page.evaluate(() => document.body.scrollWidth), path).toBeLessThanOrEqual(360)
  }
})

test('魔金永只复制题面，区分参评与参考作品，两个沙箱均可操作', async ({ page }) => {
  await start(page, 'benchmarks/cast-infinity/')
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text: string) => {
          document.body.dataset.copied = text
        },
      },
    })
  })
  await page.getByRole('button', { name: '复制提示词' }).click()
  const original = readFileSync('../content/benchmarks/cast-infinity/prompt.md', 'utf8').trim()
  expect(await page.locator('body').getAttribute('data-copied')).toBe(original)
  expect(original).not.toMatch(/https?:|ChatGPT|DeepSeek/i)
  await expect(page.locator('.thumbnails img')).toHaveCount(3)
  await page.getByLabel('查看斜前方参考图').click()
  await expect(page.getByRole('dialog').getByText('下载原图')).toBeVisible()
  await page.keyboard.press('Escape')
  const download = page.waitForEvent('download')
  await page.getByText('下载全部图片').click()
  expect((await download).suggestedFilename()).toBe('cast-infinity-images.zip')
  const submission = page.locator('.work').filter({ hasText: 'dsh · high' }).first()
  const reference = page.locator('.work').filter({ hasText: 'ChatGPT' }).first()
  await expect(submission).toContainText('DeepSeek')
  await expect(reference).toContainText('参考实现')
  await expect(reference).toContainText('未使用本题提示词')
  const tint = submission.frameLocator('iframe').getByRole('button', { name: '层色' })
  await tint.click()
  await expect(tint).toHaveAttribute('aria-pressed', 'true')
  const layers = reference.frameLocator('iframe').getByRole('button', { name: '分层', exact: true })
  await layers.click()
  await expect(layers).toHaveAttribute('aria-pressed', 'true')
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
  await expect(results.filter({ hasText: 'DeepSeek · dsh · high' }).first()).toBeVisible()
  await expect(results.filter({ hasText: 'ChatGPT' })).toHaveCount(0)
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
  await fill(page)
  await page.getByText('保存预设').click()
  await page.locator('dialog').getByText('开始测试').click()
  await expect(page.getByText('查看结果')).toBeVisible()
  expect(requests.length).toBe(1)
  const req = requests[0]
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
  await expect(page.locator('.stat').first()).toContainText('test')
  if (await page.getByLabel('对比实验 2').count())
    await page.getByLabel('对比实验 2').selectOption({ label: '仅看本次' })
  await expect(page.locator('.stat')).toHaveCount(1)
  await page.getByText('逐题浏览').click()
  await page.getByText('测试本题').click()
  await expect(page.getByLabel('API Key')).toHaveValue('')
  await fill(page, 'test-2')
  await page.locator('dialog').getByText('开始测试').click()
  await page.getByText('查看结果').click()
  await expect(page.locator('.stat')).toHaveCount(2)
  await expect(page.locator('.buckets')).toBeVisible()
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
  await page.getByText('开始测试').click()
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
})
test('暂停派题、刷新和续跑不重问已完成题目', async ({ page }) => {
  requests.length = 0
  await start(page, 'benchmarks/mrbench/')
  await page.getByText('开始测试').click()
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
