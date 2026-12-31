import { shortIds } from './structure-fixture'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { unzipSync, strFromU8 } from 'fflate'
import { repository, repositoryPaths } from '@llmbench/publishing/paths'
import { build } from '@llmbench/publishing/build'
import { startConsole } from '../../console/startup.ts'
import { test, expect } from '@playwright/test'

test('结构工坊按题号发布，新增题后原有发卷可用，修改所选题面后阻止继续发卷', async ({ page }) => {
  test.setTimeout(90000)
  const paths = repositoryPaths(mkdtempSync(join(tmpdir(), 'llmbench-family-')))
  for (const part of ['questions/Q0109', 'benchmarks/mrbench-structures', 'topics/spatial.yaml']) {
    cpSync(join(repository.content, part), join(paths.content, part), { recursive: true })
  }
  await build(paths.root)
  const app = await startConsole({ port: 0, paths, mode: 'local' })
  try {
    const original = app.db.create('原有试卷', 'mrbench-structures', 'combined-original~Q0109')
    const questionUrl = app.origin + '/s/' + original.meta.token + '/questions'
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const publish = async (id: string) => {
      await button('验证并检查变更').click()
      const confirm = button('发布到题库')
      await expect(confirm).toBeEnabled({ timeout: 15000 })
      page.once('dialog', (d) => d.accept())
      await confirm.click()
      await expect(page.getByText(new RegExp(id + ' 已写入题库并重建'))).toBeVisible({
        timeout: 20000,
      })
    }
    await page.addInitScript((key) => sessionStorage.setItem('bench-console', key), app.db.admin)
    await page.goto(app.origin)
    await button('题目工坊').click()
    await page.getByRole('button', { name: /新建结构题/ }).click()
    const editor = page.getByRole('dialog', { name: '制作结构题组' })
    await editor
      .getByLabel('导入结构')
      .setInputFiles(join(repository.content, 'questions/Q0113/structure.json'))
    await expect(editor.getByLabel('题名')).toHaveValue('小码头')
    await editor.getByLabel('题名').fill('工坊试题')
    await editor.getByLabel('标签').fill('临时标签')
    await button('应用到草稿').click()
    await expect(page.getByRole('heading', { name: 'Q0110' })).toBeVisible()
    await button('预览').click()
    await expect(page.getByAltText('题面图片')).toBeVisible()
    await publish('Q0110')
    expect((await page.request.get(questionUrl)).status()).toBe(200)
    const published = JSON.parse(
      readFileSync(join(paths.content, 'questions/Q0110/structure.json'), 'utf8'),
    )
    expect(published.tags).toEqual(['临时标签'])
    await page.getByLabel('筛选已发布题目').fill('Q0109')
    await button('编辑').click()
    await button('编辑立体结构').click()
    await expect(editor.getByLabel('题名')).toHaveValue('折角支架')
    await expect(editor.getByLabel('版本')).toHaveValue('2')
    await editor.getByLabel('种子').fill('9999')
    await button('应用到草稿').click()
    await publish('Q0109')
    expect((await page.request.get(questionUrl)).status()).toBe(409)
    await page.goto(app.origin + '/?project=mrbench-structures')
    const scope = page.getByRole('group', { name: '选择结构题' })
    await scope.getByRole('combobox').selectOption('临时标签')
    await expect(scope.getByRole('checkbox')).toHaveCount(1)
    await expect(scope.getByLabel(/Q0110 工坊试题/)).toBeVisible()
  } finally {
    await app.close()
    rmSync(paths.root, { recursive: true, force: true })
  }
})

test('本地 MRBench 按标签发卷，手动勾选可跨标签，试卷与空白答卷只含所选题号', async ({ page }) => {
  const paths = repositoryPaths(mkdtempSync(join(tmpdir(), 'llmbench-scope-')))
  paths.publicData = repository.publicData
  cpSync(join(repository.content, 'questions/Q0001'), join(paths.content, 'questions/Q0001'), {
    recursive: true,
  })
  const app = await startConsole({ port: 0, paths, mode: 'local' })
  try {
    await page.addInitScript((key) => sessionStorage.setItem('bench-console', key), app.db.admin)
    for (const manual of [false, true]) {
      await page.goto(app.origin + '/?project=mrbench-structures')
      const project = page.getByLabel('评测项目', { exact: true })
      await expect(project).toHaveValue('mrbench-structures')
      await expect(project.locator('option[value^=mrbench]')).toHaveCount(1)
      const scope = page.getByRole('group', { name: '选择结构题' })
      await scope.getByRole('combobox').selectOption('短结构')
      await expect(scope.getByRole('checkbox')).toHaveCount(shortIds.length)
      if (manual) {
        await scope.getByLabel(/Q0113/).check()
        await scope.getByRole('combobox').selectOption('长结构')
        await scope.getByLabel(/Q0117/).check()
        await expect(scope).toContainText('已勾选 2 题')
      }
      await page.getByLabel('作答方式', { exact: true }).selectOption('count')
      await page.getByLabel('输入形式', { exact: true }).selectOption('dsl')
      if (manual) await expect(scope).toContainText('Q0113、Q0117')
      const ids = manual ? ['Q0113', 'Q0117'] : shortIds
      await page.getByLabel('会话名称').fill(manual ? '手动选题' : '标签选题')
      const posted = page.waitForResponse(
        (r) => r.url().endsWith('/admin/sessions') && r.request().method() === 'POST',
      )
      await page.getByRole('button', { name: '创建会话' }).click()
      const response = await posted
      expect(response.status()).toBe(201)
      const session = await response.json()
      expect(session.option).toBe('count-dsl~' + ids.join(','))
      const kit = await page.request.get(new URL('kit', session.taskUrl).href)
      expect(kit.ok()).toBe(true)
      const files = unzipSync(await kit.body())
      expect(Object.keys(files).sort()).toEqual(['RULES.md', 'answers.json', 'questions.json'])
      expect(JSON.parse(strFromU8(files['answers.json']))).toEqual(
        Object.fromEntries(ids.map((id) => [id, ''])),
      )
      const items = JSON.parse(strFromU8(files['questions.json']))
      expect(items.map((q: { id: string }) => q.id)).toEqual(ids)
      expect(items.every((q: object) => Object.keys(q).sort().join(',') === 'id,prompt,type')).toBe(
        true,
      )
    }
  } finally {
    await app.close()
    rmSync(paths.root, { recursive: true, force: true })
  }
})
test('各发题入口预选项目，保留两种在线 API 和魔金永的独立提示词', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 840 })
  for (const [url, id] of [
    ['benchmarks/switchrun/#test', 'switchrun'],
    ['benchmarks/switchrun/#designer', 'switchrun-designer'],
    ['benchmarks/poker-rogue/#rules', 'poker-rogue'],
    ['benchmarks/blackbox/', 'blackbox'],
    ['benchmarks/mrbench/', 'mrbench-structures'],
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
