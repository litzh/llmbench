import { structureIds, shortIds } from './structure-fixture'
import { expect, test, type Page } from '@playwright/test'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const ready = async (page: Page) => page.locator('astro-island:not([ssr])').waitFor()

test('从我的试验进入题库，按结构与标签筛选，重新加载或跨入口预览均不发起测试', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('navigation').getByText('我的试验').click()
  await page.getByRole('link', { name: '浏览题库' }).click()
  await expect(page.getByLabel('选择 Q0001')).toBeVisible()
  const groups = page.getByRole('group', { name: '按题组浏览' })
  const rows = page.locator('.wh-q-row label')
  const filter = (name: string) => groups.getByRole('button', { name, exact: true }).click()
  await expect(
    page.getByText('题目 · ' + (44 + structureIds.length), { exact: true }),
  ).toBeVisible()
  await expect(rows).toHaveCount(50)
  await filter('MRBench ' + structureIds.length)
  await expect(rows.first()).toContainText('Q0109')
  await expect(rows.nth(1)).toContainText('Q0110')
  await page.getByLabel('搜索题目').fill('Q0109 Q0115')
  await expect(rows).toHaveText([/折角支架/, /双柱窄廊/])
  await page.getByLabel('搜索题目').clear()
  await page.getByLabel('题型', { exact: true }).selectOption('image')
  await expect(rows).toHaveCount(Math.min(50, structureIds.length))
  await page.getByLabel('标签', { exact: true }).selectOption('短结构')
  await expect(rows).toHaveCount(Math.min(50, shortIds.length))
  await page.reload()
  await expect(rows).toHaveCount(Math.min(50, structureIds.length))
  await filter('BlackBox 42')
  await expect(rows).toHaveCount(42)
  await expect(rows.first()).toContainText('B01')
  await filter('全部 ' + (44 + structureIds.length))
  await page.getByLabel('搜索题目').fill('Q0109 B41')
  await expect(rows).toHaveCount(2)
  await expect(page.locator('.wh-q-list input:checked')).toHaveCount(0)
  for (const [id, url] of [
    ['Q0109', '/mrbench/?case=Q0109'],
    ['Q0107', '/blackbox/?case=41'],
  ]) {
    await button(page, '预览 ' + id).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('button', { name: '手动试玩' })).toBeEnabled()
    await expect(dialog.getByRole('link', { name: /打开专项评测/ })).toHaveAttribute(
      'href',
      '/llmbench/benchmarks' + url,
    )
    await page.keyboard.press('Escape')
  }
})

test('勾选 Q0109 与 B41 离线运行，两题同时完成', async ({ page }) => {
  await page.goto('harness/?bank=all')
  await page.getByLabel('搜索题目').fill('Q0109 B41')
  await expect(page.locator('.wh-q-row label')).toHaveCount(2)
  await page.getByLabel('选择 Q0109').check()
  await page.getByLabel('选择 Q0107').check()
  await expect(page.getByLabel('选择 Q0109')).toBeChecked()
  await expect(page.getByLabel('选择 Q0107')).toBeChecked()
  await button(page, '配置并测试').click()
  await button(page, '离线演示').click()
  await button(page, '开始测试').click()
  await expect(button(page, '比较成绩')).toBeEnabled()
  await expect(page.locator('.wh-ex-table tbody tr').filter({ hasText: '通过' })).toHaveCount(2)
  await button(page, '比较成绩').click()
  await expect(page.locator('.wh-ex-matrix tbody')).toContainText('2/2')
})

test('空间原创按原题号浏览，双视图和直接链接切换后仍匹配', async ({ page }) => {
  await page.goto('benchmarks/mrbench-hard/?bank=1&case=f241be4bab27ffae0b2e')
  await ready(page)
  const title = page.locator('.qarea h3').first()
  await expect(title).toContainText('M11 折返长环')
  await expect(page.locator('.views5 .objectView')).toHaveCount(5)
  await button(page, '放大图片').click()
  await expect(page.locator('img.zoom')).toHaveJSProperty('naturalHeight', 1490)
  await page.keyboard.press('Escape')
  await page.getByLabel('浏览题组').selectOption('focus')
  await expect(page.locator('.numbers button')).toHaveText(['M10', 'M11', 'M16'])
  await page.locator('.numbers button').last().click()
  await expect(title).toContainText('M16 连台叠架')
  await page.reload()
  await expect(page.getByLabel('浏览题组')).toHaveValue('focus')
  await expect(title).toContainText('M16 连台叠架')
  await expect(page.locator('.questionImg img')).toHaveJSProperty('naturalWidth', 542)
  await expect(page.getByRole('status')).toContainText('已归档')
  await expect(button(page, '测试所选 3 题')).toHaveCount(0)
  await expect(button(page, '模型测试')).toHaveCount(0)
})

test('黑盒批次、标签交集和手动进度相互独立，刷新保留筛选和测试范围', async ({ page }) => {
  await page.goto('benchmarks/blackbox/?case=41')
  await ready(page)
  await expect(page.locator('.bx-heading')).toContainText('黑白方块')
  await button(page, '调用 F').click()
  await button(page, '追加挑战 6').click()
  await expect(page.locator('.bx-list button > span')).toHaveText([
    '37',
    '38',
    '39',
    '40',
    '41',
    '42',
  ])
  await expect(page.locator('.bx-log')).toBeVisible()
  await button(page, '模型测试').click()
  await expect(page.getByLabel('测试范围')).toHaveValue('batch:challenge')
  await button(page, '关闭').click()
  await button(page, '极值策略 4').click()
  await expect(page.locator('.bx-list button > span')).toHaveText(['39', '40', '41', '42'])
  await page.reload()
  await expect(page.locator('.bx-heading')).toContainText('黑白方块')
  await expect(page.locator('.bx-list button')).toHaveCount(4)
  await button(page, '模型测试').click()
  await expect(page.getByLabel('测试范围')).toHaveValue('filtered')
  await expect(page.getByLabel('测试范围').locator('option:checked')).toHaveText(
    '追加挑战 · 当前筛选 · 4 题',
  )
})
