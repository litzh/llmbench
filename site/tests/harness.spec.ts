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
  const checks = page.locator('.wh-self-test.ok')
  await expect(checks).toHaveJSProperty('open', false)
  await checks.locator('summary').click()
  await expect(checks).toHaveJSProperty('open', true)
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
  await page.getByRole('button', { name: '选择第 1 轮', exact: true }).click()
  await page.getByRole('button', { name: /src\/discount\.js/ }).click()
  await expect(page.locator('.wh-vfs-content pre')).toContainText('subtotal > 100 ? 0.9 : 0.85')
  await expect(page.locator('.wh-grade-banner')).toHaveCount(0)
  await page.getByRole('tab', { name: '模型输入' }).click()
  await expect(page.locator('.wh-context-info')).toContainText('保留轮次')
  await page.getByRole('tab', { name: '预算变化' }).click()
  await expect(page.locator('.wh-budget-table')).toContainText('剩余轮次')
  await page.getByRole('button', { name: '回到最新轮' }).click()
  await expect(page.locator('.wh-grade-banner.ok')).toBeVisible()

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

test('配置库与模型预设隔离，支持配置差异、复制、持久化及严格 JSON 导入', async ({ page }) => {
  await selectLocalProfile(page)
  const picker = page.getByLabel('加载 Harness 配置')
  const name = page.getByLabel('Harness 配置名称')
  const fingerprint = page.getByLabel('Harness 指纹')
  await picker.selectOption({ label: '自主管理' })
  await expect(page.getByLabel('历史策略')).toHaveValue('budget')
  await expect(page.getByLabel('输入上限（字节）')).toHaveValue('131072')
  await expect(page.getByRole('checkbox', { name: /^主动管理上下文/ })).toBeChecked()
  await page.getByLabel('历史策略').selectOption('window')
  await page.getByLabel('保留最近轮次').fill('2')
  await page.getByLabel('记忆注入').selectOption('pinned')
  await expect(page.getByRole('button', { name: '启动模型测试' })).toBeDisabled()
  await page.getByLabel(/固定记忆键/).fill('plan,stats')
  await expect(page.getByRole('button', { name: '启动模型测试' })).toBeEnabled()
  await page.locator('.wh-config-diff summary').click()
  await expect(page.locator('.wh-config-diff')).toContainText('budget → window')
  await expect(fingerprint).toHaveText(/指纹 [a-f0-9]{16}/)
  const hash = await fingerprint.innerText()
  await name.fill('实验配置')
  await page.getByRole('button', { name: '保存配置' }).click()
  await expect(page.locator('.wh-config-diff')).toContainText('0 项差异')
  await page.getByRole('button', { name: '复制配置' }).click()
  await expect(name).toHaveValue('实验配置 副本')
  await expect(fingerprint).toHaveText(hash)
  const saved = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('llmbench-harness-presets-v1') ?? '[]'),
  )
  expect(saved).toHaveLength(2)
  expect(saved[0].id).not.toBe(saved[1].id)
  for (const item of saved) {
    expect(item.version).toBe(1)
    expect(item.createdAt).toBeGreaterThan(0)
    expect(item.updatedAt).toBeGreaterThanOrEqual(item.createdAt)
  }
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出配置' }).click(),
  ])
  const source = readFileSync((await download.path())!, 'utf8')
  expect(source).not.toContain(fakeKey)
  expect(source).not.toContain(fakeBase)
  expect(source).not.toContain('mock-model')
  const json = JSON.parse(source)
  expect(Object.keys(json).sort()).toEqual(['config', 'kind', 'name', 'version'])
  expect(json.config.context.pinnedKeys).toEqual(['plan', 'stats'])
  await page.getByRole('button', { name: '收起配置' }).click()
  await expect(picker).not.toBeVisible()
  await page.getByRole('button', { name: '展开配置' }).click()
  await page.reload()
  await picker.selectOption({ label: '实验配置' })
  await expect(fingerprint).toHaveText(hash)
  await picker.selectOption({ label: '完整历史基线' })
  await expect(fingerprint).not.toHaveText(hash)
  const upload = (data: unknown) =>
    page.getByLabel('导入配置').setInputFiles({
      name: 'test.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(data)),
    })
  await upload({ ...json, apiKey: fakeKey })
  await expect(page.locator('.wh-presets [role="alert"]')).toBeVisible()
  await expect(page.getByLabel('历史策略')).toHaveValue('full')
  await upload({
    ...json,
    config: { ...json.config, context: { ...json.config.context, keepLastTurns: 0 } },
  })
  await expect(page.locator('.wh-presets [role="alert"]')).toContainText('keepLastTurns')
  await upload(json)
  await expect(fingerprint).toHaveText(hash)
  await expect(page.getByLabel(/固定记忆键/)).toHaveValue('plan,stats')
  await expect(page.locator('.wh-presets')).toContainText('已载入草稿')
})

