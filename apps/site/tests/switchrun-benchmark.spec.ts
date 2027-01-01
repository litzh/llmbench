import { baselines, type Baseline } from 'switch/run/baselines'
import { compile } from 'switch/run/game'
import { judge, mapId } from 'switch/run/judge'
import { parseResults, standings } from '@llmbench/switchrun/league'
import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { strFromU8, unzipSync } from 'fflate'
import type { Catalog } from '../src/lib/data'
import { formatModel } from '../src/lib/model'
import type { Submission } from '../src/components/switchrun/Submission'

const folder = '../../content/benchmarks/switchrun/examples/dusk-corridor/'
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
const catalog: Catalog = JSON.parse(readFileSync('dist/data/catalog.json', 'utf8'))
const benchmark = catalog.benchmarks.find((b) => b.id === 'switchrun')!
const submissions = benchmark.runs
  .filter((r): r is Submission => r.protocol === 'external' && !!r.switchrun)
  .sort((a, b) => b.date.localeCompare(a.date))
const submissionName = (run: Submission) => formatModel(run.name, run.effort || run.config?.effort)

async function expectArena(page: Page) {
  if (submissions.length) await expect(page.locator('.sr-breakdown')).toBeVisible()
  else await expect(page.getByRole('heading', { name: '暂无正式提交' })).toBeVisible()
}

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

test('正式成绩与发布清单一致，空榜可查看公开图和内置基准', async ({ page }) => {
  await page.goto(bench)
  await expect(page.getByRole('heading', { name: 'Switch · Run 通用求解器' })).toBeVisible()
  await expectArena(page)
  const picker = input(page, '选择正式提交')
  await expect(picker).toHaveCount(submissions.length > 1 ? 1 : 0)
  if (!submissions.length) {
    await expect(page.locator('.sr-submission')).toHaveCount(0)
    await page.getByRole('link', { name: '15 张公开图' }).click()
    await expect(input(page, '选择地图').locator('option')).toHaveCount(15)
    await button(page, '正式提交').click()
    await page.getByRole('link', { name: '内置求解器对比' }).click()
    await expect(page.locator('.sr-rank')).toHaveCount(3)
    return
  }
  for (const run of submissions) {
    if (submissions.length > 1) await picker.selectOption(run.id)
    const submission = page.locator('[data-run="' + run.id + '"]')
    const name = submissionName(run)
    await expect(submission.locator('.sr-model h2')).toContainText(name)
    if (submissions.length > 1)
      await expect(picker.locator('option:checked')).toHaveText(
        [name, run.tool, run.date].filter(Boolean).join(' · '),
      )
    await expect(submission).toContainText('评测集 ' + run.switchrun.mapSet)
    await expect(submission).toContainText('最高 120 分')
    const stats = submission.locator('.sr-stats > div')
    if (run.usage?.total_tokens)
      await expect(stats.nth(3)).toContainText(run.usage.total_tokens.toLocaleString('en-US'))
    const rows = page.getByRole('table', { name: '逐图成绩' }).locator('tbody tr')
    const groups = [run.switchrun.private, run.switchrun.public]
    await expect(rows).toHaveCount(groups[0].total + groups[1].total)
    for (const [i, group] of groups.entries()) {
      await expect(stats.nth(i)).toContainText(group.solved + ' / ' + group.total)
      await expect(stats.nth(i)).toContainText('平均速度分 ' + group.score.toFixed(2))
      await button(page, i === 0 ? '保密图' : '公开图').click()
      await expect(rows).toHaveCount(group.total)
      await expect(rows.filter({ hasText: '通关' })).toHaveCount(group.solved)
      if (i === 0) {
        await expect(rows.first()).toContainText('map-001')
        await expect(rows.getByRole('link')).toHaveCount(0)
      }
    }
    const detail = JSON.parse(readFileSync('dist/data/switchrun/runs/' + run.id + '.json', 'utf8'))
    if (detail.review) await expect(submission.locator('.reviewBody')).toBeVisible()
    const download = page.waitForEvent('download')
    await button(page, '导出成绩').click()
    expect(JSON.parse(readFileSync(await (await download).path(), 'utf8'))).toEqual(detail.results)
    await page.getByRole('link', { name: '候鸟渡口' }).click()
    await expect(input(page, '选择地图')).toHaveValue('transfer')
    await page.goBack()
    await expect(submission).toBeVisible()
  }
})

