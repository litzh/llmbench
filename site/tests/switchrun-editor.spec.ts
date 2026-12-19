import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

async function drag(page: Page, from: [number, number], to = from) {
  const canvas = page.locator('.editor canvas')
  await canvas.scrollIntoViewIfNeeded()
  const rect = (await canvas.boundingBox())!
  const width = Number(await canvas.getAttribute('width')) / 24
  const height = Number(await canvas.getAttribute('height')) / 24
  function point([x, y]: [number, number]) {
    return {
      x: rect.x + ((x + 0.5) * rect.width) / width,
      y: rect.y + ((y + 0.5) * rect.height) / height,
    }
  }
  const a = point(from),
    b = point(to)
  await page.mouse.move(a.x, a.y)
  await page.mouse.down()
  await page.mouse.move(b.x, b.y, { steps: 4 })
  await page.mouse.up()
}

test.beforeEach(async ({ page }) => {
  await page.goto('switchrun/')
  await button(page, '地图编辑器').click()
})

test('自制关卡支持可变尺寸、运动参数、选区复制和地图导入导出', async ({ page }) => {
  await page.getByLabel('地图宽度').fill('64')
  await page.getByLabel('地图高度').fill('32')
  await expect(button(page, '应用尺寸')).toBeDisabled()
  await page.getByLabel('地图宽度').fill('20')
  await page.getByLabel('地图高度').fill('12')
  await button(page, '空白地图').click()
  await button(page, '移动台').click()
  await page.getByLabel('移动方向').selectOption('y')
  await page.getByLabel('移动周期').selectOption('120')
  await drag(page, [5, 2])
  await expect(page.getByLabel('已使用资源')).toHaveText('10 / 100')
  await button(page, '选区').click()
  await drag(page, [5, 2], [6, 3])
  await button(page, '复制选区').click()
  await drag(page, [9, 1])
  await expect(page.getByLabel('已使用资源')).toHaveText('20 / 100')
  await button(page, '撤销').click()
  await expect(page.getByLabel('已使用资源')).toHaveText('10 / 100')
  await button(page, '重做').click()
  const done = page.waitForEvent('download')
  await button(page, '导出地图 JSON').click()
  const buffer = readFileSync(await (await done).path())
  const level = JSON.parse(buffer.toString())
  expect(level.rows).toHaveLength(12)
  expect(level.rows[0]).toHaveLength(20)
  expect(level.referenceFrames).toBeUndefined()
  expect(level.motion).toEqual(
    expect.arrayContaining([
      { x: 5, y: 2, axis: 'y', period: 120 },
      { x: 9, y: 1, axis: 'y', period: 120 },
    ]),
  )
  await button(page, '空白地图').click()
  await page
    .getByLabel('导入地图 JSON')
    .setInputFiles({ name: 'map.json', mimeType: 'application/json', buffer })
  await expect(page.getByLabel('已使用资源')).toHaveText('20 / 100')
  await page.getByLabel('导入地图 JSON').setInputFiles({
    name: 'bad.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...level, extra: true })),
  })
  await expect(page.getByRole('alert')).toContainText('未知字段')
  await expect(page.getByLabel('已使用资源')).toHaveText('20 / 100')
})

test('矩形填充支持整体撤销，未通过静态检查的地图可以保存草稿', async ({ page }) => {
  await button(page, '空白地图').click()
  await button(page, '尖刺').click()
  await button(page, '矩形').click()
  await drag(page, [2, 1], [13, 9])
  await expect(page.getByLabel('已使用资源')).toHaveText('108 / 100')
  await expect(button(page, '应用并试玩')).toBeDisabled()
  await expect(button(page, '导出地图 JSON')).toBeDisabled()
  await page.keyboard.press('Control+z')
  await expect(page.getByLabel('已使用资源')).toHaveText('0 / 100')
  await button(page, '擦除').click()
  await drag(page, [1, 12])
  await expect(page.locator('.ed-issues')).toContainText('稳定地面')
  await button(page, '保存草稿').click()
  await page.reload()
  await button(page, '地图编辑器').click()
  await button(page, '打开草稿').click()
  await expect(button(page, '应用并试玩')).toBeDisabled()
  await page.getByRole('button', { name: /稳定地面/ }).click()
  await expect(page.locator('.ed-status')).toContainText('X 1')
  await button(page, '岩石').click()
  await drag(page, [1, 12])
  await expect(button(page, '应用并试玩')).toBeEnabled()
  await button(page, '红色机关预览').click()
  await expect(button(page, '红色机关预览')).toHaveAttribute('aria-pressed', 'true')
  await button(page, '网格').click()
  await expect(button(page, '网格')).toHaveAttribute('aria-pressed', 'false')
  await page.setViewportSize({ width: 375, height: 812 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})
