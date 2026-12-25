import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'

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

async function openHarness(page: Page) {
  await page.goto('harness/')
  await page.locator('astro-island:not([ssr])').waitFor()
}

test('顶级 Harness 入口可独立运行 L3 有序批次与 L4 虚拟文件系统，并支持持久化、对照与 ZIP 备份合并', async ({
  page,
}) => {
  await page.goto('./')
  await page.locator('astro-island:not([ssr])').waitFor()
  await page.locator('nav a', { hasText: 'Harness' }).click()
  await page.locator('astro-island:not([ssr])').waitFor()
  await expect(page.getByRole('heading', { name: 'Web Harness 评测工作台' })).toBeVisible()

  // 1. Run the default scenario with ordered tool calls + QuickJS Worker writing to memory.
  await page.getByRole('button', { name: '运行离线演示' }).click()
  await expect(page.locator('.wh-grade-banner.ok')).toBeVisible({ timeout: 15000 })
  await expect(page.locator('.wh-score-box b')).toHaveText('100 / 100')
  await expect(page.locator('.wh-pill.accent', { hasText: '有序批次' }).first()).toBeVisible()
  await expect(page.locator('.wh-delta.memo', { hasText: 'JS→记忆' }).first()).toBeVisible()

  // Check L2 KV memory inspector populated by QuickJS sandbox
  await expect(page.locator('.wh-kv-key code', { hasText: 'verified_automaton' })).toBeVisible()

  // 2. Changing scenarios preserves the configuration until the recommendation is applied.
  await page.getByLabel('最大轮次').fill('16')
  await page.getByRole('button', { name: /虚拟文件系统 · 多文件缺陷修复/ }).click()
  await expect(page.locator('.wh-tier-btn.active')).toContainText('L3')
  await expect(page.getByRole('button', { name: '运行离线演示' })).toBeDisabled()
  await expect(page.getByRole('alert')).toContainText('需要开启')
  await page.getByRole('button', { name: /应用推荐配置 L4/ }).click()
  await expect(page.getByLabel('最大轮次')).toHaveValue('16')
  await expect(page.locator('.wh-tier-btn.active')).toContainText('L4')
  await page.getByRole('button', { name: '运行离线演示' }).click()
  await expect(page.locator('.wh-grade-banner.ok')).toContainText('测试通过', { timeout: 15000 })
  await expect(page.locator('.wh-delta.vfs', { hasText: 'VFS patch' }).first()).toBeVisible()

  // Switch inspector to L4 files tab and inspect patched file
  await page.getByRole('tab', { name: /工作区文件/ }).click()
  await page.getByRole('button', { name: /src\/discount\.js/ }).click()
  await expect(page.locator('.wh-vfs-content pre')).toContainText('subtotal >= 100 ? 0.85 : 0.9')

  // 3. Reload page to verify IndexedDB persistence, then compare 2 runs side by side
  await page.reload()
  await page.locator('astro-island:not([ssr])').waitFor()
  await page.getByRole('tab', { name: /运行记录与对照 \(2\)/ }).click()
  const checkboxes = page.locator('.wh-table tbody input[type="checkbox"]')
  await expect(checkboxes).toHaveCount(2)
  await checkboxes.nth(0).check()
  await checkboxes.nth(1).check()
  await page.getByRole('button', { name: /并排对照/ }).click()
  await expect(page.getByRole('heading', { name: '双记录并排对照' })).toBeVisible()
  await expect(page.locator('.wh-compare-col')).toHaveCount(2)

  // 4. Export backup ZIP and re-import to verify deduplication merge flow
  await page.getByRole('tab', { name: '数据备份与合并' }).click()
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /导出整库备份/ }).click(),
  ])
  const zipPath = await download.path()
  expect(zipPath).toBeTruthy()
  const zipBuf = readFileSync(zipPath!)
  await page.locator('.wh-drop input[type="file"]').setInputFiles({
    name: download.suggestedFilename(),
    mimeType: 'application/zip',
    buffer: zipBuf,
  })
  await expect(page.locator('.wh-merge-preview')).toBeVisible()
  await expect(page.locator('.wh-merge-preview')).toContainText('完全一致 2')
  await page.getByRole('button', { name: /确认执行合并/ }).click()
  await expect(page.locator('.wh-alert.info')).toContainText('跳过 2 条')

  // A failed import must not be reported as a success or leave a summary without its payload.
  await page.getByRole('tab', { name: /运行记录与对照/ }).click()
  await page.getByRole('button', { name: '删除记录' }).first().click()
  await expect(checkboxes).toHaveCount(1)
  await page.getByRole('tab', { name: '数据备份与合并' }).click()
  await page.locator('.wh-drop input[type="file"]').setInputFiles({
    name: download.suggestedFilename(),
    mimeType: 'application/zip',
    buffer: zipBuf,
  })
  await expect(page.locator('.wh-merge-preview')).toContainText('新增 1')
  await failPayloadWrites(page)
  await page.getByRole('button', { name: /确认执行合并/ }).click()
  await expect(page.locator('.wh-backup-layout [role="alert"]')).toContainText(
    '已写入 Harness 0 条',
  )
  await page.reload()
  await expect(page.getByRole('tab', { name: /运行记录与对照 \(1\)/ })).toBeVisible()
})

