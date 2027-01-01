import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { sha } from '@llmbench/common'
import { endpoint } from '@llmbench/model'
import { challengeKey, challengeRecordSchema } from '../src/lib/pokerChallenge'

const url = 'benchmarks/poker-challenge/'
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const key = 'fixture-secret-do-not-store'
const base = 'https://fake.example/v1'
const catalog = JSON.parse(readFileSync('dist/data/catalog.json', 'utf8'))
const benchmark = catalog.benchmarks.find((b: { id: string }) => b.id === 'poker-challenge')
async function addProfiles(page: Page) {
  await page.addInitScript(
    ({ base, key }) =>
      localStorage.setItem(
        'llmbench-connections-v1',
        JSON.stringify([
          { name: '连接 A', base, apiKey: key, options: { model: 'fake-model', stream: false } },
          {
            name: '连接 B',
            base: base + '/other',
            apiKey: key,
            options: { model: 'fake-model', stream: false },
          },
        ]),
      ),
    { base, key },
  )
}

const errors: string[] = []
test.beforeEach(({ page }) => {
  errors.length = 0
  page.on('pageerror', (e) => errors.push(e.message))
})
test.afterEach(() => expect(errors).toEqual([]))

test('两个入口互通，20 道挑战可以离线跑同种子练习和逐步回放', async ({ page }) => {
  await page.goto('fun/')
  await page.locator('astro-island:not([ssr])').waitFor()
  await page.getByRole('searchbox').fill('poker')
  await expect(page.locator('.benchmark')).toHaveCount(2)
  await page.getByRole('link', { name: /Poker Rogue · 直接闯关/ }).click()
  await expect(page.locator('.pc-items button')).toHaveCount(20)
  await page.getByRole('button', { name: /18.*金针/ }).click()
  await expect(page).toHaveURL(/case=c_golden_needle_1/)
  await button(page, '离线演示').click()
  await expect(page.getByRole('status')).toContainText('离线演示已结束')
  const rows = page.getByRole('table', { name: '逐局记录' }).locator('tbody tr')
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText('练习')
  await expect(rows.last()).toContainText('随机')
  expect(await rows.first().locator('code').innerText()).toEqual(
    await rows.last().locator('code').innerText(),
  )
  await button(page, '回放第 1 局').click()
  await expect(page.getByRole('dialog').locator('.pr-player')).toBeVisible()
  await page.keyboard.press('Escape')
  await button(page, '通关排名').click()
  await expect(page.getByText('这项挑战还没有模型通关。')).toBeVisible()
  await button(page, '挑战记录').click()
  await page.setViewportSize({ width: 360, height: 810 })
  await expect(page.getByRole('combobox', { name: '选择挑战' })).toHaveValue('c_golden_needle_1')
  expect(await page.locator('.pc-scroll').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  )
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(360)
  await page.getByRole('combobox', { name: '选择挑战' }).selectOption('c_jokerless_1')
  await expect(page.getByText('还没有挑战记录')).toBeVisible()
  await page.getByRole('link', { name: '求解器测试' }).click()
  await expect(page.getByRole('table', { name: '策略成绩' })).toBeVisible()
  await page.getByRole('link', { name: '让模型直接闯关' }).click()
  await expect(button(page, '模型测试')).toBeVisible()
})

