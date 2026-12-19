import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { sprint } from '../../packages/engine/switchrun/solutions.ts'

test('折返时再次触发同一个开关，拖动或单步回放可恢复前一帧', async ({ page }) => {
  await page.goto('switchrun/?level=2')
  await expect(page.getByRole('heading', { name: '折返峡谷' })).toBeVisible()
  await page.getByRole('button', { name: '红色切换 · 第 346 帧' }).click()
  await expect(page.locator('.signal').first()).toHaveText('红 −')
  await page.keyboard.press('ArrowLeft')
  await expect(page.locator('.signal').first()).toHaveText('红 +')
  await page.getByRole('button', { name: '下一帧' }).click()
  await expect(page.getByLabel('回放进度')).toHaveValue('346')
  await page.getByLabel('回放速度').selectOption('2')
  await page.getByRole('button', { name: '继续' }).click()
  await expect(page.locator('.result')).toContainText('554 帧')
  await page.getByRole('button', { name: '重新播放' }).click()
  await expect(page.getByRole('button', { name: '暂停' })).toBeVisible()
  await page.keyboard.press('Space')
  await expect(page.locator('.result')).toHaveCount(0)
})

test('地图和解法独立下载，拒绝无效解法，验证原始解法后重放', async ({ page }) => {
  await page.goto('switchrun/')
  const files = page.getByRole('button', { name: '关卡文件' })
  await files.click()
  async function get(name: string) {
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name }).click()
    return readFileSync(await (await download).path())
  }
  const map = await get('下载地图')
  const solution = await get('下载解法')
  expect(Object.keys(JSON.parse(map.toString())).sort()).toEqual([
    'name',
    'referenceFrames',
    'rows',
    'version',
  ])
  await page
    .getByLabel('导入地图')
    .setInputFiles({ name: 'map.json', mimeType: 'application/json', buffer: map })
  await expect(page.getByRole('button', { name: '解法回放' })).toBeDisabled()
  await files.click()
  const input = page.getByLabel('验证并回放解法')
  await input.setInputFiles({
    name: 'bad.json',
    mimeType: 'application/json',
    buffer: Buffer.from('[[1,2]]'),
  })
  await expect(page.getByRole('alert')).toContainText('未能通关')
  await input.setInputFiles({ name: 'ok.json', mimeType: 'application/json', buffer: solution })
  await expect(page.getByLabel('回放进度')).toHaveAttribute('max', '362')
  await page.setViewportSize({ width: 375, height: 812 })
  await page.getByRole('button', { name: '轨迹' }).click()
  await expect(page.getByRole('button', { name: '轨迹' })).toHaveAttribute('aria-pressed', 'true')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('编辑、试玩、录制与自主回放', async ({ page }) => {
  await page.goto('switchrun/')
  await page.getByRole('button', { name: '地图编辑器' }).click()
  await page.getByRole('button', { name: '空白地图' }).click()
  await page.getByRole('button', { name: '终点' }).click()
  const canvas = page.locator('.editor canvas')
  const size = await canvas.boundingBox()
  await canvas.click({ position: { x: (4.5 * size!.width) / 34, y: (11.5 * size!.height) / 14 } })
  await page.getByRole('button', { name: '应用并试玩' }).click()
  await page.keyboard.down('ArrowRight')
  await expect(page.locator('.result')).toContainText('通关成功')
  await page.keyboard.up('ArrowRight')
  await page.getByRole('button', { name: '查看我的回放' }).click()
  await page.getByRole('button', { name: '播放解法' }).click()
  await expect(page.locator('.result')).toContainText('通关成功')
})

test('双回放独立停在终点，帧分析、跟随与角色切换可用', async ({ page }) => {
  await page.goto('switchrun/?compare=1')
  await expect(page.locator('.race')).toContainText('金色 284 帧')
  await page.getByRole('button', { name: '帧分析' }).click()
  await page.getByRole('button', { name: '153 · 蓝切换' }).click()
  await expect(page.getByLabel('回放进度')).toHaveValue('153')
  await expect(page.locator('.position')).toHaveCount(2)
  await page.getByRole('button', { name: '切换角色跟随' }).click()
  await expect(page.locator('canvas')).toHaveAttribute('width', '432')
  await page.getByLabel('目标帧').fill('361')
  await page.getByRole('button', { name: '跳转' }).click()
  await page.getByRole('button', { name: '下一帧' }).click()
  await expect(page.locator('.result')).toContainText('相差 78 帧')
  await page.getByLabel('选择关卡').selectOption('3')
  await expect(page.getByRole('heading', { name: '星港升降梯' })).toBeVisible()
  await expect(page.locator('canvas')).toHaveAttribute('width', '624')
  await expect(page.getByLabel('回放进度')).toHaveAttribute('max', '274')
})

test('外部解法对比时主路线可先到达，地图绑定不匹配会拒绝', async ({ page }) => {
  await page.goto('switchrun/')
  const files = page.getByRole('button', { name: '关卡文件' })
  await files.click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '下载解法' }).click()
  const replay = JSON.parse(readFileSync(await (await download).path(), 'utf8'))
  const other = page.getByLabel('导入对比解法')
  const file = (data: unknown) => ({
    name: 'other.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(data)),
  })
  await other.setInputFiles(file({ ...replay, mapId: 'different' }))
  await expect(page.getByRole('alert')).toContainText('地图不匹配')
  await other.setInputFiles(file({ ...replay, moves: [[40, 0], ...replay.moves] }))
  await expect(page.getByRole('button', { name: '同屏对比' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(page.getByLabel('回放进度')).toHaveAttribute('max', '402')
  await page.getByRole('button', { name: '帧分析' }).click()
  await page.getByLabel('目标帧').fill('362')
  await page.getByRole('button', { name: '跳转' }).click()
  await expect(page.locator('.result')).toHaveCount(0)
  await page.getByRole('button', { name: '继续' }).click()
  await expect(page.locator('.result')).toContainText('相差 40 帧')
})

test('挑战链接无解法时等待输入，聚焦按钮后空格可原生切关', async ({ page }) => {
  await page.goto('switchrun/?example=practice-1&play=1')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await expect(button('手动挑战')).toHaveAttribute('aria-pressed', 'true')
  await expect(button('开始挑战')).toBeVisible()
  await expect(page.locator('.frames')).toHaveText('0 帧')
  await button('下一关').focus()
  await page.keyboard.press('Space')
  await expect(page.getByRole('heading', { name: '折返峡谷' })).toBeVisible()
  await expect(button('解法回放')).toBeDisabled()
  await expect(page.locator('.frames')).toHaveText('0 帧')
  await button('查看示例解法').click()
  await expect(page.getByLabel('回放进度')).toBeVisible()
  await expect(button('解法回放')).toBeEnabled()
  await button('上一关').click()
  await expect(button('解法回放')).toBeDisabled()
  await button('下一关').click()
  await expect(button('解法回放')).toBeEnabled()
})

test('多次导入主解法后仍能查看教学原解', async ({ page }) => {
  await page.goto('switchrun/')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  for (const moves of [sprint, [[5, 0], ...sprint]]) {
    await button('关卡文件').click()
    await page.getByLabel('验证并回放解法').setInputFiles({
      name: 'solution.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(moves)),
    })
    await expect(page.getByRole('dialog')).toHaveCount(0)
  }
  const progress = page.getByLabel('回放进度')
  await expect(progress).toHaveAttribute('max', '289')
  await button('回放示例解法').click()
  await expect(progress).toHaveAttribute('max', '362')
  await button('导入解法').click()
  await expect(progress).toHaveAttribute('max', '289')
})
