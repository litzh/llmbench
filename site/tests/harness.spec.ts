import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'

const errors: string[] = []
test.beforeEach(async ({ page }) => {
  errors.length = 0
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.url())
  })
  page.on('request', (r) => {
    if (/^https?:/.test(r.url()) && new URL(r.url()).hostname !== '127.0.0.1') errors.push(r.url())
  })
})
test.afterEach(() => expect(errors).toEqual([]))

async function openHarness(page: Page) {
  await page.goto('harness/')
  await page.locator('astro-island:not([ssr])').waitFor()
}

test('顶级 Harness 入口可独立运行 L3 并发演示与 L4 虚拟文件系统，并支持持久化、对照与 ZIP 备份合并', async ({
  page,
}) => {
  await page.goto('./')
  await page.locator('astro-island:not([ssr])').waitFor()
  await page.locator('nav a', { hasText: 'Harness' }).click()
  await page.locator('astro-island:not([ssr])').waitFor()
  await expect(page.getByRole('heading', { name: 'Web Harness 评测工作台' })).toBeVisible()

  // 1. Run default stateful-lock scenario at L3 with concurrent tool calls + QuickJS Worker writing to L2 KV
  await page.getByRole('button', { name: '运行离线演示' }).click()
  await expect(page.locator('.wh-grade-banner.ok')).toBeVisible({ timeout: 15000 })
  await expect(page.locator('.wh-score-box b')).toHaveText('100 / 100')
  await expect(page.locator('.wh-pill.accent', { hasText: '并发批次' }).first()).toBeVisible()
  await expect(page.locator('.wh-delta.memo', { hasText: 'JS→L2' }).first()).toBeVisible()

  // Check L2 KV memory inspector populated by QuickJS sandbox
  await expect(page.locator('.wh-kv-key code', { hasText: 'verified_automaton' })).toBeVisible()

  // 2. Run L4 VFS multi-file bugfix scenario
  await page.getByRole('button', { name: /虚拟文件系统 · 多文件缺陷修复/ }).click()
  await expect(page.locator('.wh-tier-btn.active')).toContainText('L4')
  await page.getByRole('button', { name: '运行离线演示' }).click()
  await expect(page.locator('.wh-grade-banner.ok')).toContainText('测试通过 2/2', { timeout: 15000 })
  await expect(page.locator('.wh-delta.vfs', { hasText: 'VFS patch' }).first()).toBeVisible()

  // Switch inspector to L4 files tab and inspect patched file
  await page.getByRole('tab', { name: /L4 文件/ }).click()
  await page.getByRole('button', { name: /src\/discount\.js/ }).click()
  await expect(page.locator('.wh-vfs-content pre')).toContainText('subtotal >= 100 ? 0.85 : 0.9')

  // 3. Reload page to verify IndexedDB persistence, then compare 2 runs side by side
  await page.reload()
  await page.locator('astro-island:not([ssr])').waitFor()
  await page.getByRole('tab', { name: /运行记录与对照 \(2\)/ }).click()
  const checkboxes = page.locator('.wh-table tbody input[type="checkbox"]')
  await expect(checkboxes).toHaveCount(2)
  await checkboxes.nth(0).check()
  await checkboxes.nth(1).check()
  await page.getByRole('button', { name: /并排对照/ }).click()
  await expect(page.getByRole('heading', { name: '双记录并排对照' })).toBeVisible()
  await expect(page.locator('.wh-compare-col')).toHaveCount(2)

  // 4. Export backup ZIP and re-import to verify deduplication merge flow
  await page.getByRole('tab', { name: '数据备份与合并' }).click()
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /导出整库备份/ }).click(),
  ])
  const zipPath = await download.path()
  expect(zipPath).toBeTruthy()
  const zipBuf = readFileSync(zipPath!)
  await page.locator('.wh-drop input[type="file"]').setInputFiles({
    name: download.suggestedFilename(),
    mimeType: 'application/zip',
    buffer: zipBuf,
  })
  await expect(page.locator('.wh-merge-preview')).toBeVisible()
  await expect(page.locator('.wh-merge-preview')).toContainText('完全一致 2')
  await page.getByRole('button', { name: /确认执行合并/ }).click()
  await expect(page.locator('.wh-alert.info')).toContainText('跳过 2 条')
})

test('Web Harness 页面窄屏（360px）不越界', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 820 })
  await openHarness(page)
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(360)
})
