import { compile } from '../../packages/engine/switchrun/game.ts'
import { judge, mapId } from '../../packages/engine/switchrun/judge.ts'
import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { strFromU8, unzipSync } from 'fflate'

const folder = '../content/benchmarks/switchrun/examples/dusk-corridor/'
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const input = (page: Page, name: string) => page.getByLabel(name, { exact: true })
const sample = (file: string) => JSON.parse(readFileSync(folder + file + '.json', 'utf8'))
const file = (data: unknown) => ({
  name: 'test.json',
  mimeType: 'application/json',
  buffer: Buffer.from(JSON.stringify(data)),
})
const zip = async (page: Page, trigger: () => Promise<void>) => {
  const download = page.waitForEvent('download')
  await trigger()
  return unzipSync(readFileSync(await (await download).path()))
}
const bench = 'benchmarks/switchrun/'

const ok = { status: 'ok', points: 100, elapsedMs: 222 }
const miss = { status: 'unsolved', points: 0, elapsedMs: 333 }
const mixed = {
  protocol: 'switchrun-league-1',
  sandbox: 'local',
  timeoutMs: 30000,
  solvers: [
    { pool: 'public', id: 'alice' },
    { pool: 'private', id: 'solver-001' },
    { pool: 'private', id: 'solver-002' },
  ],
  maps: [
    { pool: 'public', id: 'practice-1', games: [ok, miss, miss] },
    { pool: 'private', id: 'map-001', games: [miss, ok, ok] },
    { pool: 'private', id: 'map-002', games: [miss, miss, miss] },
  ],
}

test('公开示例按通关数排位，部分通过过滤不改变全组成绩，点击地图可试玩', async ({ page }) => {
  await page.goto(bench)
  const list = page.locator('.sr-rank')
  const table = page.getByRole('table', { name: '逐图对抗' })
  await expect(list).toHaveCount(3)
  await expect(list.nth(0)).toContainText('多路探索')
  await expect(list.nth(0)).toContainText('9 / 10 通关')
  await expect(list.nth(1)).toContainText('6 / 10 通关')
  await expect(list.nth(2)).toContainText('5 / 10 通关')
  await expect(table.locator('tbody tr')).toHaveCount(10)
  await input(page, '只看部分通过').check()
  await expect(table.locator('tbody tr')).toHaveCount(4)
  await expect(list.nth(0)).toContainText('9 / 10 通关')
  await button(page, '计算耗时').click()
  await expect(table).toContainText('ms')
  await page.getByRole('link', { name: '折返钟塔' }).click()
  await expect(page.getByRole('heading', { name: '折返钟塔' })).toBeVisible()
  await expect(page.locator('canvas')).toBeVisible()
  await page.getByRole('link', { name: '亲自挑战' }).click()
  await expect(page.getByRole('heading', { name: '折返钟塔' })).toBeVisible()
  await page.getByRole('link', { name: '返回 SwitchRun 评测' }).click()
  await expect(input(page, '选择地图')).toHaveValue('switchback-clocktower')
  await input(page, '选择地图').selectOption('practice-1')
  await page.getByRole('link', { name: '亲自挑战' }).click()
  await expect(button(page, '解法回放')).toBeDisabled()
  await page.getByRole('link', { name: '返回 SwitchRun 评测' }).click()
  await expect(input(page, '选择地图')).toHaveValue('practice-1')
})

