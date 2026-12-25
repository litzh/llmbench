import assert from 'node:assert/strict'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { unzipSync } from 'fflate'
import { parse } from 'yaml'
import { scaffoldBenchmark } from '@llmbench/publishing/publish'
import { repository, repositoryPaths } from '@llmbench/publishing/paths'
import { forgeExampleBatch } from '@llmbench/blackbox/forge'
import { blackboxAuthor, blackboxReimpl, blackboxSelftest } from '@llmbench/local/blackbox-forge'
import { createHtmlProject } from '@llmbench/local/html'
import { judgeProject } from '@llmbench/local/judge'
import { serve } from '../apps/console/server.ts'
import { closeStrudelRenderer, createStrudelProject } from '@llmbench/local/strudel'
import { STRUDEL_TEST_TRACKS } from '../packages/engine/strudel/tracks.ts'

// Build the console first (npm run console:build -w site). All data is generated in a throwaway repo.
test(
  '控制台可从空目录发题，冻结 HTML，盲评，选择或取消裁判并校验收录',
  { skip: process.env.LLMBENCH_BROWSER !== '1', timeout: 45000 },
  async (t) => {
    const { chromium } = await import('@playwright/test')
    const repo = mkdtempSync(join(tmpdir(), 'llmbench-console-'))
    t.after(() => rmSync(repo, { recursive: true, force: true }))
    mkdirSync(join(repo, 'content/topics'), { recursive: true })
    writeFileSync(join(repo, 'content/topics/agent.yaml'), 'name: 测试主题\n')
    const { folder } = await scaffoldBenchmark({
      repoRoot: repo,
      id: 'demo-html',
      title: '测试作品',
      kind: 'html',
    })
    const app = await serve(
      join(repo, 'runs'),
      0,
      [createHtmlProject(repo), judgeProject],
      'local',
      repo,
    )
    t.after(() => app.close())
    const browser = await chromium.launch({
      headless: true,
      executablePath: process.env.CHROMIUM_BIN,
      chromiumSandbox: true,
    })
    t.after(() => browser.close())
    const page = await browser.newPage()
    page.setDefaultTimeout(8000)
    await page.addInitScript((key) => {
      sessionStorage.setItem('bench-console', key)
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (text: string) => sessionStorage.setItem('copied', text),
        },
      })
    }, app.db.admin)
    await page.goto(app.origin + '/?special=1')
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    async function readPrompt() {
      await button('复制发题提示词').click()
      const prompt = await page.evaluate(() => sessionStorage.getItem('copied'))
      assert.ok(prompt && prompt.includes('独立空目录'))
      assert.ok(!prompt.includes('Candidate-X') && !prompt.includes('Judge-Y'))
      const url = prompt.split('\n').at(-1)!
      assert.equal((await fetch(url)).status, 200)
      return url.slice(0, -5)
    }
    await page.getByPlaceholder('选择或输入模型 ID').fill('Candidate-X')
    await button('创建会话').click()
    const candidate = await readPrompt()
    assert.ok((await fetch(candidate + '/prompt')).ok)
    await page.locator('.lm-upload input[type=file]').setInputFiles({
      name: 'artifact.html',
      mimeType: 'text/html',
      buffer: Buffer.from('<!doctype html><h1>Candidate-X demo</h1>'),
    })
    await page.getByLabel('裁判模型').fill('Judge-Y')
    await page.getByLabel('裁判推理档位').fill('high')
    await button('创建盲评任务').click()
    await button('返回参测会话').waitFor()
    const judge = await readPrompt()
    assert.ok(judge !== candidate)
    assert.ok((await fetch(judge + '/evidence.zip')).ok)
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      button('下载证据包').click(),
    ])
    assert.equal(download.suggestedFilename(), 'evidence.zip')
    await button('返回参测会话').click()
    await button('展开收录表单').click()

    // Simulate an independent judge while the operator keeps the publication form open.
    const review = '已按题面核对源码，标题可以显示。缺少运行截图，无法确认实际交互。'
    const body = JSON.stringify({
      summary: '标题可见',
      review,
      flags: [],
      scores: { 外观还原: 60, 结构正确性: 60, 交互体验: 40, 代码实现: 60 },
    })
    const report = await (await fetch(judge + '/test', { method: 'POST', body })).json()
    await app.db.queue
    assert.ok(
      (
        await fetch(judge + '/submit', {
          method: 'POST',
          body: JSON.stringify({ testId: report.testId }),
        })
      ).ok,
    )
    const picker = page.getByLabel('引用盲评裁判结论')
    await picker.waitFor()
    const text = page.getByLabel(/评语（review.md/)
    assert.equal(await text.inputValue(), review)
    const judgeId = await picker.inputValue()
    assert.ok(judgeId)
    await picker.selectOption('')
    assert.equal(await text.inputValue(), '')
    const publish = async () => {
      const [response] = await Promise.all([
        page.waitForResponse((r) => r.url().endsWith('/publish')),
        button('确认收录并重建数据').click(),
      ])
      assert.equal(response.status(), 201, await response.text())
    }
    await publish()
    const run = join(folder, 'runs/candidate-x')
    const meta = () => parse(readFileSync(join(run, 'run.yaml'), 'utf8'))
    assert.equal(meta().judge, undefined)
    assert.ok(!existsSync(join(run, 'review.md')))
    await button('重新收录 / 更新').click()
    await picker.selectOption(judgeId)
    await text.fill(review + ' 人工复核。')
    await page.getByLabel('允许覆盖已有同 ID 目录').check()
    await publish()
    assert.equal(meta().judge.model, 'Judge-Y')
    assert.equal(meta().judge.effort, 'high')
    assert.equal(meta().judge.edited, true)
    assert.ok(existsSync(join(repo, 'apps/site/public/data/demo-html/runs/candidate-x.json')))
    // A fresh capture replaces the static evidence. Old verdicts remain visible but unusable.
    await button('采集运行态').click()
    await page.locator('.lm-eval-box.completed').waitFor()
    await page.getByText(/标记为「已过期」/).waitFor()
    await button('重新收录 / 更新').click()
    assert.equal(await picker.count(), 0)
    assert.equal(await text.inputValue(), '')
    await page.setViewportSize({ width: 375, height: 840 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 375))
  },
)

