import { test, expect } from '@playwright/test'
test('各发题入口预选项目，保留两种在线 API 和魔金永的独立提示词', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 840 })
  for (const [url, id] of [
    ['benchmarks/switchrun/#test', 'switchrun'],
    ['benchmarks/switchrun/#designer', 'switchrun-designer'],
    ['benchmarks/poker-rogue/#rules', 'poker-rogue'],
    ['benchmarks/blackbox/', 'blackbox'],
    ['benchmarks/mrbench/', 'mrbench'],
    ['benchmarks/mrbench-projection/', 'mrbench-projection'],
    ['arena/', 'arena'],
  ]) {
    await page.goto(url)
    await page.locator('astro-island:not([ssr])').waitFor()
    if (id === 'arena') await page.getByRole('button', { name: '对战规则' }).click()
    const guide = page.locator('.local-guide')
    const online = id === 'blackbox' || id.startsWith('mrbench')
    if (online) await guide.locator('summary').click()
    await expect(guide.getByRole('link', { name: '打开本地控制台' })).toHaveAttribute(
      'href',
      'http://127.0.0.1:6101/?project=' + id,
    )
    await expect(guide.locator('pre')).toContainText('npm run bench:serve')
    if (id === 'switchrun' || id === 'switchrun-designer') {
      const link = guide.getByRole('link', { name: 'GitHub 手动测试指南' })
      await expect(link).toBeVisible()
      expect(decodeURI((await link.getAttribute('href'))!)).toBe(
        'https://github.com/litzh/llmbench/blob/master/domains/switchrun/README.md#' +
          (id === 'switchrun' ? '向模型发题' : '准备候选地图'),
      )
      await expect(page.getByRole('button', { name: '复制提示词' })).toHaveCount(0)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth), id).toBeLessThanOrEqual(
      375,
    )
    if (online) {
      await page.getByRole('button', { name: '模型测试', exact: true }).click()
      await expect(page.getByLabel('API Key')).toBeVisible()
    }
  }
  await page.goto('benchmarks/cast-infinity/')
  await page.locator('astro-island:not([ssr])').waitFor()
  await page.locator('.local-guide summary').click()
  await expect(page.getByRole('link', { name: '打开本地控制台' })).toHaveAttribute(
    'href',
    'http://127.0.0.1:6101/?project=html&option=cast-infinity',
  )
  await expect(page.getByRole('button', { name: '复制提示词' })).toBeVisible()
})