test('Web Harness 模型直玩，额度用完可刷新续跑，同种子练习不计成绩，记录可导出', async ({
  page,
}) => {
  await addProfiles(page)
  let n = 0
  let seed = ''
  const requests: string[] = []
  await page.route(base + '/chat/completions', async (route) => {
    const body = route.request().postDataJSON()
    const text = JSON.stringify(body)
    requests.push(text)
    const names = body.tools?.map((t: { function: { name: string } }) => t.function.name) ?? []
    if (n === 5) {
      const cell = page.getByRole('table', { name: '逐局记录' }).locator('code').first()
      await expect(cell).toHaveText(/^[A-Z1-9]{8}$/)
      seed = await cell.innerText()
    }
    const call = [
      ['poker_start', { kind: 'random' }],
      ['poker_act', { type: 'SELECT_BLIND' }],
      ['poker_note', { text: '保留笔记' }],
      null,
      ['poker_act', { type: 'PLAY_HAND', indices: [0] }],
      ['poker_start', { kind: 'practice', seed }],
      ['poker_act', { type: 'SELECT_BLIND' }],
      ['poker_act', { type: 'PLAY_HAND', indices: [0] }],
      null,
    ][n++]
    if (call) expect(names).toContain(call[0])
    const message = call
      ? {
          role: 'assistant',
          tool_calls: [
            {
              id: 'poker-' + n,
              type: 'function',
              function: { name: call[0], arguments: JSON.stringify(call[1]) },
            },
          ],
        }
      : { role: 'assistant', content: '下一段继续' }
    await route.fulfill({
      json: {
        choices: [{ finish_reason: call ? 'tool_calls' : 'stop', message }],
        usage: { prompt_tokens: 10, completion_tokens: 2 },
      },
    })
  })
  await page.goto(url + '?case=18#test')
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('金针')
  await dialog.getByLabel('复用本地预设').selectOption('连接 A')
  await expect(dialog.getByLabel('本次请求上限')).toHaveValue('240')
  await dialog.getByLabel('持续到通关').check()
  await expect(dialog.getByLabel('本次请求上限')).toBeDisabled()
  await dialog.getByLabel('持续到通关').uncheck()
  await dialog.getByLabel('本次请求上限').fill('4')
  await button(page, '开始测试').click()
  await expect(page.getByRole('status')).toContainText('已达到本次请求上限')
  expect(n).toBe(4)
  const rows = page.getByRole('table', { name: '逐局记录' }).locator('tbody tr')
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('局末公开')
  await expect(page.getByLabel('当前牌桌')).toContainText('剩余出牌 1 次')
  await page.reload()
  await expect(page.getByLabel('当前牌桌')).toContainText('剩余出牌 1 次')
  await expect(page.locator('.pc-items button[aria-pressed=true]')).toBeInViewport()
  await button(page, '继续挑战').click()
  await dialog.getByLabel('复用本地预设').selectOption('连接 B')
  await button(page, '确认续跑').click()
  await expect(dialog.getByRole('alert')).toContainText('相同的服务地址和模型参数')
  expect(n).toBe(4)
  await dialog.getByLabel('复用本地预设').selectOption('连接 A')
  await dialog.getByLabel('本次请求上限').fill('5')
  await button(page, '确认续跑').click()
  await expect(page.getByRole('status')).toContainText('已达到本次请求上限')
  expect(n).toBe(9)
  await expect(page.locator('.pc-usage')).toContainText('输入 90 Token · 输出 18 Token')
  expect(requests[4]).toContain('保留笔记')
  expect(requests[4]).toContain('下一段继续')
  expect(seed).toMatch(/^[A-Z1-9]{8}$/)
  for (const prior of requests.slice(0, 5)) expect(prior).not.toContain(seed)
  expect(requests[5]).toContain(seed)
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText('练习')
  await expect(rows.first().locator('code')).toHaveText(seed)
  await expect(rows.last()).toContainText('随机')
  await expect(page.locator('.pc-stats')).toContainText('交互轮数9')
  await page.goto('lab/')
  const record = page.locator('.record').filter({ hasText: 'fake-model' })
  await expect(record).toContainText('未通关 · 2 次')
  await record.getByRole('button', { name: '详情' }).click()
  const file = page.waitForEvent('download')
  await button(page, '导出').click()
  const json = readFileSync(await (await file).path(), 'utf8')
  expect(json).not.toContain(key)
  expect(json).not.toContain(base)
  expect(JSON.parse(json)).toMatchObject({ turns: 9, input: 90, output: 18 })
  await page.keyboard.press('Escape')
  await record.getByRole('link', { name: '查看' }).click()
  await expect(rows).toHaveCount(2)
})