test(
  'BlackBox 工坊轮询后仅保留一个测试信息面板，展开和编辑不受刷新影响',
  { skip: process.env.LLMBENCH_BROWSER !== '1', timeout: 30000 },
  async (t) => {
    const { chromium } = await import('@playwright/test')
    const repo = mkdtempSync(join(tmpdir(), 'llmbench-forge-console-'))
    const app = await serve(join(repo, 'runs'), 0, [blackboxAuthor], 'local', repo)
    t.after(async () => {
      await app.close()
      rmSync(repo, { recursive: true, force: true })
    })
    const session = app.db.create('出题批次', 'blackbox-author', 'batch-3', { model: 'Author' })
    const report = app.db.test(session, JSON.stringify(forgeExampleBatch()), new URLSearchParams())
    await app.db.queue
    assert.equal(report.status, 'completed', report.error)
    app.db.submit(session, report.testId)

    const browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_BIN,
      chromiumSandbox: true,
    })
    t.after(() => browser.close())
    const page = await browser.newPage()
    page.setDefaultTimeout(8000)
    await page.addInitScript((key) => sessionStorage.setItem('bench-console', key), app.db.admin)
    await page.goto(app.origin + '/?special=1')
    const forge = page.getByRole('heading', { name: /BlackBox 工坊 · 审题与收录/ })
    const metrics = page.getByRole('heading', { name: '测试信息与用量记录' })
    await forge.waitFor()

    // Wait for React to render each poll, independently of the polling interval.
    async function poll(effort: string) {
      app.db.updateMetadata(session, { effort })
      await page.getByText('强度 ' + effort, { exact: true }).waitFor()
      assert.equal(await metrics.count(), 1)
      assert.equal(await forge.count(), 1)
    }
    await poll('medium')
    await page.getByRole('button', { name: '填写 / 编辑' }).click()
    const calls = page.getByLabel('用户干预次数')
    await calls.fill('3')
    await poll('high')
    assert.equal(await calls.inputValue(), '3')
    await page.getByRole('button', { name: '收起表单' }).click()
    await poll('low')
    assert.equal(await calls.count(), 0)
  },
)

