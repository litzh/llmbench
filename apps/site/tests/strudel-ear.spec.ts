import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { serializeProps } from 'astro/runtime/server/serialize.js'
import { strudelSuite, summarizeStrudelRun } from '@llmbench/strudel-ear/results'
import type { StrudelRunDetail } from '@llmbench/publishing/strudel-ear'
import type { Catalog } from '../src/lib/data'

test('从趣味测试进入听音复现，可在浏览器离线渲染示范曲并拿到 100 分', async ({ page }) => {
  await page.goto('./')
  await page.getByRole('navigation').getByText('趣味测试').click()
  await page.locator('astro-island:not([ssr])').waitFor()
  await page.locator('.benchmark[href$="/strudel-ear/"]').click()
  await page.locator('astro-island:not([ssr])').waitFor()

  await expect(page.getByRole('heading', { name: /听音复现/ })).toBeVisible()
  await page.getByRole('tab', { name: '曲库与试玩' }).click()
  // 1 demo + 5 graded tracks
  await expect(page.locator('.se-track-list button')).toHaveCount(6)
  await expect(page.locator('.se-wave span')).toHaveCount(96)

  // Demo track comes prefilled with reference code; rendering & scoring in-browser should reach 100.0
  await page.getByRole('button', { name: '离线渲染并计算 4 维得分' }).click()
  await expect(page.getByRole('button', { name: /B · 我的渲染 \(100 分\)/ })).toBeVisible({
    timeout: 15000,
  })
  await expect(page.locator('.se-score-row.main b')).toHaveText('100.0')

  const editor = page.getByLabel('Strudel 代码编辑器')
  await editor.fill('s("bd*2")')
  await page.locator('.se-track-list button').nth(1).click()
  await expect(editor).not.toHaveValue('s("bd*2")')
  await page.locator('.se-track-list button').first().click()
  await expect(editor).toHaveValue('s("bd*2")')

  // Switch to sounds & rules tab
  await page.getByRole('tab', { name: '音色库与规则' }).click()
  await expect(page.locator('.se-sound-card')).toHaveCount(22)
})

test('听音复现按曲目组合切换榜单，深链接定位实验，逐曲详情不会跨榜残留', async ({ page }) => {
  const catalog: Catalog = JSON.parse(readFileSync('dist/data/catalog.json', 'utf8'))
  const b = catalog.benchmarks.find((entry) => entry.id === 'strudel-ear')!
  const tracks = b.strudelEar!.tracks.filter((t) => !t.demo)
  const reports = new Map<string, StrudelRunDetail>()
  b.suites = []
  b.runs = []
  function add(id: string, indexes: number[], points: number) {
    const rows = indexes.map((index) => ({
      id: tracks[index].id,
      title: tracks[index].title,
      code: 's("bd")',
      lines: 1,
      effectiveChars: 7,
      rendersUsed: 1,
      ...(id === 'pair-a'
        ? {
            audioFile: tracks[index].audioFile,
            versions: [{ code: 's("cp")', audioFile: tracks[index].audioFile }],
          }
        : {}),
      score: {
        total: points,
        pitch: points,
        rhythm: points,
        timbre: points,
        balance: points,
        lagMs: 0,
        dbDiff: 0,
      },
    }))
    const suite = strudelSuite(rows.map((t) => t.id))
    const summary = summarizeStrudelRun(rows, tracks.length, b.strudelEar!.protocol)
    if (!b.suites.some((s) => s.id === suite.id)) b.suites.push({ ...suite, hash: '' })
    b.runs.push({
      id,
      suite: suite.id,
      name: id,
      model: id,
      protocol: 'external',
      date: '2026-12-23',
      example: false,
      strudelEar: summary,
    })
    reports.set(id, { summary, tracks: rows })
  }
  add('full', [0, 1, 2, 3, 4], 70)
  add('pair-a', [2, 0], 62)
  add('pair-b', [0, 2], 82)
  add('other', [1, 2], 91)
  add('single', [0], 98)
  await page.route('**/data/strudel-ear/runs/*.json', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').at(-1)!.slice(0, -5)
    return route.fulfill({ json: reports.get(id) })
  })
  // Exercise the built application with temporary catalog props only, leaving published data untouched.
  await page.goto('./?run=pair-a')
  await page.locator('astro-island:not([ssr])').evaluate(
    (island, props) => {
      island.setAttribute('ssr', '')
      island.setAttribute('props', props)
    },
    serializeProps({ catalog, page: 'benchmarks/strudel-ear' }),
  )
  const selector = page.getByRole('combobox', { name: '考核曲目' })
  const models = page.getByRole('table').getByRole('button')
  await expect(selector.locator('option')).toHaveCount(4)
  await expect(models).toHaveText(['pair-b', 'pair-a'])
  await expect(page.getByRole('heading', { name: /pair-a · 逐曲/ })).toBeVisible()
  await expect(page.locator('.se-run-card-head b')).toHaveText([/track-01/, /track-03/])
  const replay = page.locator('.ear-replay').first()
  await replay.getByRole('button', { name: 'v1', exact: true }).click()
  await expect(replay.locator('pre')).toHaveText('s("cp")')
  await replay.getByRole('button', { name: '最终提交' }).click()
  await expect(replay.locator('pre')).toHaveText('s("bd")')
  await models.first().click()
  await expect(page.getByRole('heading', { name: /pair-b · 逐曲/ })).toBeVisible()
  await selector.selectOption('track-01')
  await expect(models).toHaveText(['single'])
  await expect(page.locator('.se-run-card')).toHaveCount(1)
  await selector.selectOption('all')
  await expect(models).toHaveText(['full'])
  await expect(page.locator('.se-run-card')).toHaveCount(5)
  await expect(page).toHaveURL(/run=full/)
})