test('持续模式可在等待模型时暂停，刷新后同一配置从原局续跑', async ({ page }) => {
  await addProfiles(page)
  let n = 0
  await page.route(base + '/chat/completions', async (route) => {
    n++
    if (n === 2) return // Keep the second request pending until the user cancels it.
    const tool =
      n === 1
        ? { name: 'poker_start', arguments: JSON.stringify({ kind: 'random' }) }
        : { name: 'poker_act', arguments: JSON.stringify({ type: 'SELECT_BLIND' }) }
    const message =
      n === 4
        ? { role: 'assistant', content: '已选择盲注' }
        : { role: 'assistant', tool_calls: [{ id: 'move-' + n, type: 'function', function: tool }] }
    await route.fulfill({
      json: { choices: [{ finish_reason: n === 4 ? 'stop' : 'tool_calls', message }] },
    })
  })
  await page.goto(url + '?case=18#test')
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('复用本地预设').selectOption('连接 A')
  await dialog.getByLabel('持续到通关').check()
  await button(page, '开始测试').click()
  await expect.poll(() => n).toBe(2)
  await expect(page.getByRole('status')).toContainText('fake-model 运行中')
  await expect(page.getByRole('status')).toContainText('开局')
  const other = await page.context().newPage()
  let duplicates = 0
  await other.route(base + '/chat/completions', async (route) => {
    duplicates++
    await route.abort()
  })
  await other.goto(url + '?case=18#test')
  await other.getByLabel('复用本地预设').selectOption('连接 A')
  await button(other, '开始测试').click()
  await expect(other.getByRole('alert')).toContainText('其他页面正在运行')
  expect(duplicates).toBe(0)
  await other.close()
  await button(page, '暂停测试').click()
  await expect(page.getByRole('status')).toContainText('已暂停')
  await page.reload()
  await expect(page.getByLabel('当前牌桌')).toContainText('选择盲注')
  await button(page, '模型测试').click()
  await dialog.getByLabel('复用本地预设').selectOption('连接 A')
  await dialog.getByLabel('本次请求上限').fill('2')
  await button(page, '开始测试').click()
  await expect(page.getByRole('status')).toContainText('已达到本次请求上限')
  expect(n).toBe(4)
  await expect(page.getByLabel('当前牌桌')).toContainText('剩余出牌 1 次')
  await expect(page.locator('.pc-stats')).toContainText('总次数1')
})

test('导入真实通关轨迹按次排名，排除固定种子胜利及伪造结果', async ({ page }) => {
  const replay = JSON.parse(readFileSync('../../tests/fixtures/poker-challenge-win.json', 'utf8'))
  const victory = {
    kind: 'random',
    seed: replay.config.seed,
    actions: replay.actions,
    status: 'win',
    ante: 8,
    round: 24,
  }
  const load = async (model: string, attempts: unknown[]) => {
    const raw = {
      kind: 'poker-challenge',
      version: 1,
      id: model,
      name: model,
      benchmark: benchmark.id,
      hash: benchmark.hash,
      config: { model },
      created: 1,
      endpointHash: '0'.repeat(64),
      turns: 240,
      input: 0,
      output: 0,
      progress: { challenge: replay.config.challengeId, attempts, note: '', summary: '' },
    }
    await page.getByLabel('导入试验').setInputFiles({
      name: 'play.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(raw)),
    })
  }
  await page.goto('lab/')
  await page.locator('astro-island:not([ssr])').waitFor()
  await load('invalid', [{ ...victory, actions: replay.actions.slice(0, -1) }])
  await expect(page.getByRole('status')).toContainText('导入失败')
  const practice = { ...victory, kind: 'practice' }
  const abandoned = {
    kind: 'practice',
    seed: 'A',
    actions: [],
    status: 'abandoned',
    ante: 1,
    round: 0,
  }
  for (const [name, attempts] of [
    ['practice-only', [practice]],
    ['third', [abandoned, victory]],
    ['first', [victory]],
    ['equal', [victory]],
  ] as const) {
    await load(name, [...attempts])
    await expect(page.locator('.record').filter({ hasText: name })).toHaveCount(1)
  }
  await page.goto(url + '?case=c_knife_1')
  await button(page, '通关排名').click()
  const rows = page.getByRole('table', { name: '通关排名' }).locator('tbody tr')
  await expect(rows).toHaveCount(3)
  await expect(rows.locator('td:first-child')).toHaveText(['1', '1', '3'])
  await expect(rows.locator('td:nth-child(3)')).toHaveText(['1', '1', '2'])
  await rows.last().getByRole('button', { name: '查看' }).click()
  await expect(page.getByRole('table', { name: '逐局记录' }).locator('tbody tr')).toHaveCount(2)
})

