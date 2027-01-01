import { exerciseAgentWorkspace } from '../../../tests/agent-workspace.ts'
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
  await page.getByRole('button', { name: '选择模型' }).click()
  await page.getByLabel('复用本地预设').selectOption('本地模拟接口')
  await page.getByLabel('设为新对话默认配置').check()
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

const click = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click()
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true }).click()
function assertHosted(resources: Set<string>, base: string) {
  expect(resources.size).toBeGreaterThan(0)
  for (const url of resources) expect(url.startsWith(base), url).toBe(true)
}
async function project(page: Page, name: RegExp) {
  await click(page, '从测试项目新建')
  await page.getByRole('button', { name }).click()
}

test('兼容原 Harness 书签，预设项目离线执行、轨迹回放、对照、ZIP 合并与存储错误', async ({ page }) => {
  await page.goto('harness/')
  await page.locator('astro-island:not([ssr])').waitFor()
  await expect(page.getByRole('textbox', { name: '消息' })).toBeVisible()
  const workers = new Set<string>()
  const wasm = new Set<string>()
  page.on('worker', (worker) => workers.add(worker.url()))
  page.on('response', (response) => {
    if (response.ok() && new URL(response.url()).pathname.endsWith('.wasm'))
      wasm.add(response.url())
  })
  await project(page, /有状态黑盒/)
  await click(page, '离线演示')
  await click(page, '运行离线演示')
  await expect(page.locator('.wh-grade-banner.ok')).toBeVisible({ timeout: 15000 })
  const base = new URL('../', page.url()).href
  assertHosted(workers, base)
  assertHosted(wasm, base)
  const checks = page.locator('.wh-self-test.ok')
  await expect(checks).toHaveJSProperty('open', false)
  await checks.locator('summary').click()
  await expect(checks).toHaveJSProperty('open', true)
  await click(page, '查看轨迹')
  await expect(page.locator('.wh-pill.accent', { hasText: '有序批次' }).first()).toBeVisible()
  await expect(page.locator('.wh-delta.memo', { hasText: 'JS→记忆' }).first()).toBeVisible()
  await expect(page.locator('.wh-kv-key code', { hasText: 'verified_automaton' })).toBeVisible()
  await project(page, /虚拟文件系统/)
  await click(page, '离线演示')
  await click(page, '运行离线演示')
  await expect(page.locator('.wh-grade-banner.ok')).toContainText('测试通过', { timeout: 15000 })
  await click(page, '查看轨迹')
  await expect(page.locator('.wh-delta.vfs', { hasText: 'VFS patch' }).first()).toBeVisible()
  // Switch inspector to L4 files tab and inspect patched file
  await page.getByRole('tab', { name: /工作区文件/ }).click()
  await page.getByRole('button', { name: /src\/discount\.js/ }).click()
  await expect(page.locator('.wh-vfs-content pre')).toContainText('subtotal >= 100 ? 0.85 : 0.9')
  await page.getByRole('button', { name: '选择第 1 轮', exact: true }).click()
  await page.getByRole('button', { name: /src\/discount\.js/ }).click()
  await expect(page.locator('.wh-vfs-content pre')).toContainText('subtotal > 100 ? 0.9 : 0.85')

  await page.getByRole('tab', { name: '模型输入' }).click()
  await expect(page.locator('.wh-context-info')).toContainText('保留轮次')
  await page.getByRole('tab', { name: '预算变化' }).click()
  await expect(page.locator('.wh-budget-table')).toContainText('剩余轮次')
  await page.getByRole('button', { name: '回到最新轮' }).click()
  await click(page, '关闭检查器')
  await click(page, '多选')
  const rows = page.locator('.wh-record')
  await rows.first().click()
  await rows.nth(1).click()
  await click(page, '并排对照')
  await expect(page.locator('.wh-compare-col')).toHaveCount(2)
  await click(page, '关闭对照')
  await page.getByRole('navigation').getByText('我的试验').click()
  const history = page.locator('.lab-session')
  await expect(history).toHaveCount(2)
  await history.first().getByRole('checkbox').check()
  await history.last().getByRole('checkbox').check()
  await click(page, '对比会话')
  await expect(page.locator('dialog .wh-compare-col')).toHaveCount(2)
  await click(page, '关闭对照')
  await history.first().getByRole('link').click()
  await expect(page.locator('.wh-grade-banner.ok')).toBeVisible()
  await click(page, '数据管理')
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
  await page.getByRole('button', { name: '关闭', exact: true }).click()
  await page.getByRole('button', { name: '更多对话操作' }).click()
  page.once('dialog', (dialog) => dialog.accept())
  await page.getByRole('button', { name: '删除记录' }).first().click()
  await expect(page.locator('.wh-history-item')).toHaveCount(1)
  await page.getByRole('button', { name: '数据管理' }).click()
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
  await expect(page.locator('.wh-history-item')).toHaveCount(1)
})