test('Web Harness 页面窄屏（360px）不越界', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 820 })
  await openHarness(page)
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(360)
  await page.getByRole('button', { name: '连接真实模型 API' }).click()
  await page.getByText('高级模型参数').click()
  await page.getByText('资源上限与错误处理').click()
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(360)
})

async function failPayloadWrites(page: Page, afterFirstTurn = false) {
  await page.evaluate((waitForTurn) => {
    const original = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'payloads' && (!waitForTurn || args[0]?.record?.cases[0]?.turns.length)) {
        throw new DOMException('模拟存储空间不足', 'QuotaExceededError')
      }
      return original.apply(this, args)
    }
  }, afterFirstTurn)
}

test('自定义能力独立生效，预算反馈和暂存恢复保持有效，L0 保留题目接口和文本交卷', async ({
  page,
}) => {
  await openHarness(page)
  const status = page.getByRole('checkbox', { name: /^状态查询/ })
  const feedback = page.getByLabel('预算反馈')
  await feedback.selectOption('hidden')
  await expect(status).not.toBeChecked()
  await feedback.selectOption('onDemand')
  await expect(status).toBeChecked()
  await status.uncheck()
  await expect(feedback).toHaveValue('hidden')
  await feedback.selectOption('automatic')
  await expect(status).not.toBeChecked()
  await page.getByRole('checkbox', { name: /^暂存答案/ }).uncheck()
  await expect(page.getByLabel('超时采用有效暂存答案')).toBeDisabled()
  await expect(page.getByLabel('超时采用有效暂存答案')).not.toBeChecked()
  await page.getByRole('checkbox', { name: /^键值记忆/ }).uncheck()
  await expect(page.getByRole('checkbox', { name: /^事实账本/ })).toBeChecked()
  await expect(page.getByRole('checkbox', { name: /^JavaScript 计算/ })).toBeChecked()
  await expect(page.locator('.wh-tier-btn.active')).toHaveCount(0)

  await page.getByRole('button', { name: /^L0/ }).click()
  await expect(page.getByLabel('交卷方式')).toHaveValue('text')
  await page.getByLabel('最大轮次').clear()
  await expect(page.getByRole('button', { name: '运行离线演示' })).toBeDisabled()
  await page.getByLabel('最大轮次').fill('24')
  await page.getByRole('button', { name: '运行离线演示' }).click()
  await expect(page.locator('.wh-grade-banner.ok')).toBeVisible()
  await expect(page.locator('.wh-call-head code', { hasText: 'get_exam' })).toBeVisible()
  await expect(page.locator('.wh-case-title')).toContainText('答案来源：最终文本')
  await page.getByRole('tab', { name: '提交详情' }).click()
  await expect(page.locator('.wh-inspector-body')).toContainText('最终文本输出')
})

const fakeKey = 'local-harness-dummy-credential'
const fakeBase = 'http://127.0.0.1:4337/harness-model/v1'

async function selectLocalProfile(page: Page) {
  await page.addInitScript(
    ({ base, apiKey }) => {
      localStorage.setItem(
        'llmbench-connections-v1',
        JSON.stringify([
          {
            name: '本地模拟接口',
            base,
            apiKey,
            options: { model: 'mock-model', api: 'openai-chat', stream: false, temperature: 0.15 },
          },
        ]),
      )
    },
    { base: fakeBase, apiKey: fakeKey },
  )
  await openHarness(page)
  await page.getByRole('button', { name: '连接真实模型 API' }).click()
  await page.getByLabel('复用本地预设').selectOption('本地模拟接口')
}

function toolsReply(...calls: Array<[string, Record<string, unknown>]>) {
  return {
    choices: [
      {
        finish_reason: 'tool_calls',
        message: {
          role: 'assistant',
          tool_calls: calls.map(([name, args], index) => ({
            id: name + '-' + index,
            type: 'function',
            function: { name, arguments: JSON.stringify(args) },
          })),
        },
      },
    ],
  }
}

