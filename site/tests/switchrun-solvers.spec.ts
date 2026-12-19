import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { strToU8, zipSync } from 'fflate'
import { decodeMapPackage } from '../../packages/engine/switchrun/map-package.ts'
import { compile } from '../../packages/engine/switchrun/game.ts'
import { bind, judge } from '../../packages/engine/switchrun/judge.ts'
import { levels } from '../../packages/engine/switchrun/levels.ts'
import { solutions } from '../../packages/engine/switchrun/solutions.ts'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const world = compile(levels[0])
const zip = (solution: unknown) => ({
  name: 'local.zip',
  mimeType: 'application/zip',
  buffer: Buffer.from(
    zipSync({
      'map.json': strToU8(JSON.stringify({ ...levels[0], name: '本机地图', referenceFrames: 1 })),
      'solution.json': strToU8(JSON.stringify(solution)),
    }),
  ),
})

test('公开地图一键试跑，单机复验三条路线，逐帧同屏比较并导出所选解法', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (err) => errors.push(err.message))
  await page.goto('benchmarks/switchrun/#maps')
  await page.getByLabel('选择地图').selectOption('practice-1')
  await page.getByRole('link', { name: '求解器试玩' }).click()
  const panel = page.getByRole('region', { name: '求解器试玩' })
  await expect(panel.locator('.ok')).toHaveCount(3)
  await expect(panel.getByRole('status')).toContainText('3 / 3 项通关')
  await button(page, '播放距离束搜解法').click()
  await button(page, '暂停').click()
  const progress = page.getByLabel('回放进度')
  const max = Number(await progress.getAttribute('max'))
  expect(max).toBeGreaterThan(0)
  await button(page, '回到开头').click()
  await button(page, '下一帧').click()
  await expect(progress).toHaveValue('1')
  const download = page.waitForEvent('download')
  await button(page, '下载距离束搜解法').click()
  const proof = JSON.parse(readFileSync(await (await download).path(), 'utf8'))
  const report = judge(world, proof)
  expect(report.valid).toBe(true)
  expect(report.frames).toBe(max)
  await expect(page.getByLabel('白色路线')).toHaveValue('beam')
  await page.getByLabel('金色路线').selectOption('explore')
  await button(page, '同屏对比').click()
  await expect(page.locator('.route-labels')).toContainText('白色 · 距离束搜')
  await expect(page.locator('.route-labels')).toContainText('金色 · 多路探索')
  await button(page, '暂停').click()
  await button(page, '帧分析').click()
  await page.getByLabel('目标帧').fill((await progress.getAttribute('max'))!)
  await button(page, '跳转').click()
  await expect(page.locator('.result')).toContainText('对比结束')
  await page.getByLabel('白色路线').selectOption('explore')
  await expect(page.getByLabel('金色路线')).toHaveValue('beam')
  await button(page, '对比播放').click()
  await expect(page.locator('.route-labels')).toContainText('白色 · 多路探索')
  await expect(page.locator('.route-labels')).toContainText('金色 · 距离束搜')
  expect(errors).toEqual([])
})

test('本地 ZIP 拒绝错误证明，保留作者路线并与试跑解法对比，地图不上传', async ({ page }) => {
  const requests: string[] = []
  await page.goto('switchrun/?files=1')
  const input = page.getByLabel('导入地图', { exact: true })
  await expect(input).toBeAttached()
  page.on('request', (req) => {
    if (req.method() !== 'GET' || req.url().includes(encodeURIComponent('本机地图')))
      requests.push(req.url())
  })
  await input.setInputFiles(zip([[1, 2]]))
  await expect(page.getByRole('alert')).toContainText('未能通关')
  await input.setInputFiles(zip(bind(world, solutions[0])))
  await expect(page.getByRole('heading', { name: '本机地图' })).toBeVisible()
  const progress = page.getByLabel('回放进度')
  await expect(progress).toHaveAttribute('max', '362')
  await button(page, '运行定向冲刺').click()
  await expect(page.locator('.solver-row .ok')).toHaveCount(1)
  await expect(page.locator('.solver-target')).toContainText('难度目标')
  await button(page, '对比播放').click()
  await button(page, '暂停').click()
  await expect(page.locator('.route-labels')).toContainText('金色 · 作者解法')
  await expect(page.locator('.route-labels')).toContainText('白色 · 定向冲刺')
  await button(page, '关卡文件').click()
  const download = page.waitForEvent('download')
  await button(page, '导出地图包').click()
  const { map, solution } = decodeMapPackage(readFileSync(await (await download).path()))
  const report = judge(compile(map), solution)
  expect(report.valid).toBe(true)
  expect(report.frames).toBeLessThan(362)
  await button(page, '关闭').click()
  await button(page, '作者解法').click()
  await expect(progress).toHaveAttribute('max', '362')
  await expect(page.locator('.route-labels')).toHaveCount(0)
  expect(requests).toEqual([])
})

