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

test('窄屏编辑器的文件操作和地块名称完整显示', async ({ page }) => {
  const controls = page.locator('.editor .titlebar .actions > *, .ed-palette button')
  await expect(page.getByLabel('导入地图 JSON')).toBeAttached()
  for (const width of [320, 375, 390, 480]) {
    await page.setViewportSize({ width, height: 820 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    const clipped = await controls.evaluateAll((buttons) =>
      buttons
        .filter(
          (el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1,
        )
        .map((el) => el.textContent),
    )
    expect(clipped, width + 'px').toEqual([])
  }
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

test('改名合并为一步，相同地块不占用撤销，丢失指针捕获仍可撤销', async ({ page }) => {
  await button(page, '空白地图').click()
  const name = page.getByLabel('地图名称')
  await name.pressSequentially('ABCD')
  await drag(page, [5, 12])
  await button(page, '撤销').click()
  await expect(name).toHaveValue('自制关卡')
  await button(page, '重做').click()
  await button(page, '矩形').click()
  const canvas = page.locator('.editor canvas')
  const box = (await canvas.boundingBox())!
  await canvas.evaluate((c) => {
    c.addEventListener(
      'gotpointercapture',
      (event) => {
        c.setAttribute('data-pointer', String((event as PointerEvent).pointerId))
      },
      { once: true },
    )
  })
  await page.mouse.move(box.x + 50, box.y + 50)
  await page.mouse.down()
  await page.mouse.move(box.x + 55, box.y + 55)
  await canvas.evaluate((c) => c.releasePointerCapture(Number(c.getAttribute('data-pointer'))))
  await page.mouse.move(0, 0)
  await page.mouse.up()
  await expect(button(page, '矩形')).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Control+z')
  await expect(name).toHaveValue('自制关卡')
})

test('退出编辑器与覆盖草稿前可取消，连续应用不会覆盖已有自制关卡', async ({ page }) => {
  const name = page.getByLabel('地图名称')
  await name.fill('第一张')
  await button(page, '保存草稿').click()
  await name.fill('第二张')
  const prompts: string[] = []
  page.on('dialog', async (dialog) => {
    prompts.push(dialog.message())
    await dialog.dismiss()
  })
  await button(page, '保存草稿').click()
  await button(page, '取消').click()
  expect(prompts[0]).toContain('覆盖')
  expect(prompts[1]).toContain('放弃')
  await expect(name).toHaveValue('第二张')
  await button(page, '应用并试玩').click()
  await button(page, '地图编辑器').click()
  await button(page, '打开草稿').click()
  await expect(name).toHaveValue('第一张')
  await button(page, '应用并试玩').click()
  await expect(page.locator('h1')).toHaveText('第一张')
  await button(page, '上一关').click()
  await expect(page.locator('h1')).toHaveText('第二张')
})