test('开发耗时和总耗时四舍五入到秒，逐图计算耗时保留毫秒', async ({ page }) => {
  const run = submissions.find(
    (r) => r.usage?.elapsed_seconds != null && !Number.isInteger(r.usage.elapsed_seconds),
  )
  test.skip(!run, '尚未收录含小数秒的提交')
  await page.goto(bench + '?run=' + run!.id + '#arena')
  const total = Math.round(run!.usage!.elapsed_seconds!)
  const expected =
    [
      [Math.floor(total / 3600), '小时'],
      [Math.floor(total / 60) % 60, '分'],
      [total % 60, '秒'],
    ]
      .filter(([n]) => n)
      .map((unit) => unit.join(' '))
      .join(' ') || '0 秒'
  const elapsed = page.locator('.sr-elapsed strong')
  await expect(elapsed).toHaveText(expected)
  await expect(page.locator('.runDetails dt:text-is("总耗时") + dd')).toHaveText(expected)
  await expect(page.locator('.sr-runtime').first()).toContainText(/\d+\.\d{3} 秒/)
  await page.setViewportSize({ width: 375, height: 812 })
  expect(await elapsed.evaluate((el) => el.getClientRects().length)).toBe(1)
})

test('正式回放只用于通关公开图，支持逐帧、同屏、直接链接与返回筛选结果', async ({ page }) => {
  const run = submissions.find((r) => r.switchrun.replays?.some((m) => m.id === 'practice-1'))
  test.skip(!run, '尚未收录落日山谷回放')
  const routes = run!.switchrun.replays!
  const frames = routes.find((m) => m.id === 'practice-1')!.frames
  await page.goto(bench + '?run=' + run!.id + '#arena')
  await expect(page.locator('.sr-watch')).toHaveCount(routes.length)
  await button(page, '保密图').click()
  await expect(page.locator('.sr-watch')).toHaveCount(0)
  await button(page, '公开图').click()
  await expect(page.locator('tr').filter({ hasNotText: '通关' }).locator('.sr-watch')).toHaveCount(
    0,
  )
  await button(page, '播放落日山谷解法').click()
  const dialog = page.getByRole('dialog', { name: '公开图解法回放' })
  const progress = input(page, '回放进度')
  await expect(progress).toHaveAttribute('max', String(frames))
  await expect(dialog.locator('.sr-replay-legend strong')).toHaveText(submissionName(run!))
  await button(page, '暂停').click()
  await input(page, '播放速度').selectOption('2')
  await progress.press('Home')
  await button(page, '下一帧').click()
  await expect(progress).toHaveValue('1')
  await input(page, '同屏对比').selectOption('builtin:sprint')
  await expect(dialog.locator('.sr-trace-state')).toHaveCount(2)
  await expect(dialog).toContainText('内置 · 定向冲刺')
  await progress.press('End')
  await expect(button(page, '重播')).toBeVisible()
  const url = page.url()
  await button(page, '关闭').click()
  await expect(dialog).toHaveCount(0)
  await expect(button(page, '公开图')).toHaveAttribute('aria-pressed', 'true')
  await page.setViewportSize({ width: 360, height: 800 })
  await page.goto(url)
  await expect(dialog.locator('.sr-trace-state')).toHaveCount(2)
  await expect(progress).toHaveValue('0')
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
})

test('回放加载失败或地图标识不符时拒绝播放，仍可查看原始成绩', async ({ page }) => {
  const run = submissions.find((r) => r.switchrun.replays?.length)
  test.skip(!run, '暂无正式回放')
  const { id } = run!.switchrun.replays![0]
  await page.route('**/replays/' + id + '.json', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ json: { ...(await response.json()), mapId: '0000000000000000' } })
  })
  await page.goto(bench + '?run=' + run!.id + '&replay=' + id + '#arena')
  await expect(page.getByRole('alert')).toContainText('无法播放')
  await expect(page.locator('.sr-trace')).toHaveCount(0)
  await button(page, '关闭').click()
  await expect(page.locator('.sr-breakdown')).toBeVisible()
})

