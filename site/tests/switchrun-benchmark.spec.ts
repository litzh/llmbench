import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { strFromU8, unzipSync } from 'fflate'

const folder = '../content/benchmarks/switchrun/examples/dusk-corridor/'
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const input = (page: Page, name: string) => page.getByLabel(name, { exact: true })
const sample = (file: string) => JSON.parse(readFileSync(folder + file + '.json', 'utf8'))
const file = (data: unknown) => ({
  name: 'test.json',
  mimeType: 'application/json',
  buffer: Buffer.from(JSON.stringify(data)),
})
const zip = async (page: Page, trigger: () => Promise<void>) => {
  const download = page.waitForEvent('download')
  await trigger()
  return unzipSync(readFileSync(await (await download).path()))
}
const bench = 'benchmarks/switchrun/'

for (const [map, name] of [
  ['switchback-clocktower', '作者回放'],
  ['dusk-corridor', '双路线回放'],
]) {
  test(name + '在首次动画时间戳早于点击时仍从起点向前播放', async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(bench + '?example=' + map + '#example')
    const stage = page.getByRole('region', { name })
    await expect(stage).toBeVisible()
    await button(page, '播放画面').evaluate((play: HTMLButtonElement) => {
      // The browser can deliver the current display frame's timestamp after the click.
      const first = performance.now() - 2
      const raf = window.requestAnimationFrame.bind(window)
      window.requestAnimationFrame = (callback) => {
        window.requestAnimationFrame = raf
        return raf(() => callback(first))
      }
      play.click()
    })
    await expect(input(page, '对局进度')).toHaveValue(/^[1-9]\d*$/)
    await button(page, '暂停回放').click()
    await expect(stage.locator('canvas')).toBeVisible()
    expect(errors).toEqual([])
  })
}

test('默认隐藏参考成绩，切换任务包不改变评测规则，浏览历史成绩不会切换发包模式', async ({
  page,
}) => {
  const requests: string[] = []
  page.on('request', (r) => requests.push(r.url()))
  await page.goto(bench)
  await expect(button(page, '如何测试')).toHaveAttribute('aria-pressed', 'true')
  await expect(button(page, '隐藏参考成绩')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('status')).toContainText('参考成绩已隐藏')
  await expect(page.locator('.sr-steps')).not.toContainText('3598')
  await expect(page.locator('.sr-prompt')).not.toContainText('referenceFrames')
  const download = () => zip(page, () => page.getByRole('link', { name: '下载解题包' }).click())
  const hidden = await download()
  expect(JSON.parse(strFromU8(hidden['map.json']))).not.toHaveProperty('referenceFrames')
  await button(page, '提交成绩').click()
  await expect(page.locator('.sr-no-results')).toContainText('隐藏赛道暂无提交')
  expect(requests.filter((x) => /\/(author|solver|review|map-public)\.json/.test(x))).toEqual([])
  await button(page, '查看公开赛道（1）').click()
  await expect(page.locator('.sr-results')).toContainText('Gemini Helium')
  await page.getByRole('link', { name: '折返钟塔' }).click()
  await expect(page.locator('.sr-results')).toContainText('Kimi-K3.1-Pro')
  await expect(button(page, '公开参考成绩')).toHaveAttribute('aria-pressed', 'true')
  await button(page, '如何测试').click()
  await expect(button(page, '隐藏参考成绩')).toHaveAttribute('aria-pressed', 'true')
  await button(page, '公开参考成绩').click()
  await expect(page.getByRole('status')).toContainText('1194 帧')
  await expect(page.locator('.sr-prompt')).toContainText('referenceFrames')
  await page.getByRole('link', { name: '暮色回廊' }).click()
  await expect(page.getByRole('status')).toContainText('3598 帧')
  const visible = await download()
  expect(JSON.parse(strFromU8(visible['map.json']))).toEqual(sample('map'))
  for (const key of Object.keys(hidden)) {
    if (!['map.json', 'TASK.md'].includes(key))
      expect(strFromU8(visible[key])).toEqual(strFromU8(hidden[key]))
  }
  await button(page, '隐藏参考成绩').click()
  await input(page, 'B 的解法 solution.json').setInputFiles(folder + 'solver.json')
  await button(page, '验证并对比').click()
  await expect(page.locator('.sr-times')).toContainText('B 快 15 帧')
  const saved = await zip(page, () => button(page, '保存双方回放').click())
  expect(JSON.parse(strFromU8(saved['test.json']))).toMatchObject({
    mode: 'hidden',
    execution: { reference_frames_visible: false },
    usage: {},
  })
  await button(page, '公开参考成绩').click()
  await expect(page.locator('.sr-times')).toHaveCount(0)
  await expect(button(page, '保存双方回放')).toHaveCount(0)
  await page.getByRole('link', { name: '亲自挑战' }).click()
  await expect(page.locator('.readout.ref')).toContainText('00:59.967')
})