test('手动调试从有序工具批次到暂存、最终文本交卷，逐轮回看并可中止等待', async ({ page }) => {
  await openHarness(page)
  await page.getByLabel('历史策略').selectOption('window')
  await page.getByLabel('保留最近轮次').fill('1')
  await page.getByRole('button', { name: '手动调试', exact: true }).click()
  const start = page.getByRole('button', { name: '开始手动调试' })
  await start.click()
  const manual = page.locator('.wh-manual')
  await expect(manual).toContainText('explore · 等待输入')
  await expect(page.getByLabel('历史策略')).toBeDisabled()
  await expect(manual.getByRole('button', { name: '最终文本' })).toHaveCount(0)
  await manual.getByLabel('工具 1', { exact: true }).selectOption('get_exam')
  await manual.getByRole('button', { name: '添加调用' }).click()
  await manual.getByLabel('工具 2', { exact: true }).selectOption('act')
  await manual.getByRole('button', { name: '上移调用 2' }).click()
  await expect(manual.getByLabel('工具 1', { exact: true })).toHaveValue('act')
  const args = manual.getByLabel('调用参数 1')
  await args.fill('invalid')
  const execute = manual.getByRole('button', { name: '执行本轮' })
  await execute.click()
  await expect(manual.getByRole('alert')).toContainText('合法的 JSON 对象')
  await args.fill('{"input":"A"}')
  await execute.click()
  await expect(manual).toContainText('exam · 等待输入')
  await manual.getByText(/轮初环境/).click()
  await expect(manual).toContainText('"emit": "R"')
  await manual.getByLabel('工具 1', { exact: true }).selectOption('checkpoint')
  const answer = { predictions: ['RBB', 'GRGY', 'RYRYR', 'GYGR'], states: 4 }
  await args.fill(JSON.stringify({ answer }))
  await execute.click()
  await expect(manual).toContainText('第 3 轮')
  await manual.getByText(/当前上下文/).click()
  await expect(manual).toContainText('保留轮次 2')
  await manual.getByRole('button', { name: '最终文本' }).click()
  await manual.getByLabel('最终答案').fill(JSON.stringify(answer))
  await manual.getByRole('button', { name: '提交最终文本' }).click()
  await expect(page.locator('.wh-grade-banner.ok')).toBeVisible()
  await expect(start).toBeEnabled()
  await page.getByRole('tab', { name: '提交详情' }).click()
  const inspector = page.locator('.wh-inspector-body')
  await expect(inspector).toContainText('暂存 #2')
  await page.getByRole('button', { name: '选择第 1 轮', exact: true }).click()
  await expect(inspector).not.toContainText('暂存 #2')
  await expect(inspector).toContainText('截至本轮尚未交卷')
  await page.getByRole('button', { name: '选择第 2 轮', exact: true }).click()
  await expect(inspector).toContainText('暂存 #2')
  await expect(inspector).not.toContainText('最终文本输出')

  await page.setViewportSize({ width: 360, height: 820 })
  await start.click()
  await expect(manual).toBeVisible()
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(360)
  await page.getByRole('button', { name: '中止运行' }).click()
  await expect(manual).toHaveCount(0)
  await expect(page.getByLabel('历史策略')).toBeEnabled()
  await expect(start).toBeEnabled()
  await page.getByRole('tab', { name: /运行记录与对照 \(2\)/ }).click()
  await expect(page.locator('.wh-table tbody tr').first()).toContainText('手动调试')
})

test('旧配置按可编辑草稿恢复，多题记录按题号匹配并筛选阶段和轮次', async ({ page }) => {
  await openHarness(page)
  await page.getByLabel('最大轮次').fill('17')
  await page.getByRole('button', { name: '运行离线演示' }).click()
  await expect(page.locator('.wh-grade-banner.ok')).toBeVisible()
  await page.getByRole('tab', { name: /运行记录与对照/ }).click()
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 JSON' }).click(),
  ])
  const native = JSON.parse(readFileSync((await download.path())!, 'utf8'))
  // A pair of older multi-case records with opposite ordering. v0.1 did not store memory injection.
  const { budgetFeedback } = native.config.context
  const legacy = {
    ...native,
    version: 2,
    config: { ...native.config, context: { strategy: 'full', budgetFeedback } },
  }
  delete legacy.config.capabilities.contextControl
  delete legacy.config.limits.maxSummaryBytes
  delete legacy.config.limits.maxTurnOutputBytes
  const first = legacy.cases[0]
  const second = {
    ...first,
    title: '另一题',
    caseId: 'second',
    turns: first.turns.map((t: { index: number }) => ({
      ...t,
      phase: t.index === 1 ? 'initial' : 'later',
    })),
  }
  const records = [
    { ...legacy, name: '左侧记录', id: 'legacy-left', cases: [first, second] },
    { ...legacy, name: '右侧记录', id: 'legacy-right', cases: [second, first] },
  ]
  await page.getByRole('tab', { name: '数据备份与合并' }).click()
  await page.locator('.wh-drop input').setInputFiles({
    name: 'legacy.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(records)),
  })
  await page.getByRole('button', { name: /确认执行合并/ }).click()
  await expect(page.locator('.wh-alert.info')).toContainText('写入 Harness 2 条')
  await page.getByRole('tab', { name: /运行记录与对照/ }).click()
  await page.getByLabel('选择 左侧记录').check()
  await page.getByLabel('选择 右侧记录').check()
  await page.getByRole('button', { name: /并排对照/ }).click()
  await page.getByLabel('对照题号').selectOption('second')
  await page.getByLabel('对照阶段').selectOption('later')
  await page.getByLabel('对照轮次').selectOption('2')
  const turns = page.locator('.wh-compare-turns .wh-mini-turn')
  await expect(turns).toHaveCount(2)
  await expect(turns).toHaveText([/#2 later/, /#2 later/])
  await page.getByRole('button', { name: '左侧记录', exact: true }).click()
  await page.getByRole('button', { name: '恢复历史配置' }).click()
  await expect(page.getByLabel('Harness 配置名称')).toHaveValue(/左侧记录/)
  await expect(page.getByLabel('最大轮次')).toHaveValue('17')
  await expect(page.getByLabel('记忆注入')).toHaveValue('manual')
  await expect(page.locator('.wh-presets')).toContainText('已恢复为草稿')
  await expect(page.getByRole('tab', { name: /运行记录与对照 \(3\)/ })).toBeVisible()
})