test('Switch · Run 只从趣味测试进入，首页和排行榜不展示提交', async ({ page }) => {
  for (const url of ['./', 'leaderboard/']) {
    await page.goto(url)
    await page.locator('astro-island:not([ssr])').waitFor()
    await expect(page.locator('main a[href*="/benchmarks/switchrun/"]')).toHaveCount(0)
  }
  await page.getByRole('navigation').getByText('趣味测试').click()
  const card = page.locator('.benchmark[href$="/benchmarks/switchrun/"]')
  await expect(card).toContainText(benchmark.count + ' 张公开图')
  await card.click()
  await expectArena(page)
  if (submissions.length) {
    const run = submissions[0]
    await page.goto(bench + '?run=' + run.id)
    const submission = page.locator('[data-run="' + run.id + '"]')
    await expect(submission).toContainText(submissionName(run))
    await expect(submission).toContainText('正式提交')
    const stats = submission.locator('.sr-stats > div')
    const groups = [run.switchrun.private, run.switchrun.public]
    for (const [i, group] of groups.entries()) {
      await expect(stats.nth(i)).toContainText(group.solved + ' / ' + group.total)
    }
  }
})

test('五张精选公开图均能加载和试玩，试玩页不附作者解', async ({ page }) => {
  await page.goto(bench + '#maps')
  for (const [id, name] of [
    ['hub', '三色回廊'],
    ['needle', '针眼峡谷'],
    ['phase-lock', '错拍天梯'],
    ['rebound', '星弦回旋'],
    ['twin-well', '双子沉井'],
  ]) {
    await input(page, '选择地图').selectOption(id)
    await expect(page.locator('.sr-maps canvas')).toBeVisible()
    await page.getByRole('link', { name: '亲自挑战' }).click()
    await expect(page.getByRole('heading', { name })).toBeVisible()
    await expect(button(page, '解法回放')).toBeDisabled()
    await page.getByRole('link', { name: '返回 Switch · Run 评测' }).click()
    await expect(input(page, '选择地图')).toHaveValue(id)
  }
})

test('内置基准公开组按通关数排位，部分通过过滤不改变全组成绩，点击地图可试玩', async ({ page }) => {
  await page.goto(bench + '#baselines')
  await page.getByRole('group', { name: '成绩分组' }).getByText('公开地图').click()
  const list = page.locator('.sr-rank')
  const table = page.getByRole('table', { name: '逐图对抗' })
  await expect(list).toHaveCount(3)
  await expect(list.nth(0)).toContainText('多路探索')
  await expect(list.nth(0)).toContainText('12 / 15 通关')
  await expect(list.nth(1)).toContainText('7 / 15 通关')
  await expect(list.nth(2)).toContainText('5 / 15 通关')
  await expect(table.locator('tbody tr')).toHaveCount(15)
  await input(page, '只看部分通过').check()
  await expect(table.locator('tbody tr')).toHaveCount(8)
  await expect(list.nth(0)).toContainText('12 / 15 通关')
  await button(page, '计算耗时').click()
  await expect(table).toContainText('ms')
  await page.getByRole('link', { name: '折返钟塔' }).click()
  await expect(page.getByRole('heading', { name: '折返钟塔' })).toBeVisible()
  await expect(page.locator('canvas')).toBeVisible()
  await page.getByRole('link', { name: '亲自挑战' }).click()
  await expect(page.getByRole('heading', { name: '折返钟塔' })).toBeVisible()
  await page.getByRole('link', { name: '返回 Switch · Run 评测' }).click()
  await expect(input(page, '选择地图')).toHaveValue('switchback-clocktower')
  await input(page, '选择地图').selectOption('practice-1')
  await page.getByRole('link', { name: '亲自挑战' }).click()
  await expect(button(page, '解法回放')).toBeDisabled()
  await page.getByRole('link', { name: '返回 Switch · Run 评测' }).click()
  await expect(input(page, '选择地图')).toHaveValue('practice-1')
})

