import { expect, test, type Page } from '@playwright/test'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const projects = [
  ['switchmaze', 'Q0118', 40],
  ['blackbox', 'Q0005', 42],
  ['mrbench', 'Q0109', 9],
] as const

test('三个项目的选题、翻页、题面和测试入口共用同一版式，范围锁定当前题', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 898 })
  const coords = []
  const posts: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'POST') posts.push(r.url())
  })
  for (const [project, id, count] of projects) {
    await page.goto('tests/' + project + '/')
    await expect(page.locator('.fc-ident code')).toHaveText(id)
    await expect(page.locator('.fc-list button')).toHaveCount(count)
    await expect(page.locator('.fc-list button[aria-current] code')).toHaveText(id)
    await expect(page.locator('.fc-tabs .tabs button')).toHaveText(['题目', '测试记录', '评测说明'])
    await expect(button(page, '上一题')).toBeDisabled()
    await page.evaluate(() => document.fonts.ready)
    coords.push(
      await page.evaluate(() =>
        ['.fc-rail', '.fc-header', '.fc-controls', '.fc-tabs', '.fc-stem', '.fc-stage'].map(
          (selector) => {
            const { x, y, width } = document.querySelector(selector)!.getBoundingClientRect()
            return [Math.round(x), Math.round(y), Math.round(width)]
          },
        ),
      ),
    )
    await button(page, '完整题面').click()
    await expect(page.getByRole('dialog')).toContainText(id)
    await page.keyboard.press('Escape')
    await button(page, '下一题').click()
    const second = await page.locator('.fc-ident code').innerText()
    expect(second).not.toBe(id)
    await expect(page).toHaveURL(new RegExp('case=' + second))
    await button(page, '测试本题').click()
    const dialog = page.getByRole('dialog')
    const choices = dialog.getByLabel('测试范围').locator('option')
    await expect(choices).toHaveCount(1)
    await expect(choices).toContainText(second)
    await page.keyboard.press('Escape')
    await button(page, '上一题').click()
    await button(page, '评测说明').click()
    await expect(page.locator('.fc-sheet>.prose')).toBeVisible()
    await button(page, '测试记录').click()
    await expect(page.locator('.fc-record-list')).toBeVisible()
    if (project === 'switchmaze') await expect(page.locator('.fc-record')).toHaveCount(3)
    await button(page, '题目').click()
    await expect(page.locator('.fc-stage')).toBeVisible()
  }
  expect(coords[1]).toEqual(coords[0])
  expect(coords[2]).toEqual(coords[0])
  expect(posts).toEqual([])
})

test('首页题号直达、迷宫过滤与回放、手动进度保留', async ({ page }) => {
  await page.goto('./')
  await page.locator('astro-island:not([ssr])').waitFor()
  await page.getByLabel('搜索正式题目').fill('Q0145')
  await page.locator('.fc-hits a').click()
  await expect(page.locator('.fc-ident')).toContainText('迷宫 28')
  await page.getByLabel('筛选难度').selectOption('专家')
  await page.getByLabel('筛选标签').selectOption('含松发')
  await expect(page.locator('.fc-list button')).toHaveCount(5)
  await button(page, '测试记录').click()
  await page.locator('.fc-record').filter({ hasText: 'Sol' }).click()
  await expect(page.getByLabel('回放步数')).toHaveValue('45')
  await page.goto('tests/switchmaze/?case=maze-06')
  await expect(page.locator('.fc-ident code')).toHaveText('Q0123')
  await page.keyboard.press('ArrowLeft')
  await expect(page.locator('.sm-view')).toContainText('已走 1 步')
  await button(page, '测试记录').click()
  await page.keyboard.press('ArrowRight')
  await button(page, '题目').click()
  await expect(page.locator('.sm-view')).toContainText('已走 1 步')
  await page.getByLabel('搜索题目').fill('Q9999')
  await expect(page.getByText('没有匹配的题目')).toBeVisible()
  await button(page, '清空筛选').click()
  await expect(page.locator('.fc-list button')).toHaveCount(40)
})

test('黑盒可单题查询，MRBench 切换输入和问题保留全局编号与深链', async ({ page }) => {
  await page.goto('tests/blackbox/')
  await button(page, '调用 F').click()
  await expect(button(page, '领取试卷')).toBeEnabled()
  await button(page, '测试记录').click()
  await button(page, '题目').click()
  await expect(button(page, '领取试卷')).toBeEnabled()
  await page.locator('.fc-projects').getByText('MRBench').click()
  await expect(page.locator('.objectView')).toHaveCount(5)
  await page.getByLabel('选择问题').selectOption('count')
  await expect(page.locator('.fc-ident code')).toHaveText('Q0109')
  await expect(page).toHaveURL(/variant=count-original/)
  await page.getByLabel('选择输入').selectOption({ index: 1 })
  const mode = await page.getByLabel('选择输入').inputValue()
  await page.reload()
  await expect(page.getByLabel('选择问题')).toHaveValue('count')
  await expect(page.getByLabel('选择输入')).toHaveValue(mode)
  await expect(page.locator('.fc-ident code')).toHaveText('Q0109')
})

test('窄屏使用同一个折叠题单，全部正式题库无水平溢出', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 820 })
  for (const [project] of projects) {
    await page.goto('tests/' + project + '/')
    await expect(page.locator('.fc-stage')).toBeVisible()
    await page.locator('.fc-expand').click()
    await expect(page.locator('.fc-list')).toBeVisible()
    await page.locator('.fc-list button').nth(1).click()
    await expect(page.locator('.fc-list')).toBeHidden()
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      project,
    ).toBeLessThanOrEqual(360)
  }
})
