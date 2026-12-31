import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { repository, repositoryPaths } from '@llmbench/publishing/paths'
import { startConsole } from '../../console/startup.ts'
import { test, expect } from '@playwright/test'
test('各发题入口预选项目，保留两种在线 API 和魔金永的独立提示词', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 840 })
  for (const [url, id] of [
    ['benchmarks/switchrun/#test', 'switchrun'],
    ['benchmarks/switchrun/#designer', 'switchrun-designer'],
    ['benchmarks/poker-rogue/#rules', 'poker-rogue'],
    ['benchmarks/blackbox/', 'blackbox'],
    ['benchmarks/mrbench/', 'mrbench'],
    ['benchmarks/mrbench-hard/', 'mrbench-hard'],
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
    if (id.startsWith('mrbench')) await expect(guide.locator('pre')).toContainText('npm run data')
    else await expect(guide.locator('pre')).toContainText('docker pull node:24-slim')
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

test('HTML 截图可选，听音渲染需要 Chromium，两者都不要求安装 Docker', async ({ page }) => {
  for (const id of ['cast-infinity', 'strudel-ear']) {
    await page.goto('benchmarks/' + id + '/')
    await page.locator('astro-island:not([ssr])').waitFor()
    const guide = page.locator('.local-guide')
    await guide.locator('summary').click()
    await expect(guide).not.toContainText(/docker/i)
    await expect(guide).toContainText(/Chromium/)
    if (id === 'strudel-ear')
      await expect(guide.locator('pre')).toContainText('npx playwright install chromium')
    else await expect(guide.locator('pre')).not.toContainText('playwright')
  }
})

test('真实发题链接在已登录和选择密钥后均预选 HTML 及非默认评测，项目列表晚到也保留范围', async ({
  page,
  browser,
}) => {
  const paths = repositoryPaths(mkdtempSync(join(tmpdir(), 'llmbench-guide-')))
  const copy = (folder: string) =>
    cpSync(join(repository.content, folder), join(paths.content, folder), { recursive: true })
  copy('questions/Q0001')
  copy('benchmarks/cast-infinity')
  const spec = readFileSync(join(paths.content, 'benchmarks/cast-infinity/benchmark.yaml'), 'utf8')
  const extra = join(paths.content, 'benchmarks/another')
  mkdirSync(extra)
  writeFileSync(join(extra, 'benchmark.yaml'), spec.replace('id: cast-infinity', 'id: another'))
  const invalid = join(paths.content, 'benchmarks/unrelated')
  mkdirSync(invalid)
  writeFileSync(join(invalid, 'benchmark.yaml'), 'title: [')
  const app = await startConsole({ port: 0, paths, mode: 'local' })
  try {
    await page.goto('benchmarks/cast-infinity/')
    await page.locator('astro-island:not([ssr])').waitFor()
    await page.locator('.local-guide summary').click()
    const href = await page.getByRole('link', { name: '打开本地控制台' }).getAttribute('href')
    const target = new URL(href!)
    target.port = new URL(app.origin).port
    for (const loggedIn of [true, false]) {
      const tab = await browser.newPage()
      try {
        if (loggedIn)
          await tab.addInitScript(
            (key) => sessionStorage.setItem('bench-console', key),
            app.db.admin,
          )
        const sessions = tab.waitForResponse((r) => r.url().endsWith('/admin/sessions') && r.ok())
        await tab.route('**/admin/projects', async (route) => {
          await sessions
          await route.continue()
        })
        await tab.goto(target.href)
        if (!loggedIn)
          await tab.getByLabel('选择密钥文件').setInputFiles({
            name: 'admin.key',
            mimeType: 'text/plain',
            buffer: Buffer.from(app.db.admin),
          })
        await expect(tab.getByLabel('评测项目')).toHaveValue('html')
        await expect(tab.getByLabel('测试范围')).toHaveValue('cast-infinity')
        await expect(tab.getByText(/已跳过 unrelated/)).toBeVisible()
        await tab.getByLabel('会话名称').fill('发题链接测试')
        const created = tab.waitForResponse(
          (r) => r.url().endsWith('/admin/sessions') && r.status() === 201,
        )
        await tab.getByRole('button', { name: '创建会话' }).click()
        expect(await (await created).json()).toMatchObject({
          project: 'html',
          option: 'cast-infinity',
        })
        await tab.goto(app.origin + '/?project=html&option=missing')
        await expect(tab.getByText(/链接指定的测试范围不可用/)).toBeVisible()
        await expect(tab.getByRole('button', { name: '创建会话' })).toHaveCount(0)
      } finally {
        await tab.close()
      }
    }
  } finally {
    await app.close()
    rmSync(paths.root, { recursive: true, force: true })
  }
})