test('导入混合结果优先看保密图，同分并列，拒绝原始报告并保留上次有效结果', async ({ page }) => {
  await page.goto(bench + '#arena')
  await expect(page.locator('.sr-rank')).toHaveCount(3)
  const loader = input(page, '导入对抗成绩')
  await loader.setInputFiles(file(mixed))
  const group = page.getByRole('group', { name: '成绩分组' })
  await expect(group.getByText('保密地图')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.sr-rank').first()).toContainText('solver-001')
  await expect(page.locator('.sr-rank').first()).toContainText('均分 50.00')
  await expect(page.locator('.sr-rank-name b')).toHaveText(['01', '01', '03'])
  await expect(page.getByRole('table')).not.toContainText('落日山谷')
  await group.getByText('公开地图').click()
  await expect(page.locator('.sr-rank').first()).toContainText('alice')
  await expect(page.getByRole('table')).toContainText('落日山谷')
  await loader.setInputFiles(file({ ...mixed, report: 'raw private content' }))
  await expect(page.getByRole('alert')).toContainText('脱敏')
  await expect(page.locator('body')).not.toContainText('raw private content')
  const download = page.waitForEvent('download')
  await button(page, '导出成绩').click()
  expect(JSON.parse(readFileSync(await (await download).path(), 'utf8'))).toEqual(mixed)
  await button(page, '返回公开示例').click()
  await expect(page.locator('.sr-rank').first()).toContainText('多路探索')
})

test('步骤提供单一无引擎任务包，可选择两个库并追加新提交', async ({ page }) => {
  await page.goto(bench + '#test')
  await expect(page.locator('.sr-steps')).toContainText('npm run switchrun:serve')
  const files = await zip(page, () => page.getByRole('link', { name: '下载任务包' }).click())
  expect(strFromU8(files['TASK.md'])).toContain('submission/solver.ts')
  expect(Object.keys(files).join(' ')).not.toMatch(
    /sdk|\.switchrun-dev|game\.ts|solution|maps\/|judge/,
  )
  expect(strFromU8(files['examples/solver.ts'])).toContain('return []')
  await input(page, '地图库').selectOption('private')
  await input(page, '求解器库').selectOption('all')
  await input(page, '追加本次提交').check()
  await expect(page.locator('.sr-code').last()).toContainText(
    '--maps private --solvers all --solver runs/switchrun/dev/submission/solver.ts --name challenger',
  )
  await button(page, '评测说明').click()
  await expect(page.getByRole('link', { name: '游戏规则' })).toHaveAttribute('href', /RULES.md$/)
})

test('试跑轨迹按地图自动匹配，逐帧复验，支持异常首帧与失败轨迹', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(bench + '#maps')
  const world = compile(sample('map'))
  const data = (moves: unknown[], status: string) => ({
    id: 'dusk-corridor',
    mapId: mapId(world),
    status,
    moves,
    history: judge(world, moves).history,
  })
  const upload = input(page, '导入试跑轨迹')
  const trace = data(sample('author').moves, 'ok')
  await upload.setInputFiles(file(trace))
  await expect(input(page, '选择地图')).toHaveValue('dusk-corridor')
  await expect(page.locator('.sr-trace')).toContainText('通关 · 3598 帧')
  await button(page, '播放').evaluate((play: HTMLButtonElement) => {
    const first = performance.now() - 2
    const raf = window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame = (callback) => {
      window.requestAnimationFrame = raf
      return raf(() => callback(first))
    }
    play.click()
  })
  await expect(input(page, '回放进度')).toHaveValue(/^[1-9]\d*$/)
  await button(page, '暂停').click()
  await expect(page.locator('canvas')).toBeVisible()
  trace.history[0].x++
  await upload.setInputFiles(file(trace))
  await expect(page.getByRole('alert')).toContainText('不符')
  await upload.setInputFiles(file(data([[12, 0]], 'invalid')))
  await expect(input(page, '回放进度')).toHaveValue('0')
  await button(page, '下一帧').click()
  await expect(input(page, '回放进度')).toHaveValue('1')
  await upload.setInputFiles(file(data([], 'unsolved')))
  await expect(page.locator('.sr-trace')).toContainText('未找到解法')
  await expect(input(page, '回放进度')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('新建实验进入测试步骤，手机端各页和表格不撑宽页面', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 820 })
  await page.goto('./')
  await page.locator('astro-island:not([ssr])').waitFor()
  await button(page, '新建实验').click()
  await page.getByRole('button', { name: /SwitchRun/ }).click()
  await expect(button(page, '如何测试')).toHaveAttribute('aria-pressed', 'true')
  for (const name of ['如何测试', '评测说明', '公开地图', '对抗成绩']) {
    await button(page, name).click()
    await expect(button(page, name)).toHaveAttribute('aria-pressed', 'true')
    expect(await page.evaluate(() => document.body.scrollWidth), name).toBeLessThanOrEqual(360)
  }
})