test('内置基准默认展示匿名保密成绩，切换公开组后才提供地图链接', async ({ page }) => {
  const results = parseResults(
    JSON.parse(readFileSync('../../content/benchmarks/switchrun/results.json', 'utf8')),
  )
  await page.goto(bench + '#baselines')
  await expect(page.getByRole('heading', { name: '内置基准 · 评测集 v1' })).toBeVisible()
  await expect(page.locator('.sr-source')).toContainText('可调用官方模拟器')
  const group = page.getByRole('group', { name: '成绩分组' })
  await expect(group.getByText('保密地图')).toHaveAttribute('aria-pressed', 'true')
  const rows = page.getByRole('table', { name: '逐图对抗' }).locator('tbody tr')
  const cards = page.locator('.sr-rank')
  await expect(cards).toHaveCount(3)
  for (const pool of ['private', 'public'] as const) {
    if (pool === 'public') await group.getByText('公开地图').click()
    const ranking = standings(results, pool)
    await expect(rows).toHaveCount(ranking[0].total)
    for (const [i, row] of ranking.entries()) {
      await expect(cards.nth(i)).toContainText(baselines[row.solver.id as Baseline])
      await expect(cards.nth(i)).toContainText(row.solved + ' / ' + row.total + ' 通关')
      await expect(cards.nth(i)).toContainText('均分 ' + row.score.toFixed(2))
    }
    if (pool === 'private') {
      await expect(rows.first()).toContainText('map-001')
      await expect(rows.last()).toContainText('map-012')
      await expect(rows.getByRole('link')).toHaveCount(0)
      await button(page, '计算耗时').click()
      await expect(rows.first()).toContainText(ranking[0].games[0].elapsedMs + ' ms')
    } else {
      await expect(rows.getByRole('link')).toHaveCount(15)
    }
  }
  const download = page.waitForEvent('download')
  await button(page, '导出成绩').click()
  expect(JSON.parse(readFileSync(await (await download).path(), 'utf8'))).toEqual(results)
})