test('自定义能力独立生效，预算反馈和暂存恢复保持有效，L0 保留题目接口和文本交卷', async ({
  page,
}) => {
  await openHarness(page)
  await project(page, /有状态黑盒/)
  await click(page, '打开对话设置')
  await tab(page, '上下文')
  const status = page.getByRole('checkbox', { name: /^状态查询/ })
  const feedback = page.getByLabel('预算反馈')
  await feedback.selectOption('hidden')
  await tab(page, '工具能力')
  await expect(status).not.toBeChecked()
  await tab(page, '上下文')
  await feedback.selectOption('onDemand')
  await tab(page, '工具能力')
  await expect(status).toBeChecked()
  await status.uncheck()
  await tab(page, '上下文')
  await expect(feedback).toHaveValue('hidden')
  await feedback.selectOption('automatic')
  await tab(page, '工具能力')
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
  await tab(page, '预算')
  await page.getByLabel('最大轮次').clear()
  await expect(page.getByRole('button', { name: '应用设置' })).toBeDisabled()
  await page.getByLabel('最大轮次').fill('24')
  await click(page, '应用设置')
  await click(page, '离线演示')
  await click(page, '运行离线演示')
  await expect(page.locator('.wh-grade-banner.ok')).toBeVisible()
  await click(page, '查看轨迹')
  await expect(page.locator('.wh-call-head code', { hasText: 'get_exam' })).toBeVisible()
  await expect(page.locator('.wh-trace-config')).toContainText('答案来源：最终文本')
  await page.getByRole('tab', { name: '提交详情' }).click()
  await expect(page.locator('.wh-inspector-body')).toContainText('最终文本输出')
})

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
  await expect(page.locator('.wh-history-item')).toHaveCount(0)
  expect(requests).toHaveLength(2)
  expect(requests[0]).toContain('harness_probe')
  expect(requests[0]).not.toContain('get_exam')
  expect(JSON.parse(requests[1]).messages.at(-1)).toMatchObject({
    role: 'tool',
    tool_call_id: 'harness_probe-0',
  })

  await click(page, '应用设置')
  await project(page, /有状态黑盒/)
  await click(page, '启动模型测试')
  await expect(page.locator('.wh-grade-banner.ok')).toBeVisible()
  await click(page, '查看轨迹')
  await expect(page.locator('.wh-trace-config')).toContainText('答案来源：submit 工具')
  await expect(page.locator('.wh-call-head', { hasText: 'memo_set' })).toContainText('已跳过')
  await click(page, '关闭检查器')
  expect(requests).toHaveLength(4)
  expect(requests[2]).not.toContain('harness_probe')
  await click(page, '更多对话操作')
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 JSON' }).click(),
  ])
  const data = readFileSync((await download.path())!, 'utf8')
  expect(data).not.toContain(fakeKey)
  expect(JSON.parse(data).cases[0].memory).not.toHaveProperty('late-write')

  await click(page, '再次测试')
  await click(page, '打开对话设置')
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
      await click(page, '应用设置')
      await project(page, /有状态黑盒/)
      await click(page, '启动模型测试')
      await expect(page.getByText(/运行记录写入失败/)).toBeVisible()
      await expect(page.getByRole('button', { name: '下载未保存的记录' })).toBeVisible()
      expect(requests).toBe(afterFirstTurn ? 1 : 0)
      await page.reload()

      const rows = page.locator('.wh-history-item')
      await expect(rows).toHaveCount(afterFirstTurn ? 1 : 0)
      if (afterFirstTurn) await expect(page.locator('.wh-chat-turn')).toHaveCount(0)
    },
  )
}

