import { test, expect } from '@playwright/test'

test('从首页进入听音复现，可在浏览器离线渲染示范曲并拿到 100 分', async ({ page }) => {
  await page.goto('./')
  await page.locator('astro-island:not([ssr])').waitFor()
  await page.locator('.benchmark[href$="/strudel-ear/"]').click()
  await page.locator('astro-island:not([ssr])').waitFor()

  await expect(page.getByRole('heading', { name: /听音复现/ })).toBeVisible()
  // 1 demo + 5 graded tracks
  await expect(page.locator('.se-track-list button')).toHaveCount(6)
  await expect(page.locator('.se-wave span')).toHaveCount(96)

  // Demo track comes prefilled with reference code; rendering & scoring in-browser should reach 100.0
  await page.getByRole('button', { name: '离线渲染并计算 4 维得分' }).click()
  await expect(page.getByRole('button', { name: /B · 我的渲染 \(100 分\)/ })).toBeVisible({
    timeout: 15000,
  })
  await expect(page.locator('.se-score-row.main b')).toHaveText('100.0')

  // Switch to sounds & rules tab
  await page.getByRole('tab', { name: '音色库与规则' }).click()
  await expect(page.locator('.se-sound-card')).toHaveCount(22)
})