test('导入混合结果优先看保密图，同分并列，拒绝原始报告并保留上次有效结果', async ({ page }) => {
  await page.goto(bench + '#arena')
  // The static HTML already contains the upload field before React can handle its change event.
  await page.locator('astro-island:not([ssr])').waitFor()
  await expectArena(page)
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
  await button(page, '返回正式提交').click()
  await expectArena(page)
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('求解器开发提供无引擎任务包，区分公开基准、自定义对抗和正式复测命令', async ({ page }) => {
  await page.goto(bench + '#test')
  await expect(page.locator('.sr-steps')).not.toContainText('npm run switchrun:serve')
  await expect(page.getByRole('link', { name: '下载求解器包' })).toHaveCount(0)
  const files = unzipSync(await (await page.request.get('data/switchrun/task.zip')).body())
  // The published v1 kit keeps its original title so its task identity stays stable.
  for (const text of ['submission/solver.ts', 'SwitchRun 通用求解器', '15 张公开图', '保密图', '泛化']) {
    expect(strFromU8(files['TASK.md'])).toContain(text)
  }
  expect(Object.keys(files).join(' ')).not.toMatch(
    /sdk|\.switchrun-dev|game\.ts|solution|maps\/|judge/,
  )
  expect(strFromU8(files['examples/solver.ts'])).toContain('return []')
  await expect(button(page, '自定义对抗')).not.toBeVisible()
  await page.getByText('组织者工具 · 对抗与正式复测').click()
  await expect(page.locator('.sr-code')).toContainText('--maps public --solvers public')
  await button(page, '自定义对抗').click()
  await input(page, '地图库').selectOption('private')
  await input(page, '求解器库').selectOption('all')
  await input(page, '追加本次提交').check()
  await expect(page.locator('.sr-code')).toHaveCount(0)
  const session = input(page, '冻结会话编号')
  await session.fill('abcdef0123456789abcdef01')
  await expect(page.locator('.sr-code').last()).toContainText(
    '--maps private --solvers all --solver runs/bench/sessions/abcdef0123456789abcdef01/final/solver.ts --name challenger',
  )
  await button(page, '正式复测').click()
  await expect(page.locator('.sr-steps')).toContainText('评测集 v1 · 公开图 15 张 · 保密图 12 张')
  await expect(input(page, '求解器库')).toHaveCount(0)
  await input(page, '输出批次').fill('07')
  await input(page, '参评编号').fill('beam')
  await expect(page.getByRole('alert')).toContainText('编号')
  await input(page, '参评编号').fill('bad name')
  await expect(page.locator('pre').filter({ hasText: 'switchrun:match' })).toHaveCount(0)
  await input(page, '参评编号').fill('deepseek-v4.1-flash-high')
  await expect(input(page, '使用 Docker')).toBeChecked()
  await expect(page.locator('.sr-code pre').last()).toHaveText(
    'npm run switchrun:match -- --maps all --solver runs/bench/sessions/abcdef0123456789abcdef01/final/solver.ts --name deepseek-v4.1-flash-high --docker --out runs/switchrun/round-07',
  )
  await session.fill('../')
  await expect(page.getByRole('alert')).toContainText('24 位会话编号')
  await expect(page.locator('.sr-code')).toHaveCount(0)
  await session.fill('1234567890abcdef12345678')
  await input(page, '使用 Docker').uncheck()
  await expect(page.locator('.sr-code pre')).toContainText(
    '--solver runs/bench/sessions/1234567890abcdef12345678/final/solver.ts',
  )
  await expect(page.locator('.sr-code pre')).not.toContainText('--docker')
  await input(page, '输出批次').fill('../')
  await expect(page.getByRole('alert')).toContainText('数字批次')
  await expect(page.locator('pre').filter({ hasText: 'switchrun:match' })).toHaveCount(0)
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
  await expect(page.locator('.sr-trace')).toContainText('格')
  await input(page, '播放速度').selectOption('1.5')
  const board = page.getByRole('group', { name: '轨迹回放' })
  await board.press('ArrowRight')
  await expect(input(page, '回放进度')).toHaveValue('1')
  await board.press('ArrowLeft')
  await expect(input(page, '回放进度')).toHaveValue('0')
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

test('新建试验进入测试步骤，手机端各页和表格不撑宽页面', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 820 })
  await page.goto('lab/')
  await page.locator('astro-island:not([ssr])').waitFor()
  await button(page, '新建试验').click()
  await page.getByRole('button', { name: /Switch · Run/ }).click()
  await expect(button(page, '如何测试')).toHaveAttribute('aria-pressed', 'true')
  for (const name of ['如何测试', '开发地图', '评测说明', '公开地图', '求解器对比', '正式提交']) {
    await button(page, name).click()
    await expect(button(page, name)).toHaveAttribute('aria-pressed', 'true')
    if (name === '正式提交') await expectArena(page)
    expect(await page.evaluate(() => document.body.scrollWidth), name).toBeLessThanOrEqual(360)
  }
})

test('导入轨迹期间切换地图，已失效的加载不能切回旧地图', async ({ page }) => {
  await page.goto(bench + '?example=practice-1#maps')
  await expect(page.locator('.sr-maps canvas')).toBeVisible()
  const world = compile(sample('map'))
  const trace = {
    id: 'dusk-corridor',
    mapId: mapId(world),
    status: 'unsolved',
    moves: [],
    history: judge(world, []).history,
  }
  const path = '**/data/switchrun/maps/dusk-corridor.json'
  let release!: () => void
  const waiting = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route(path, async (route) => {
    await waiting
    await route.continue()
  })
  const request = page.waitForRequest(path)
  await input(page, '导入试跑轨迹').setInputFiles(file(trace))
  await request
  await input(page, '选择地图').selectOption('practice-3')
  await expect(page.locator('.sr-maps canvas')).toBeVisible()
  const response = page.waitForResponse(path)
  release()
  await (await response).finished()
  await page.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  )
  await expect(input(page, '选择地图')).toHaveValue('practice-3')
  await expect(page.locator('.sr-trace')).toHaveCount(0)
})