test('配置库与模型预设隔离，支持配置差异、复制、持久化及严格 JSON 导入', async ({ page }) => {
  await selectLocalProfile(page)
  await tab(page, '配置库')
  const picker = page.getByLabel('加载 Harness 配置')
  const name = page.getByLabel('Harness 配置名称')
  const fingerprint = page.getByLabel('Harness 指纹')
  await picker.selectOption({ label: '自主管理' })
  await tab(page, '上下文')
  await expect(page.getByLabel('历史策略')).toHaveValue('budget')
  await expect(page.getByLabel('输入上限（字节）')).toHaveValue('131072')
  await tab(page, '工具能力')
  await expect(page.getByRole('checkbox', { name: /^主动管理上下文/ })).toBeChecked()
  await tab(page, '上下文')
  await page.getByLabel('历史策略').selectOption('window')
  await page.getByLabel('保留最近轮次').fill('2')
  await page.getByLabel('记忆注入').selectOption('pinned')
  await expect(page.getByRole('button', { name: '应用设置' })).toBeDisabled()
  await page.getByLabel(/固定记忆键/).fill('plan,stats')
  await expect(page.getByRole('button', { name: '应用设置' })).toBeEnabled()
  await tab(page, '配置库')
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
  await page.reload()
  await click(page, '打开对话设置')
  await tab(page, '配置库')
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
  await tab(page, '上下文')
  await expect(page.getByLabel('历史策略')).toHaveValue('full')
  await tab(page, '配置库')
  await upload({
    ...json,
    config: { ...json.config, context: { ...json.config.context, keepLastTurns: 0 } },
  })
  await expect(page.locator('.wh-presets [role="alert"]')).toContainText('keepLastTurns')
  await upload(json)
  await expect(fingerprint).toHaveText(hash)
  await tab(page, '上下文')
  await expect(page.getByLabel(/固定记忆键/)).toHaveValue('plan,stats')
  await tab(page, '配置库')
  await expect(page.locator('.wh-presets')).toContainText('已载入草稿')
})

test('手动调试从有序工具批次到暂存、最终文本交卷，逐轮回看并可中止等待', async ({ page }) => {
  await openHarness(page)
  await project(page, /有状态黑盒/)
  await click(page, '打开对话设置')
  await tab(page, '上下文')
  await page.getByLabel('历史策略').selectOption('window')
  await page.getByLabel('保留最近轮次').fill('1')
  await click(page, '应用设置')
  await click(page, '手动调试')
  const start = page.getByRole('button', { name: '开始手动调试' })
  await start.click()
  const manual = page.locator('.wh-manual')
  await expect(manual).toContainText('explore · 等待输入')
  await expect(page.locator('.wh-thread')).not.toContainText('上次执行未完成')
  await expect(page.getByRole('button', { name: '打开对话设置' })).toBeDisabled()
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
  await click(page, '查看轨迹')
  await page.getByRole('tab', { name: '提交详情' }).click()
  const inspector = page.locator('.wh-inspector-body')
  await expect(inspector).toContainText('暂存 #2')
  await page.getByRole('button', { name: '选择第 1 轮', exact: true }).click()
  await expect(inspector).not.toContainText('暂存 #2')
  await expect(inspector).toContainText('截至本轮尚未交卷')
  await page.getByRole('button', { name: '选择第 2 轮', exact: true }).click()
  await expect(inspector).toContainText('暂存 #2')
  await expect(inspector).not.toContainText('最终文本输出')

  await click(page, '关闭检查器')
  await click(page, '再次测试')
  await page.setViewportSize({ width: 360, height: 820 })
  await start.click()
  await expect(manual).toBeVisible()
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(360)
  await page.getByRole('button', { name: '中止运行' }).click()
  await expect(manual).toHaveCount(0)
  await expect(page.locator('.wh-history-item')).toHaveCount(2)
})
test('多题记录按题号匹配并筛选阶段和轮次', async ({ page }) => {
  await openHarness(page)
  await project(page, /有状态黑盒/)
  await click(page, '离线演示')
  await click(page, '运行离线演示')
  await expect(page.locator('.wh-grade-banner.ok')).toBeVisible()
  await click(page, '更多对话操作')
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: '导出 JSON' }).click(),
  ])
  const native = JSON.parse(readFileSync((await download.path())!, 'utf8'))
  const first = native.cases[0]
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
    { ...native, name: '左侧记录', id: 'native-left', cases: [first, second] },
    { ...native, name: '右侧记录', id: 'native-right', cases: [second, first] },
  ]
  await click(page, '数据管理')
  await page.locator('.wh-drop input').setInputFiles({
    name: 'native.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(records)),
  })
  await page.getByRole('button', { name: /确认执行合并/ }).click()
  await expect(page.locator('.wh-alert.info')).toContainText('写入 Harness 2 条')
  await click(page, '关闭')
  await click(page, '多选')
  await page.locator('.wh-record').filter({ hasText: '左侧记录' }).click()
  await page.locator('.wh-record').filter({ hasText: '右侧记录' }).click()
  await page.getByRole('button', { name: /并排对照/ }).click()
  await page.getByLabel('对照题号').selectOption('second')
  await page.getByLabel('对照阶段').selectOption('later')
  await page.getByLabel('对照轮次').selectOption('2')
  const turns = page.locator('.wh-compare-turns .wh-mini-turn')
  await expect(turns).toHaveCount(2)
  await expect(turns).toHaveText([/#2 later/, /#2 later/])
})