test('切换地址和预设失效时清除密钥，连接检测独立于作答，导出中无凭据', async ({ page }) => {
  await selectLocalProfile(page)
  const keyField = page.getByLabel(/API Key/)
  const profiles = page.getByLabel('复用本地预设')
  await expect(keyField).toHaveValue(fakeKey)
  await page.getByLabel(/服务地址/).fill(fakeBase + '-other')
  await expect(keyField).toHaveValue('')
  await expect(profiles).toHaveValue('')
  await profiles.selectOption('本地模拟接口')
  await profiles.selectOption('')
  await expect(keyField).toHaveValue('')
  await profiles.selectOption('本地模拟接口')

  const answer = { predictions: ['RBB', 'GRGY', 'RYRYR', 'GYGR'], states: 4 }
  const replies = [
    toolsReply(['harness_probe', {}]),
    { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'OK' } }] },
    toolsReply(['get_exam', {}]),
    toolsReply(['submit', { answer }], ['memo_set', { key: 'late-write', value: true }]),
  ]
  const requests: string[] = []
  await page.route(fakeBase + '/chat/completions', async (route) => {
    const request = route.request()
    expect(request.headers().authorization).toBe('Bearer ' + fakeKey)
    expect(request.postDataJSON()).toMatchObject({
      model: 'mock-model',
      stream: false,
      temperature: 0.15,
    })
    requests.push(request.postData()!)
    await route.fulfill({ json: replies.shift() ?? {} })
  })
  await page.getByRole('button', { name: '检测连接' }).click()
  await expect(page.getByRole('status')).toContainText('工具往返正常')
  await expect(page.getByRole('tab', { name: /运行记录与对照 \(0\)/ })).toBeVisible()
  expect(requests).toHaveLength(2)
  expect(requests[0]).toContain('harness_probe')
  expect(requests[0]).not.toContain('get_exam')
  expect(JSON.parse(requests[1]).messages.at(-1)).toMatchObject({
    role: 'tool',
    tool_call_id: 'harness_probe-0',
  })

  await page.getByRole('button', { name: '启动模型测试' }).click()
  await expect(page.locator('.wh-grade-banner.ok')).toBeVisible()
  await expect(page.locator('.wh-case-title')).toContainText('答案来源：submit 工具')
  await expect(page.locator('.wh-call-head', { hasText: 'memo_set' })).toContainText('已跳过')
  await expect(page.getByRole('button', { name: '启动模型测试' })).toBeEnabled()
  expect(requests).toHaveLength(4)
  expect(requests[2]).not.toContain('harness_probe')
  await page.getByRole('tab', { name: /运行记录与对照/ }).click()
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 JSON' }).click(),
  ])
  const data = readFileSync((await download.path())!, 'utf8')
  expect(data).not.toContain(fakeKey)
  expect(JSON.parse(data).cases[0].memory).not.toHaveProperty('late-write')

  await page.getByRole('tab', { name: '独立运行台' }).click()
  await page.evaluate(() => {
    const key = 'llmbench-connections-v1'
    localStorage.removeItem(key)
    window.dispatchEvent(new StorageEvent('storage', { key }))
  })
  await expect(keyField).toHaveValue('')
  await expect(profiles).toHaveValue('')
})

for (const afterFirstTurn of [false, true]) {
  test(
    (afterFirstTurn ? '首轮完成后' : '启动时') + '写入失败立即停止并回滚摘要',
    async ({ page }) => {
      await selectLocalProfile(page)
      let requests = 0
      await page.route(fakeBase + '/chat/completions', async (route) => {
        requests++
        await route.fulfill({ json: toolsReply(['act', { input: 'A' }]) })
      })
      await failPayloadWrites(page, afterFirstTurn)
      await page.getByRole('button', { name: '启动模型测试' }).click()
      await expect(page.getByText(/运行记录写入失败/)).toBeVisible()
      await expect(page.getByRole('button', { name: '启动模型测试' })).toBeEnabled()
      expect(requests).toBe(afterFirstTurn ? 1 : 0)
      await page.reload()
      await page.getByRole('tab', { name: /运行记录与对照/ }).click()
      const rows = page.locator('.wh-table tbody tr')
      await expect(rows).toHaveCount(afterFirstTurn ? 1 : 0)
      if (afterFirstTurn) await expect(rows.first()).toContainText('0 轮 / 0 次')
    },
  )
}