test('制图包独立提供 SDK，验收命令隔离地图来源，导入只读取脱敏成绩', async ({ page }) => {
  await page.goto(bench + '#designer')
  await expect(button(page, '开发地图')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('link', { name: '下载求解器包' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: '下载制图包' })).toHaveCount(0)
  await expect(page.locator('.sr-author')).toContainText('files/submission/')
  const files = unzipSync(await (await page.request.get('data/switchrun/designer.zip')).body())
  expect(strFromU8(files['TASK.md'])).toContain('node calibrate.ts submission')
  expect(files['sdk.ts']).toBeDefined()
  expect(files['game.ts']).toBeDefined()
  expect(files['test.ts']).toBeUndefined()
  await button(page, '查看验收步骤').click()
  const commands = page.locator('.sr-author pre')
  await expect(commands.first()).toContainText('review --input runs/switchrun/inbox/submission')
  await expect(commands.first()).not.toContainText('--confirm')
  await expect(commands.last()).toHaveText(
    'npm run switchrun -- admit --from runs/switchrun/review-01 --confirm',
  )
  await button(page, '单图 ZIP').click()
  await input(page, '校准求解器').selectOption('all')
  await input(page, '地图编号').fill('map-003')
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(commands).toHaveCount(0)
  await input(page, '地图编号').fill('route-a')
  await input(page, '批次').fill('23')
  await expect(commands.first()).toContainText(
    'inbox/switchrun-map.zip --id route-a --solvers all --out runs/switchrun/review-23',
  )
  await expect(commands.last()).toContainText(
    'admit --from runs/switchrun/review-23 --id route-a --confirm',
  )
  const upload = input(page, '导入验收结果')
  const data = {
    ...mixed,
    solvers: ['beam', 'explore', 'sprint', 'other'].map((id) => ({ id, pool: 'public' })),
    maps: [
      { pool: 'private', id: 'map-001', games: [miss, { ...miss, status: 'timeout' }, ok, ok] },
      { pool: 'private', id: 'map-002', games: [ok, { ...miss, status: 'error' }, miss, miss] },
    ],
  }
  await upload.setInputFiles(file({ ...data, author: '不要展示' }))
  await expect(page.getByRole('alert')).toContainText('脱敏')
  await upload.setInputFiles(file(data))
  const summary = page.locator('.sr-check-summary')
  await expect(summary.locator('strong')).toHaveText(['达标', '未达标'])
  await expect(summary).toContainText('2 / 3')
  await expect(summary).toContainText('1 / 3')
  await input(page, '批次').fill('24')
  await expect(summary).toHaveCount(0)
  await expect(page.getByText(/验收选项已更改/)).toBeVisible()
  await input(page, '批次').fill('23')
  await expect(summary.locator('strong')).toHaveText(['达标', '未达标'])
  await button(page, '查看逐图对抗').click()
  await expect(page.getByRole('table', { name: '逐图对抗' }).locator('tbody tr')).toHaveCount(2)
  await button(page, '关闭').click()
  await expect(input(page, '批次')).toHaveValue('23')
  await expect(input(page, '地图编号')).toHaveValue('route-a')
  await upload.setInputFiles(file(mixed))
  await expect(page.getByRole('alert')).toContainText('验收目录')
  await expect(summary).toHaveCount(0)
  await upload.setInputFiles(file({ ...mixed, maps: mixed.maps.slice(1) }))
  await expect(summary).toContainText('暂不判断难度目标')
})

test('手动制图从空白地图开始，通关可直接导出能复验的 ZIP', async ({ page }) => {
  await page.goto(bench + '#designer/manual')
  await expect(button(page, '手动制图')).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('link', { name: '新建空白地图' }).click()
  await expect(input(page, '地图名称')).toHaveValue('自制关卡')
  await input(page, '地图宽度').fill('16')
  await button(page, '空白地图').click()
  await input(page, '地图名称').fill('新图试玩')
  await button(page, '应用并试玩').click()
  await expect(button(page, '导出地图包')).toHaveCount(0)
  await page.keyboard.down('ArrowRight')
  const pack = await zip(page, () => button(page, '导出地图包').click())
  await page.keyboard.up('ArrowRight')
  expect(Object.keys(pack).sort()).toEqual(['map.json', 'solution.json'])
  const map = JSON.parse(strFromU8(pack['map.json']))
  expect(map.name).toBe('新图试玩')
  expect(map.rows[0]).toHaveLength(16)
  expect(map.referenceFrames).toBeUndefined()
  const proof = JSON.parse(strFromU8(pack['solution.json']))
  const world = compile(map)
  expect(proof.mapId).toEqual(mapId(world))
  expect(judge(world, proof).valid).toBe(true)
  await expect(page.getByRole('link', { name: /查看本地验收步骤/ })).toHaveAttribute(
    'href',
    /#designer\/zip$/,
  )
  await button(page, '关卡文件').click()
  const again = await zip(page, () => button(page, '导出地图包').click())
  expect(strFromU8(again['solution.json'])).toEqual(strFromU8(pack['solution.json']))
})