test('折返钟塔可从首页找到并单人回放，下载题包与手动挑战均对应当前地图', async ({ page }) => {
  const missing: string[] = []
  page.on('response', (response) => {
    if (response.status() >= 400) missing.push(response.url())
  })
  await page.goto('./')
  await page.locator('astro-island:not([ssr])').waitFor()
  await page.getByLabel('搜索评测').fill('折返钟塔')
  await page.locator('.benchmark').click()
  await expect(page).toHaveURL(/example=switchback-clocktower/)
  const stage = page.getByRole('region', { name: '作者回放' })
  await expect(stage).toContainText('Gemini Helium')
  await expect(stage).toContainText('1194 帧')
  await expect(page.getByRole('link', { name: 'B 的解法' })).toHaveCount(0)
  await expect(page.locator('.sr-code')).toHaveCount(0)
  for (const value of [
    '11 分 56 秒（716 秒）',
    '225,317',
    '5,553,776',
    '5,779,093',
    '96.10%',
    '92,641',
    '317,958',
    '5,871,734',
    '143,765',
    '18,656',
  ])
    await expect(page.locator('.sr-creator')).toContainText(value)
  await button(page, '播放画面').click()
  await expect(button(page, '暂停回放')).toBeVisible()
  await expect(stage).toBeInViewport({ ratio: 0.95 })
  await page.getByRole('button', { name: /踩怪反弹.*1128/ }).click()
  await expect(input(page, '对局进度')).toHaveValue('1128')
  await button(page, '播放回放').click()
  await expect(input(page, '对局进度')).toHaveValue('1194')
  const files = await zip(page, () => page.getByRole('link', { name: '下载解题包' }).click())
  const map = JSON.parse(strFromU8(files['map.json']))
  expect(map.name).toBe('折返钟塔')
  expect(map).not.toHaveProperty('referenceFrames')
  await button(page, '提交成绩').click()
  await expect(page.locator('.sr-no-results')).toContainText('隐藏赛道暂无提交')
  await button(page, '公开参考成绩').click()
  await expect(page.locator('.sr-results')).toContainText('Kimi-K3.1-Pro')
  await expect(page.locator('.sr-results')).not.toContainText('Gemini Helium')
  await button(page, '如何测试').click()
  await expect(page.getByRole('status')).toContainText('折返钟塔')
  await page.getByRole('link', { name: '亲自挑战' }).click()
  await expect(page.getByRole('heading', { name: '折返钟塔' })).toBeVisible()
  await expect(button(page, '解法回放')).toBeDisabled()
  await page.getByRole('link', { name: '返回 SwitchRun 评测' }).click()
  await page.setViewportSize({ width: 360, height: 820 })
  await expect(stage).toBeVisible()
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(360)
  await page.getByRole('link', { name: '暮色回廊' }).click()
  await expect(page.locator('.sr-times')).toContainText('B 快 15 帧')
  expect(missing).toEqual([])
})

test('Kimi 在已知参考成绩下追平折返钟塔作者，展示分段、用量和解法复盘', async ({ page }) => {
  const id = 'kimi-k3.1-pro-high-pi'
  await page.goto('models/')
  const row = page.locator('a.modelrow[href$="/switchrun/?run=' + id + '"]')
  await expect(row).toContainText('1194 帧')
  await row.click()
  const score = page.getByRole('region', { name: '提交成绩' })
  for (const value of ['Kimi-K3.1-Pro', 'pi 1.10.0', 'high', '公开参考成绩', '19.900 秒', '平局'])
    await expect(score).toContainText(value)
  await expect(score).not.toContainText('示例 B')
  const stage = page.getByRole('region', { name: '双路线回放' })
  await expect(stage).toContainText('折返钟塔')
  await expect(stage).toContainText('A Gemini Helium')
  await expect(stage).toContainText('B Kimi-K3.1-Pro')
  await expect(stage).toContainText('平局')
  await page.getByRole('button', { name: /红色开关.*320.*290/ }).click()
  await expect(input(page, '对局进度')).toHaveValue('290')
  await page.getByRole('button', { name: /红色开关.*1162.*1162/ }).click()
  await button(page, '播放回放').click()
  await expect(input(page, '对局进度')).toHaveValue('1194')
  const details = page.locator('.runDetails')
  for (const text of [
    '41 分 27.025 秒',
    '207',
    '218,829',
    '25,779,708',
    '78,505',
    '43,149',
    '26,077,042',
    '31 分 55 秒',
  ])
    await expect(details).toContainText(text)
  await expect(details.locator('dt:has-text("缓存写入 Token") + dd')).toHaveText('0')
  await expect(page.locator('.sr-analysis')).toContainText('1,443 帧')
  const file = page.waitForEvent('download')
  await page.getByRole('link', { name: 'Kimi-K3.1-Pro 的解法' }).click()
  expect(readFileSync(await (await file).path())).toEqual(
    readFileSync('../content/benchmarks/switchrun/runs/' + id + '/solution.json'),
  )
  await page.setViewportSize({ width: 360, height: 820 })
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(360)
  await button(page, '示例对局').click()
  await expect(page.getByRole('region', { name: '作者回放' })).toBeVisible()
})