test('恢复已打到最终首领的记录，模型连续出牌后自动计分并锁定同配置', async ({ page }) => {
  await addProfiles(page)
  const replay = JSON.parse(readFileSync('../../tests/fixtures/poker-challenge-win.json', 'utf8'))
  const record = challengeRecordSchema.parse({
    kind: 'poker-challenge',
    version: 1,
    id: 'restored',
    name: '最终首领',
    benchmark: benchmark.id,
    hash: benchmark.hash,
    config: { model: 'fake-model', stream: false },
    created: 1,
    endpointHash: await sha(endpoint(base)),
    turns: 230,
    input: 1200,
    output: 200,
    progress: {
      challenge: replay.config.challengeId,
      attempts: [
        { kind: 'practice', seed: 'TEST', actions: [], status: 'abandoned', ante: 1, round: 0 },
        {
          kind: 'random',
          seed: replay.config.seed,
          actions: replay.actions.slice(0, -3),
          status: 'playing',
          ante: 8,
          round: 24,
        },
      ],
      note: '',
      summary: '',
    },
  })
  record.id = await challengeKey(record)
  await page.goto('lab/')
  await page.locator('astro-island:not([ssr])').waitFor()
  await page.getByLabel('导入试验').setInputFiles({
    name: 'final.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(record)),
  })
  await page
    .locator('.record')
    .filter({ hasText: record.name })
    .getByRole('link', { name: '查看' })
    .click()
  await expect(page.getByLabel('当前牌桌')).toContainText('底注 8')
  let requests = 0
  await page.route(base + '/chat/completions', async (route) => {
    const move = ++requests === 1
    if (move) expect(route.request().postData()).not.toContain(replay.config.seed)
    const message = move
      ? {
          role: 'assistant',
          tool_calls: replay.actions.slice(-3).map((action: unknown, i: number) => ({
            id: 'action-' + i,
            type: 'function',
            function: { name: 'poker_act', arguments: JSON.stringify(action) },
          })),
        }
      : { role: 'assistant', content: '已击败首领' }
    await route.fulfill({
      json: {
        choices: [{ message, finish_reason: move ? 'tool_calls' : 'stop' }],
        usage: { prompt_tokens: 100, completion_tokens: 20 },
      },
    })
  })
  const dialog = page.getByRole('dialog')
  await button(page, '继续挑战').click()
  await dialog.getByLabel('复用本地预设').selectOption('连接 A')
  await dialog.getByLabel('持续到通关').check()
  await button(page, '确认续跑').click()
  await expect(page.getByRole('status')).toContainText('已通关，最终成绩为 2 次')
  await expect(page.locator('.pc-usage')).toContainText('输入 1,400 Token · 输出 240 Token')
  await expect(button(page, '继续挑战')).toHaveCount(0)
  await button(page, '通关排名').click()
  await expect(page.getByRole('table', { name: '通关排名' }).locator('tbody tr')).toHaveCount(1)
  await page.reload()
  await expect(page.getByRole('button', { name: /刀锋之上 已通关/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await button(page, '模型测试').click()
  await dialog.getByLabel('复用本地预设').selectOption('连接 A')
  await button(page, '开始测试').click()
  await expect(dialog.getByRole('alert')).toContainText('成绩已锁定')
  expect(requests).toBe(2)
})