test('编辑器静态检查通过可直接调用三基准，切换地图会清空旧结果', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 })
  await page.goto('switchrun/?editor=1&blank=1')
  await page.getByLabel('地图名称').fill('')
  await expect(button(page, '求解器试玩')).toBeDisabled()
  await page.getByLabel('地图名称').fill('短程测试')
  await button(page, '求解器试玩').click()
  await expect(page.locator('.solver-row .ok')).toHaveCount(3)
  await button(page, '播放定向冲刺解法').click()
  await expect(page.locator('.route-labels')).toContainText('定向冲刺')
  await button(page, '暂停').click()
  await expect(page.locator('.map-handoff')).toContainText('导出')
  expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true)
  await page.getByLabel('选择关卡').selectOption('0')
  await expect(page.locator('.solver-row .ok')).toHaveCount(0)
  await expect(page.locator('.route-labels')).toHaveCount(0)
})

test('运行中可停止，切换关卡时终止旧任务', async ({ page }) => {
  await page.route(/solver\.worker[^/]*\.js/, async (route) => {
    await route.fulfill({
      contentType: 'text/javascript',
      body: "self.postMessage('ready')",
    })
  })
  await page.goto('switchrun/')
  await button(page, '全部运行').click()
  await expect(page.locator('.solver-row').first()).toContainText('求解中')
  await button(page, '停止').click()
  await expect(button(page, '全部运行')).toBeEnabled()
  await expect(page.locator('.solver-row small')).toHaveText(['已停止', '未运行', '未运行'])
  await expect(page.locator('.solver-target')).toContainText('0 / 3 项通关')
  await button(page, '运行多路探索').click()
  await expect(page.locator('[data-baseline="explore"]')).toContainText('求解中')
  await button(page, '下一关').click()
  await expect(page.locator('.solver-panel')).not.toContainText('求解中')
  await expect(page.locator('.solver-row small')).toHaveText(['未运行', '未运行', '未运行'])
})

test('只有 JSON 地图且三个求解器均未解时仍需通关证明', async ({ page }) => {
  await page.route(/solver\.worker[^/]*\.js/, async (route) => {
    await route.fulfill({
      contentType: 'text/javascript',
      body: "self.onmessage = () => self.postMessage([]); self.postMessage('ready')",
    })
  })
  await page.goto('switchrun/?files=1')
  await page.getByLabel('导入地图', { exact: true }).setInputFiles({
    name: 'map.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...levels[0], name: '草稿', referenceFrames: 362 })),
  })
  await expect(page.getByRole('heading', { name: '草稿' })).toBeVisible()
  await button(page, '全部运行').click()
  await expect(page.locator('.solver-panel .unsolved')).toHaveCount(3)
  await expect(page.locator('.solver-target')).toContainText('待证明可解')
  await expect(page.locator('.solver-play')).toHaveCount(0)
})

test('求解器预览导入对比时保留示例主解法和试跑结果', async ({ page }) => {
  await page.goto('switchrun/')
  await button(page, '运行定向冲刺').click()
  await button(page, '播放定向冲刺解法').click()
  await button(page, '暂停').click()
  const progress = page.getByLabel('回放进度')
  const trial = await progress.getAttribute('max')
  expect(trial).not.toBe('362')
  await button(page, '关卡文件').click()
  await expect(button(page, '导出地图包')).toHaveCount(0)
  await page.getByLabel('导入对比解法').setInputFiles({
    name: 'solution.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(solutions[0])),
  })
  await expect(page.locator('.race')).toContainText('白色 ' + trial + ' 帧')
  await expect(page.locator('.race')).toContainText('金色 362 帧')
  await expect(page.getByLabel('白色路线')).toHaveValue('sprint')
  await expect(page.getByLabel('金色路线')).toHaveValue('other')
  await expect(button(page, '播放定向冲刺解法')).toBeEnabled()
  await button(page, '解法回放').click()
  await expect(progress).toHaveAttribute('max', '362')
  await button(page, '下一关').click()
  await button(page, '上一关').click()
  await expect(progress).toHaveAttribute('max', '362')
})

test('求解参数仅首次生效，编辑链接不在后台运行', async ({ page }) => {
  await page.goto('switchrun/?example=practice-1&solve=1')
  await expect(page.locator('.solver-row .ok')).toHaveCount(3)
  await button(page, '下一关').click()
  await expect(page).toHaveURL(/\?example=practice-2$/)
  const rows = page.locator('.solver-row small')
  const idle = ['未运行', '未运行', '未运行']
  await expect(rows).toHaveText(idle)
  await page.goto('switchrun/?editor=1&solve=1')
  await button(page, '取消').click()
  await expect(rows).toHaveText(idle)
  await expect(button(page, '手动挑战')).toHaveAttribute('aria-pressed', 'true')
})
