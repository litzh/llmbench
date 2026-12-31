import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const errors: string[] = []
async function open(p: Page) {
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('request', (r) => {
    if (/^https?:/.test(r.url()) && new URL(r.url()).hostname !== '127.0.0.1') errors.push(r.url())
  })
  await p.goto('harness/')
  await p.locator('astro-island:not([ssr])').waitFor()
  await button(p, '题库').click()
  await expect(p.getByLabel('选择 Q0001')).toBeVisible()
}
async function start(p: Page, mode: string) {
  await button(p, '配置并测试').click()
  await button(p, mode).click()
  await button(p, '开始测试').click()
}
async function answer(p: Page, text: string) {
  await button(p, '最终文本').click()
  await p.getByLabel('最终答案').fill(text)
  await button(p, '提交最终文本').click()
}
test.beforeEach(() => {
  errors.length = 0
})
test.afterEach(() => expect(errors).toEqual([]))

test('离线六题、重评、成绩矩阵、导出并在全新浏览器导入', async ({ page, browser }) => {
  await open(page)
  await page.getByLabel('载入题组').selectOption({ label: '入门六题 · 6 题' })
  await start(page, '离线演示')
  await expect(button(page, '比较成绩')).toBeEnabled()
  await expect(page.locator('.wh-ex-table tbody tr')).toHaveCount(6)
  await button(page, '查看 Q0005').click()
  await button(page, '重新评分').click()
  await expect(page.getByText(/复判完成/)).toBeVisible()
  await button(page, '查看轨迹').click()
  await page.keyboard.press('Escape')
  await button(page, '导出结果').click()
  await page.getByLabel('完整执行轨迹').check()
  const csv = page.waitForEvent('download')
  await button(page, '下载 CSV').click()
  expect(readFileSync(await (await csv).path(), 'utf8')).toContain('Q0006')
  const zip = page.waitForEvent('download')
  await button(page, '下载 ZIP').click()
  const path = await (await zip).path()
  await page.keyboard.press('Escape')
  await button(page, '比较成绩').click()
  await expect(page.locator('.wh-ex-matrix tbody')).toContainText('6/6')
  const other = await browser.newPage()
  try {
    await open(other)
    await button(other, '导入结果').click()
    await other.getByLabel('选择结果包').setInputFiles({
      name: 'results.zip',
      mimeType: 'application/zip',
      buffer: readFileSync(path),
    })
    await expect(other.getByText('新增 6')).toBeVisible()
    await expect(other.getByText('评分差异 0')).toBeVisible()
    await button(other, '确认导入').click()
    await expect(other.locator('dialog')).toHaveCount(0)
    await other.reload()
    await button(other, '成绩与比较').click()
    await expect(other.locator('.wh-ex-matrix tbody')).toContainText('6/6')
  } finally {
    await other.close()
  }
})

test('手动测试暂停、刷新续跑、错误答案重试保留两次作答', async ({ page }) => {
  await open(page)
  await page.getByLabel('选择 Q0001').check()
  await page.getByLabel('选择 Q0002').check()
  await start(page, '手动调试')
  await expect(button(page, '最终文本')).toBeVisible()
  await button(page, '暂停').click()
  await answer(page, '1')
  await expect(button(page, '继续测试')).toBeVisible()
  await page.reload()
  await button(page, '继续测试').click()
  await answer(page, '1.41421356237')
  await expect(button(page, '比较成绩')).toBeVisible()
  await button(page, '查看 Q0001').click()
  await button(page, '再做一次').click()
  await answer(page, '233168')
  await expect(button(page, '比较成绩')).toBeVisible()
  await page.getByLabel('显示每次作答').check()
  await expect(page.locator('.wh-ex-table tbody tr')).toHaveCount(3)
  await button(page, '比较成绩').click()
  await expect(page.locator('.wh-ex-matrix tbody')).toContainText('75%')
  await page.getByLabel('统计方式').selectOption('first')
  await expect(page.locator('.wh-ex-matrix tbody')).toContainText('50%')
})

test('整库备份带回个人题组、方案和冻结记录，跳过重复项', async ({ page, browser }) => {
  await open(page)
  await page.getByLabel('选择 Q0001').check()
  await button(page, '保存题组').click()
  await page.getByRole('dialog').getByLabel('名称').fill('一题体验')
  await button(page, '保存').click()
  await button(page, '配置并测试').click()
  await button(page, '离线演示').click()
  await button(page, '保存方案').click()
  await page.getByRole('dialog').getByLabel('名称').fill('本地验证')
  await button(page, '保存').click()
  await button(page, '开始测试').click()
  await expect(button(page, '比较成绩')).toBeEnabled()
  await button(page, '数据管理').click()
  const zip = page.waitForEvent('download')
  await page.getByRole('button', { name: /导出整库备份/ }).click()
  const file = {
    name: 'backup.zip',
    mimeType: 'application/zip',
    buffer: readFileSync(await (await zip).path()),
  }
  const other = await browser.newPage()
  try {
    await open(other)
    await button(other, '数据管理').click()
    await other.locator('dialog input[type=file]').setInputFiles(file)
    await expect(other.getByText(/题库新增 1 个题组、1 个方案和 1 次作答/)).toBeVisible()
    await button(other, '确认执行合并').click()
    await expect(other.getByText(/合并完成/)).toBeVisible()
    await other.locator('dialog input[type=file]').setInputFiles(file)
    await expect(other.getByText(/题库新增 0 个题组、0 个方案和 0 次作答/)).toBeVisible()
    await other.keyboard.press('Escape')
    await expect(other.getByLabel('载入测试方案')).toContainText('本地验证')
    await expect(other.getByLabel('载入题组')).toContainText('一题体验')
  } finally {
    await other.close()
  }
})

