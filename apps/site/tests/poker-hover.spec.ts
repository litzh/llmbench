import { expect, test } from '@playwright/test'

test('到达率图表悬停和键盘切换时，整列保持透明且高亮跟随所选底注', async ({ page }) => {
  await page.goto('benchmarks/poker-rogue/')
  const fifth = page.getByRole('button', { name: /^底注 5，/ })
  const sixth = page.getByRole('button', { name: /^底注 6，/ })
  await fifth.hover()
  await expect(fifth).toHaveAttribute('aria-pressed', 'true')
  // Check the final color, not the first frame of the shared button transition.
  await fifth.evaluate((button) => button.getAnimations().forEach((animation) => animation.finish()))
  await expect(fifth).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(page.locator('.pk-focus')).toContainText('到达第 5 底注')
  const series = await page.locator('.pk-series').count()
  await expect(page.locator('.pk-series span:nth-of-type(5).picked')).toHaveCount(series)

  await fifth.press('Tab')
  await expect(sixth).toBeFocused()
  await expect(sixth).toHaveAttribute('aria-pressed', 'true')
  await expect(sixth).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(page.locator('.pk-focus')).toContainText('到达第 6 底注')
  await expect(page.locator('.pk-series span:nth-of-type(6).picked')).toHaveCount(series)
})
