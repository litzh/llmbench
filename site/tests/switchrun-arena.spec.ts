import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { replay, type Match } from '../../packages/engine/switchrun/duel/battle.ts'
import { arenas } from '../../packages/engine/switchrun/duel/maps.ts'

const matches: Match[] = JSON.parse(readFileSync('../content/switchrun-arena/replays.json', 'utf8'))
test('Arena 从评测页进入，逐场核对回放终点、胜负和关键事件', async ({ page }) => {
  await page.goto('benchmarks/switchrun/')
  await page.getByRole('link', { name: 'Arena 对战' }).click()
  const items = page.locator('.game')
  await expect(items).toHaveCount(18)
  const rail = page.getByLabel('回放进度')
  for (const [i, m] of matches.entries()) {
    const r = replay(
      arenas.find((a) => a.id === m.map)!,
      m,
    )
    await items.nth(i).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(r.arena.name)
    await expect(rail).toHaveAttribute('max', String(r.end.frame))
    await expect(page.locator('.event')).toHaveCount(r.events.length)
    await rail.press('End')
    await expect(page.locator('.banner')).toContainText(
      r.end.result === 'draw' ? '平局' : m.bots[r.end.result!] + ' 获胜',
    )
  }
})

test('Arena 时间定位、变速、逐帧与筛选换场', async ({ page }) => {
  const btn = (name: string) => page.getByRole('button', { name, exact: true })
  await page.goto('arena/?match=1&frame=107')
  const bar = page.getByLabel('回放进度')
  await expect(bar).toHaveValue('107')
  await btn('下一帧').click()
  await expect(bar).toHaveValue('108')
  await btn('上一帧').click()
  await expect(bar).toHaveValue('107')
  await page.locator('.event.death').first().click()
  await expect(page.locator('.team0.player')).toContainText('复活还需')
  await page.getByLabel('回放速度').selectOption('2')
  await btn('播放').click()
  await expect(page.locator('.banner')).toBeVisible()
  await page.getByLabel('筛选地图').selectOption('3')
  await expect(page.locator('.game')).toHaveCount(6)
  await expect(page.locator('h1')).toHaveText('回声闸门')
  await btn('上一场').click()
  await expect(page.locator('.game').last()).toHaveAttribute('aria-current', 'true')
  await btn('积分榜').click()
  await expect(page.getByRole('table')).toHaveCount(2)
  await btn('对战规则').click()
  await expect(page.locator('main')).toContainText('同色开关同帧只翻转一次')
  await page.setViewportSize({ width: 360, height: 806 })
  for (const tab of ['对战回放', '积分榜', '对战规则']) {
    await btn(tab).click()
    expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(360)
  }
})