test('刷新打断手动答题后保留轨迹，补测生成新的作答', async ({ page }) => {
  await open(page)
  await page.getByLabel('选择 Q0001').check()
  await start(page, '手动调试')
  await expect(button(page, '最终文本')).toBeVisible()
  await page.reload()
  await expect(button(page, '补测失败项')).toBeVisible()
  await button(page, '补测失败项').click()
  await answer(page, '233168')
  await expect(button(page, '比较成绩')).toBeVisible()
  await page.getByLabel('显示每次作答').check()
  await expect(page.locator('.wh-ex-table tbody tr')).toHaveCount(2)
})

test('真实驱动通过本机模拟接口提交两题，复判和刷新均不重新请求', async ({ page }) => {
  const secret = 'experiment-local-fake-key'
  await page.addInitScript(
    (key) =>
      localStorage.setItem(
        'llmbench-connections-v1',
        JSON.stringify([
          {
            name: '本地离线模拟',
            base: 'http://127.0.0.1:4337/mock/v1',
            apiKey: key,
            options: { api: 'openai-chat', model: 'test-model', stream: false },
          },
        ]),
      ),
    secret,
  )
  const calls: string[] = []
  await page.route('**/mock/v1/chat/completions', (route) => {
    const text = route.request().postData()!
    calls.push(text)
    return route.fulfill({
      json: {
        choices: [
          {
            finish_reason: 'stop',
            message: {
              role: 'assistant',
              content: calls.length === 1 ? '233168' : '1.41421356237',
            },
          },
        ],
      },
    })
  })
  await open(page)
  await page.getByLabel('选择 Q0001').check()
  await page.getByLabel('选择 Q0002').check()
  await button(page, '配置并测试').click()
  await button(page, '真实模型').click()
  await button(page, '配置模型连接').click()
  await page.getByLabel('复用本地预设').selectOption('本地离线模拟')
  await button(page, '应用设置').click()
  await button(page, '开始测试').click()
  await expect(button(page, '比较成绩')).toBeVisible()
  await expect(page.locator('.wh-ex-table tbody tr').filter({ hasText: '通过' })).toHaveCount(2)
  expect(calls).toHaveLength(2)
  expect(calls[1]).not.toContain('233168')
  await page.reload()
  await button(page, '查看 Q0002').click()
  await button(page, '重新评分').click()
  await expect(page.getByText(/复判完成/)).toBeVisible()
  expect(calls).toHaveLength(2)
  await page.keyboard.press('Escape')
  await button(page, '导出结果').click()
  await page.getByLabel('完整执行轨迹').check()
  const zip = page.waitForEvent('download')
  await button(page, '下载 ZIP').click()
  const { unzipSync, strFromU8 } = await import('fflate')
  const files = unzipSync(readFileSync(await (await zip).path()))
  expect(
    Object.values(files)
      .map((f) => strFromU8(f))
      .join(''),
  ).not.toContain(secret)
})

test('手机题库、配置与成绩矩阵可操作且页面不横向溢出', async ({ page }) => {
  await open(page)
  await page.setViewportSize({ width: 360, height: 760 })
  const checkWidth = async () => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
  }
  await checkWidth()
  await page.getByLabel('载入题组').selectOption({ label: '入门六题 · 6 题' })
  await start(page, '离线演示')
  await expect(button(page, '比较成绩')).toBeVisible()
  await checkWidth()
  await button(page, '查看 Q0001').click()
  await expect(button(page, '查看轨迹')).toBeVisible()
  await page.keyboard.press('Escape')
  await button(page, '比较成绩').click()
  await expect(page.locator('.wh-ex-matrix tbody')).toContainText('6/6')
  await checkWidth()
})

test('已知模型限制在发出请求前同时提示图片和题目工具冲突', async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem(
      'llmbench-connections-v1',
      JSON.stringify([
        {
          name: '只读文本',
          base: 'http://127.0.0.1:4337/mock/v1',
          options: { api: 'openai-chat', model: 'text-only' },
        },
      ]),
    ),
  )
  await open(page)
  await page.getByLabel('选择 Q0003').check()
  await page.getByLabel('选择 Q0005').check()
  await button(page, '配置并测试').click()
  await button(page, '真实模型').click()
  await button(page, '配置模型连接').click()
  await page.getByLabel('复用本地预设').selectOption('只读文本')
  await page.getByText('已知的模型限制').click()
  await page.getByLabel('不支持图片输入').check()
  await page.getByLabel('不支持工具调用').check()
  await button(page, '应用设置').click()
  await expect(page.getByText(/Q0003 需要图片输入/)).toBeVisible()
  await expect(page.getByText(/Q0005 需要调用题目工具/)).toBeVisible()
  await expect(button(page, '开始测试')).toBeDisabled()
})