test('模型页直达 Gemini Helium 的提交，成绩、解题用量与示例分开', async ({ page }) => {
  const id = 'gemini-helium-high-antigravity-cli'
  await page.goto('models/')
  const row = page.locator('a.modelrow[href$="/switchrun/?run=' + id + '"]')
  await expect(row).toContainText('Gemini Helium')
  await expect(row).toContainText('3584 帧')
  await row.click()
  await expect(button(page, '提交成绩')).toHaveAttribute('aria-pressed', 'true')
  const score = page.getByRole('region', { name: '提交成绩' }).locator('[aria-current]')
  await expect(score).toContainText('公开参考成绩')
  for (const text of ['Gemini Helium', '3584 帧', '59.733 秒', '快 14 帧', '慢 1 帧'])
    await expect(score).toContainText(text)
  const details = page.locator('.runDetails')
  for (const text of [
    'antigravity-cli 1.6.0',
    'high',
    '18 分（1,080 秒）',
    '315,474',
    '10,262,396',
    '10,577,870',
    '162,586',
    '10,740,456',
    '97.0%',
    '232,512',
  ])
    await expect(details).toContainText(text)
  await expect(details.locator('dt:has-text("模型调用次数") + dd')).toHaveText('82')
  await expect(details.locator('dt:has-text("工具调用次数") + dd')).toHaveText('84')
  await expect(details).not.toContainText('开发局数')
  const file = page.waitForEvent('download')
  await page.getByRole('link', { name: 'Gemini Helium 的解法' }).click()
  expect(readFileSync(await (await file).path())).toEqual(
    readFileSync('../content/benchmarks/switchrun/runs/' + id + '/solution.json'),
  )
  await page.getByRole('button', { name: /终点.*3598.*3584/ }).click()
  await expect(input(page, '对局进度')).toHaveValue('3584')
  await button(page, '播放回放').click()
  await expect(input(page, '对局进度')).toHaveValue('3598')
  await button(page, '示例对局').click()
  await expect(page.locator('.sr-times')).toContainText('B 快 15 帧')
  await page.setViewportSize({ width: 360, height: 820 })
  await button(page, '提交成绩').click()
  await expect(page.locator('.sr-times')).toContainText('Gemini Helium')
  await expect(page.locator('.sr-code')).toHaveCount(0)
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(360)
})

test('首页可搜索示例，支持分段跳转、同屏播放、代码及无解法的独立挑战', async ({ page }) => {
  await page.goto('./')
  await page.locator('astro-island:not([ssr])').waitFor()
  await page.getByLabel('搜索评测').fill('暮色回廊')
  await expect(page.locator('.benchmark')).toHaveCount(1)
  await page.locator('.benchmark').click()
  const stage = page.getByRole('region', { name: '双路线回放' })
  await expect(stage).toContainText('B 快 15 帧')
  await page.getByRole('button', { name: /红色开关.*3050.*3055/ }).click()
  const slider = input(page, '对局进度')
  await expect(slider).toHaveValue('3050')
  await button(page, '下一帧').click()
  await expect(slider).toHaveValue('3051')
  await button(page, '跟随角色').click()
  await expect(stage.locator('canvas')).toHaveAttribute('width', '432')
  await button(page, '显示轨迹').click()
  await input(page, '回放速度').selectOption('4')
  await button(page, '播放回放').click()
  await expect(slider).toHaveValue('3598', { timeout: 6500 })
  await expect(button(page, '播放画面')).toContainText('重新播放')
  await page.locator('.sr-code summary').click()
  await expect(page.locator('.sr-code pre')).toContainText('function run(')
  await page.getByRole('link', { name: '亲自挑战' }).click()
  await expect(page.getByRole('heading', { name: '暮色回廊' })).toBeVisible()
  await expect(button(page, '解法回放')).toBeDisabled()
  await expect(button(page, '手动挑战')).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('link', { name: '返回 SwitchRun 评测' }).click()
  await page.getByRole('link', { name: '地图编辑器' }).click()
  await expect(button(page, '空白地图')).toBeVisible()
})