test(
  'BlackBox 工坊可按选题导出、独立重测和确认建议额度，导出不写入题库',
  { skip: process.env.LLMBENCH_BROWSER !== '1', timeout: 30000 },
  async (t) => {
    const { chromium } = await import('@playwright/test')
    const repo = mkdtempSync(join(tmpdir(), 'llmbench-forge-export-'))
    const app = await serve(
      join(repo, 'runs'),
      0,
      [blackboxAuthor, blackboxReimpl, blackboxSelftest],
      'local',
      repo,
    )
    t.after(async () => {
      await app.close()
      rmSync(repo, { recursive: true, force: true })
    })
    const session = app.db.create('出题批次', 'blackbox-author', 'batch-3', { model: 'Author' })
    const batch = forgeExampleBatch()
    batch.push({ ...batch[0], slug: 'second-puzzle', title: '第二题' })
    const submit = async (target: typeof session, input: object) => {
      const report = app.db.test(target, JSON.stringify(input), new URLSearchParams())
      await app.db.queue
      assert.equal(report.status, 'completed', report.error)
      app.db.submit(target, report.testId)
    }
    await submit(session, batch)
    app.db.saveForgeReview(session, {
      items: batch.map(({ slug }) => ({ slug, decision: 'approved' })),
    })
    const reimpl = app.db.createForgeReimplSession(session, { name: '复现批次' })
    await submit(reimpl, Object.fromEntries(batch.map((p) => [p.slug, p.solve])))

    const browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_BIN,
      chromiumSandbox: true,
    })
    t.after(() => browser.close())
    const page = await browser.newPage()
    page.setDefaultTimeout(8000)
    await page.addInitScript((key) => {
      sessionStorage.setItem('bench-console', key)
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: async (text: string) => sessionStorage.setItem('copied', text) },
      })
    }, app.db.admin)
    await page.goto(app.origin + '/?special=1')
    await page.getByRole('button', { name: /出题批次/ }).click()
    await page.getByRole('button', { name: '选择自测与导出题目' }).click()
    const panel = page.getByRole('region', { name: '选择自测与导出题目' })
    const start = panel.getByRole('button', { name: /创建新上下文自测会话/ })
    assert.ok(await start.isDisabled())
    const download = panel.getByRole('button', { name: '导出题目 TS' })
    const files = async () => {
      const saved = page.waitForEvent('download')
      await download.click()
      const zip = await saved
      assert.equal(zip.suggestedFilename(), 'blackbox-puzzles-' + session.meta.id + '.zip')
      return unzipSync(readFileSync(await zip.path()))
    }
    assert.ok(await download.isDisabled())
    await panel.getByRole('button', { name: '全选' }).click()
    await panel.getByText(/已选题目中有 2 道待自测/).waitFor()
    const both = await files()
    assert.deepEqual(Object.keys(both), ['001-mirror-steps.ts', '002-second-puzzle.ts'])
    await panel.getByRole('checkbox', { name: /mirror-steps/ }).uncheck()
    const one = await files()
    assert.deepEqual(Object.keys(one), ['001-second-puzzle.ts'])
    assert.deepEqual(one['001-second-puzzle.ts'], both['002-second-puzzle.ts'])
    const source = Buffer.from(one['001-second-puzzle.ts']).toString()
    assert.match(source, /待自测/)
    assert.match(source, /limit: 12,/)
    assert.doesNotMatch(source, /selfTest/)

    await start.click()
    const back = page.getByRole('button', { name: '返回出题会话' })
    await back.waitFor()
    await page.getByRole('button', { name: '复制发题提示词' }).click()
    const prompt = await page.evaluate(() => sessionStorage.getItem('copied')!)
    assert.ok(prompt.includes('至少查询 3 个') && prompt.includes('一次性判卷'))
    assert.ok(!prompt.includes('最少的'))
    const base = prompt.split('\n').at(-1)!.slice(0, -5)
    const child = app.db.sessions[0]
    assert.equal(child.meta.project, 'blackbox-selftest')
    const spec = JSON.parse(
      readFileSync(join(app.db.root, child.meta.id, 'selftest-spec.json'), 'utf8'),
    )
    assert.deepEqual(
      spec.map((s: { slug: string }) => s.slug),
      ['second-puzzle'],
    )
    const [puzzle] = spec
    for (const { input, output } of puzzle.reserve.slice(0, 3)) {
      const response = await fetch(base + '/query', {
        method: 'POST',
        body: JSON.stringify({ id: puzzle.slug, input, prediction: output }),
      })
      assert.equal(response.status, 200)
    }
    assert.equal(
      (await fetch(base + '/paper', { method: 'POST', body: JSON.stringify({ id: puzzle.slug }) }))
        .status,
      200,
    )
    await submit(child, {
      [puzzle.slug]: {
        answers: puzzle.tests.map((t: { output: unknown }) => t.output),
        rule: batch[1].rule,
        solution: batch[1].solve,
      },
    })
    await back.click()
    await panel.getByText(/验证 3 · 命中 3/).waitFor()
    await panel.getByRole('checkbox', { name: /second-puzzle/ }).check()
    const selectedSource = async () =>
      Buffer.from((await files())['001-second-puzzle.ts']).toString()
    assert.match(await selectedSource(), /limit: 12,/)
    await panel.getByRole('button', { name: /采用建议额度 10 次/ }).click()
    await panel.getByText('当前额度 10 次').waitFor()
    assert.match(await selectedSource(), /limit: 10,/)
    await panel.getByText(/自测历史/).click()
    await panel.getByText(/当前采用 第二题/).waitFor()
    await start.click()
    await back.waitFor()
    const next = app.db.sessions[0]
    assert.notEqual(next.meta.id, child.meta.id)
    const status = await (await fetch(app.origin + '/s/' + next.meta.token + '/status')).json()
    assert.equal(status.puzzles.length, 1)
    assert.equal(status.puzzles[0].used, 0)
    assert.equal(status.puzzles[0].sealed, false)
    const dash = app.db.forgeDashboard(session, app.origin)
    assert.equal(dash.selftestSessions.length, 2)
    assert.equal(dash.puzzles[0].selftest, null)
    assert.equal(dash.puzzles[1].selftest?.sessionId, child.meta.id)
    assert.equal(existsSync(join(repo, 'content/benchmarks/blackbox/puzzles')), false)
    assert.deepEqual(app.db.forgeDashboard(session, app.origin).admitted, [])
  },
)