const reply = (content: string) => ({
  choices: [{ finish_reason: 'stop', message: { role: 'assistant', content } }],
})
async function send(page: Page, text: string) {
  await page.getByRole('textbox', { name: '消息', exact: true }).fill(text)
  await click(page, '发送消息')
}

test('普通 Agent 逐条对话，工具跨消息读写、刷新续聊、切换模型和配置、复制、搜索和导出', async ({
  page,
}) => {
  await selectLocalProfile(page)
  await tab(page, '系统提示词')
  await page.getByLabel('自定义系统提示词').fill('只用中文回答。')
  await click(page, '应用设置')
  const requests: string[] = []
  const replies = [
    toolsReply(
      ['memo_set', { key: 'plan', value: 'first' }],
      ['fs_write', { path: 'note.txt', content: 'original' }],
    ),
    reply('已记录'),
    toolsReply(['memo_get', { key: 'plan' }], ['fs_read', { path: 'note.txt' }]),
    reply('内容一致'),
    reply('新对话回复'),
    reply('继续对话回复'),
  ]
  await page.route(fakeBase + '/chat/completions', async (route) => {
    requests.push(route.request().postData()!)
    await route.fulfill({ json: replies.shift() ?? {} })
  })
  await page
    .getByLabel('添加附件', { exact: true })
    .setInputFiles({ name: 'first.txt', mimeType: 'text/plain', buffer: Buffer.from('附件内容') })
  await expect(page.getByRole('button', { name: '移除 first.txt' })).toBeVisible()
  await send(page, '写入我的计划')
  const log = page.locator('.wh-thread')
  await expect(log).toContainText('已记录')
  expect(requests[0]).toContain('只用中文回答')
  expect(requests[0]).toContain('附件内容')
  expect(requests[0]).not.toMatch(/交卷|checkpoint|submit|get_exam/)
  await log.locator('.wh-inline-tool summary').first().click()
  await expect(page.getByLabel('状态快照检查器')).toContainText('first')
  await page.getByRole('tab', { name: /工作区文件/ }).click()
  await expect(page.getByLabel('状态快照检查器')).toContainText('note.txt')
  await click(page, '关闭检查器')
  await page.reload()
  await expect(log).toContainText('已记录')
  expect(requests).toHaveLength(2)
  await click(page, '打开对话设置')
  await page.getByLabel('模型 ID').fill('other-model')
  await tab(page, '系统提示词')
  await page.getByLabel('自定义系统提示词').fill('保持简洁。')
  await click(page, '应用设置')
  await expect(page.getByRole('dialog', { name: '对话设置' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '选择模型' })).toContainText('other-model')
  await page.reload()
  await expect(log).toContainText('已记录')
  await expect(page.getByRole('button', { name: '选择模型' })).toContainText('other-model')
  await send(page, '再读取一下')
  await expect(log).toContainText('内容一致')
  expect(requests).toHaveLength(4)
  const second = JSON.parse(requests[2])
  expect(second.model).toBe('other-model')
  expect(second.messages.map((m: { role: string }) => m.role)).toEqual([
    'system',
    'user',
    'assistant',
    'tool',
    'tool',
    'assistant',
    'user',
  ])
  expect(requests[2]).toContain('保持简洁')
  expect(requests[2]).toContain('已记录')
  expect(JSON.parse(requests[3]).messages.at(-1).content).toContain('original')
  await click(page, '更多对话操作')
  const [download] = await Promise.all([page.waitForEvent('download'), click(page, '导出 JSON')])
  const raw = readFileSync((await download.path())!, 'utf8')
  expect(raw).not.toContain(fakeKey)
  expect(raw).not.toContain(fakeBase)
  const data = JSON.parse(raw)
  expect(data.chat.messages.map((m: { options: { model: string } }) => m.options.model)).toEqual([
    'mock-model',
    'other-model',
  ])
  expect(data.cases[0].grade).toBeUndefined()
  await click(page, '更多对话操作')
  await click(page, '重命名')
  await page.getByLabel('对话名称').fill('计划助手')
  await click(page, '保存')
  await expect(page.locator('.wh-record')).toContainText('计划助手')
  await click(page, '新建对话')
  await expect(page.getByRole('button', { name: '选择模型' })).toContainText('mock-model')
  await send(page, '第二个会话')
  await expect(log).toContainText('新对话回复')
  expect(requests[4]).not.toContain('original')
  await page.getByLabel('搜索对话').fill('计划')
  await expect(page.locator('.wh-record')).toHaveCount(1)
  await page.locator('.wh-record').click()
  await expect(log).toContainText('内容一致')
  await send(page, '下一步')
  await expect(log).toContainText('继续对话回复')
  expect(requests[5]).toContain('内容一致')
  await click(page, '更多对话操作')
  await click(page, '复制配置并新建')
  await expect(page.getByRole('button', { name: '选择模型' })).toContainText('other-model')
  await expect(log).toHaveCount(0)
  await click(page, '清空搜索')
  await click(page, '多选')
  await page.locator('.wh-record').first().click()
  await page.locator('.wh-record').last().click()
  await click(page, '并排对照')
  await expect(page.locator('.wh-compare-col')).toHaveCount(2)
  await expect(page.getByLabel('对照消息序号')).toHaveValue('1')
  await expect(page.locator('.wh-compare-grid')).toContainText('已记录')
  await expect(page.locator('.wh-compare-grid')).toContainText('新对话回复')
})