test('盲测发包必须先验证，重算时间，导入后可对比并下载双方 JSON', async ({ page }) => {
  await page.goto(bench + '#test')
  const example = await zip(page, () => page.getByRole('link', { name: '下载解题包' }).click())
  const keys = [
    'TASK.md',
    'SDK.md',
    'RULES.md',
    'map.json',
    'package.json',
    'submission/',
    'sdk/check.ts',
    'sdk/game.ts',
    'sdk/judge.ts',
    'sdk/sdk.ts',
  ].sort()
  expect(Object.keys(example).sort()).toEqual(keys)
  await button(page, '新建地图').click()
  const creator = await zip(page, () => page.getByRole('link', { name: '下载出题包' }).click())
  expect(creator['examples/create.ts']).toBeDefined()
  const send = button(page, '生成解题包')
  await expect(send).toBeDisabled()
  const map = input(page, 'A 的地图 map.json'),
    proof = input(page, 'A 的解法 solution.json')
  await map.setInputFiles(file({ ...sample('map'), referenceFrames: 1 }))
  await proof.setInputFiles(file([[1, 0]]))
  await button(page, '验证出题者解法').click()
  await expect(page.getByRole('alert')).toContainText('未能通关')
  await expect(send).toBeDisabled()
  await proof.setInputFiles(folder + 'author.json')
  await button(page, '验证出题者解法').click()
  await expect(page.getByRole('status')).toContainText('参考成绩已隐藏')
  const issued = await zip(page, () => send.click())
  expect(Object.keys(issued).sort()).toEqual(keys)
  expect(JSON.parse(strFromU8(issued['map.json']))).not.toHaveProperty('referenceFrames')
  for (const k of keys) expect(strFromU8(issued[k])).toEqual(strFromU8(example[k]))
  await button(page, '公开参考成绩').click()
  await expect(page.getByRole('status')).toContainText('3598 帧')
  const visible = await zip(page, () => send.click())
  expect(JSON.parse(strFromU8(visible['map.json']))).toEqual(sample('map'))
  expect(strFromU8(visible['TASK.md'])).toContain('公开参考成绩')
  const b = input(page, 'B 的解法 solution.json')
  await b.setInputFiles(file({ ...sample('solver'), mapId: 'other' }))
  await button(page, '验证并对比').click()
  await expect(page.getByRole('alert')).toContainText('地图不匹配')
  await b.setInputFiles(folder + 'solver.json')
  await button(page, '验证并对比').click()
  await expect(page.locator('.sr-times')).toContainText('B 快 15 帧')
  await button(page, '评测说明').click()
  await expect(page.getByText('如何判定成绩')).toBeVisible()
  await button(page, '如何测试').click()
  await page.locator('.sr-timing summary').click()
  await input(page, '首次通关耗时（秒）').fill('22.5')
  await input(page, '最终提交耗时（秒）').fill('20')
  await expect(button(page, '保存双方回放')).toBeDisabled()
  await input(page, '最终提交耗时（秒）').fill('42')
  await expect(page.locator('.sr-timing')).toContainText('首次通关后用时 19.5 秒')
  const saved = await zip(page, () => button(page, '保存双方回放').click())
  expect(JSON.parse(strFromU8(saved['test.json']))).toEqual({
    mode: 'public',
    mapId: sample('solver').mapId,
    execution: { reference_frames_visible: true },
    usage: { first_pass_seconds: 22.5, elapsed_seconds: 42 },
  })
  for (const f of ['map', 'author', 'solver'])
    expect(JSON.parse(strFromU8(saved[f + '.json']))).toEqual(sample(f))
  await map.setInputFiles(file(sample('map')))
  await expect(send).toBeDisabled()
  await expect(page.locator('.sr-stage')).toHaveCount(0)
})

test('从新建实验进入使用说明，手机端示例、发包和规则页面不越界', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 820 })
  await page.goto('./')
  await page.locator('astro-island:not([ssr])').waitFor()
  await button(page, '新建实验').click()
  await page.getByRole('button', { name: /SwitchRun/ }).click()
  await expect(button(page, '如何测试')).toHaveAttribute('aria-pressed', 'true')
  for (const name of ['新建地图', '评测说明', '示例对局']) {
    await button(page, name).click()
    await expect(button(page, name)).toHaveAttribute('aria-pressed', 'true')
    expect(await page.evaluate(() => document.body.scrollWidth), name).toBeLessThanOrEqual(360)
  }
})