test(
  '控制台可自选听音曲目，冻结后只显示评分和收录步骤',
  { skip: process.env.LLMBENCH_BROWSER !== '1', timeout: 45000 },
  async (t) => {
    const { chromium } = await import('@playwright/test')
    const repo = mkdtempSync(join(tmpdir(), 'llmbench-audio-console-'))
    const paths = repositoryPaths(repo)
    const audio = 'benchmarks/strudel-ear/audio'
    mkdirSync(join(paths.content, audio), { recursive: true })
    for (const file of ['track-01.wav', 'track-03.wav'])
      copyFileSync(join(repository.content, audio, file), join(paths.content, audio, file))
    const app = await serve(join(repo, 'runs'), 0, [createStrudelProject(paths)], 'local', repo)
    t.after(async () => {
      await app.close()
      await closeStrudelRenderer()
      rmSync(repo, { recursive: true, force: true })
    })
    const browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_BIN,
      chromiumSandbox: true,
    })
    t.after(() => browser.close())
    const page = await browser.newPage()
    page.setDefaultTimeout(12000)
    await page.addInitScript((key) => sessionStorage.setItem('bench-console', key), app.db.admin)
    await page.goto(app.origin + '/?special=1')
    await page.getByLabel('测试范围').selectOption('custom')
    const tracks = page.getByRole('group', { name: '选择考核曲目' })
    await tracks.getByLabel(/track-03/).check()
    await tracks.getByLabel(/track-01/).check()
    await page.getByPlaceholder('选择或输入模型 ID').fill('Audio-Model')
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await button('创建会话').click()
    await button('复制发题提示词').waitFor()
    const s = app.db.sessions[0]
    assert.equal(s.meta.option, 'track-01-track-03')
    const submitted = JSON.stringify({
      'track-03': STRUDEL_TEST_TRACKS[2].referenceCode,
      'track-01': STRUDEL_TEST_TRACKS[0].referenceCode,
    })
    const report = app.db.test(s, submitted, new URLSearchParams())
    await app.db.queue
    app.db.submit(s, report.testId)
    await button('开始评分').waitFor()
    assert.equal(await button('创建盲评任务').count(), 0)
    assert.ok(await button('展开收录表单').isDisabled())
    await button('开始评分').click()
    await page
      .locator('.lm-eval-box.completed')
      .getByText(/2 首 · 综合 100 分/)
      .waitFor()
    await button('展开收录表单').click()
    assert.equal(await page.getByLabel('实验目录 ID').inputValue(), 'audio-model-track-01-track-03')
  },
)