test('新建对话取消设置保留输入，自测五个场景独立保存并可定位历史，360px 侧栏与检查器', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 })
  await openHarness(page)
  await click(page, '试试记忆')
  await click(page, '打开对话设置')
  await tab(page, '系统提示词')
  await page.getByLabel('自定义系统提示词').fill('不保留内容')
  await click(page, '取消')
  await expect(page.getByLabel('消息', { exact: true })).toHaveValue(/键值记忆/)
  await click(page, '打开对话设置')
  await tab(page, '系统提示词')
  await expect(page.getByLabel('自定义系统提示词')).toHaveValue('')
  await tab(page, '自测场景')
  await click(page, '运行全部自测')
  await expect(page.getByText('已完成 5 项，5 项通过')).toBeVisible({ timeout: 15000 })
  await page.getByRole('button', { name: '查看记录' }).first().click()
  await expect(page.locator('.wh-grade-banner.ok')).toBeVisible()
  await click(page, '查看轨迹')
  await expect(
    page.getByLabel('Agent 检查器', { exact: true }).locator('.wh-turn-details'),
  ).toBeVisible()
  await click(page, '关闭检查器')
  await click(page, '展开或收起对话列表')
  await expect(page.locator('.wh-record')).toHaveCount(5)
  await page.locator('.wh-record').first().click()
  await click(page, '打开对话设置')
  await tab(page, '工具能力')
  await expect(page.getByRole('checkbox', { name: /键值记忆/ })).toBeDisabled()
  await click(page, '关闭设置')
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(360)
})

test('自由对话中止后不重发，保留已完成的工具步骤', async ({ page }) => {
  await selectLocalProfile(page)
  await click(page, '应用设置')
  let count = 0
  let release!: () => void
  const wait = new Promise<void>((r) => {
    release = r
  })
  await page.route(fakeBase + '/chat/completions', async (route) => {
    count++
    if (count === 1)
      return route.fulfill({ json: toolsReply(['memo_set', { key: 'session', value: 'active' }]) })
    if (count === 2) await wait
    return route.fulfill({ json: reply('下一条消息') })
  })
  await send(page, '等待取消')
  await expect.poll(() => count).toBe(2)
  await click(page, '停止生成')
  release()
  await expect(page.locator('.wh-thread')).toContainText('中止')
  await page.reload()
  await expect(page.locator('.wh-thread')).toContainText('等待取消')
  expect(count).toBe(2)
  await send(page, '继续')
  await expect(page.locator('.wh-thread')).toContainText('下一条消息')
  expect(count).toBe(3)
})

test('静态站 Agent 设置、工具调用、中止与重开回放', async ({ page }) => {
  await openHarness(page)
  await exerciseAgentWorkspace(page)
})
