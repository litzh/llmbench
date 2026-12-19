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
  await expect(page.getByRole('status')).toContainText('3598 帧')
  const issued = await zip(page, () => send.click())
  expect(Object.keys(issued).sort()).toEqual(keys)
  expect(JSON.parse(strFromU8(issued['map.json']))).toEqual(sample('map'))
  for (const k of keys) expect(strFromU8(issued[k])).toEqual(strFromU8(example[k]))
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
  const saved = await zip(page, () => button(page, '保存双方回放').click())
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
