import { expect, test } from '@playwright/test'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compareResults } from '@llmbench/experiments'
import type { ManualDecision } from '@llmbench/harness'
import { readQuestions } from '../../packages/cli/questions.ts'
import { setupSchema } from '../../packages/engine/local/interactive.ts'
import type { Workbench } from '../../packages/engine/local/workbench.ts'
import { Workspace } from '../../packages/engine/local/workspace.ts'

const ids = ['Q9001', 'Q0005']

async function compile(root: string) {
  const content = join(root, 'content')
  const folder = join(content, 'questions/Q9001')
  mkdirSync(folder, { recursive: true })
  writeFileSync(
    join(folder, 'question.yaml'),
    `id: Q9001
version: 1
title: 跨端乘法
type: static
prompt: prompt.md
answer: { type: integer }
grading: { type: exact }
`,
  )
  writeFileSync(join(folder, 'prompt.md'), '请计算 6 × 7。')
  writeFileSync(join(folder, 'grading.yaml'), 'expected: 42')
  writeFileSync(
    join(folder, 'fixtures.yaml'),
    `cases:
  - { answer: 42, score: 1 }
  - { answer: 41, score: 0 }
  - { answer: hello, valid: false }
`,
  )
  cpSync(
    join(import.meta.dirname, '../../content/questions/Q0005'),
    join(content, 'questions/Q0005'),
    {
      recursive: true,
    },
  )
  const output = join(root, 'public/questions')
  await readQuestions(content, output)
  return output
}

async function answerLocally(work: Workbench) {
  const profile = work.db.library().runs[0].profile
  const setup = setupSchema.parse({
    draft: { base: '', profile: '', options: { model: '' } },
    scenarioId: '',
    systemPrompt: '',
    mode: 'manual',
    config: profile.config,
  })
  const { interactive } = work
  const run = await interactive.batch(setup, ids, '本地复测')
  async function answer(question: string, decision: ManualDecision) {
    const pending = () => interactive.status()[0]?.pending
    await expect.poll(() => pending()?.view.caseId).toBe(question)
    interactive.control(run, 'answer', pending()!.token, decision)
  }
  await answer('Q9001', { text: '42' })
  await answer('Q0005', {
    calls: [
      { name: 'query', arguments: { input: 1986 } },
      { name: 'get_exam', arguments: {} },
    ],
  })
  await answer('Q0005', {
    text: JSON.stringify({
      answers: [5, 4, 6, 2],
      program:
        'function solve(n) { return [...String(n)].reduce((s,c) => s + ("069".includes(c) ? 1 : c === "8" ? 2 : 0), 0) }',
    }),
  })
  await expect.poll(() => interactive.active(run)).toBe(false)
  expect(interactive.error(run)).toBeUndefined()
}

test('新增普通题跨 IndexedDB 与 SQLite 往返，去重、复判、比较和可选程序验证', async ({ page }) => {
  const { Workbench } = await import('../../packages/engine/local/workbench.ts')
  const root = mkdtempSync(join(tmpdir(), 'question-hosts-'))
  const db = new Workspace(join(root, 'workspace'), root)
  const work = new Workbench(db, { docker: false, chromium: false, trusted: false, disabled: [] })
  try {
    // 静态站只接收编译产物。本地工作台从同一份 content 重新读取并校验。
    const output = await compile(root)
    await page.route('**/data/questions/**', (route) => {
      const relative = new URL(route.request().url()).pathname.split('/data/questions/')[1]
      return route.fulfill({ path: join(output, relative) })
    })
    const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
    await page.goto('harness/')
    await page.locator('astro-island:not([ssr])').waitFor()
    await click('题库')
    await page.getByLabel('选择 Q9001').check()
    await click('配置并测试')
    await click('手动调试')
    await click('开始测试')
    await click('最终文本')
    await page.getByLabel('最终答案').fill('41')
    await click('提交最终文本')
    await expect(page.locator('.wh-ex-table tbody')).toContainText('未通过')
    await click('导出结果')
    await page.getByLabel('完整执行轨迹').check()
    const pending = page.waitForEvent('download')
    await click('下载 ZIP')
    const zip = readFileSync(await (await pending).path())
    await page.keyboard.press('Escape')

    expect(await work.import(zip, true)).toMatchObject({ added: 1, mismatch: 0, incompatible: 0 })
    const original = db.load(db.library().rows[0].id)
    expect(original.frozen.answer).toBe(41)
    expect(original.trace?.submission).toBe(41)
    expect(original.evaluations.map((e) => [e.source, e.grade?.score])).toEqual([
      ['imported', 0],
      ['verified', 0],
    ])
    const id = original.attempt.id
    await work.handle('core', 'regrade', { id })
    expect(await work.import(zip, true)).toMatchObject({ added: 0, duplicate: 1 })
    const checked = db.load(id)
    expect(checked.frozen).toEqual(original.frozen)
    expect(checked.attempt.digest).toBe(original.attempt.digest)
    expect(db.source(id)).toBe('imported')
    expect(checked.evaluations).toHaveLength(3)
    expect(checked.evaluations.slice(0, 2)).toEqual(original.evaluations)
    expect(checked.evaluations[2]).toMatchObject({ source: 'local', grade: { score: 0 } })

    await answerLocally(work)
    const { rows, runs, catalog } = await work.state()
    expect(rows).toHaveLength(3)
    expect(compareResults(runs, rows, ids, 'mean', catalog.questions)).toMatchObject([
      { score: 0.75 },
    ])
    expect(
      rows.find((r) => r.questionId === 'Q0005')?.evaluation?.grade?.metrics?.programPassed,
    ).toBe(64)
    const exchanged = await work.handle('core', 'export', {
      ids: rows.map((row) => row.id),
      options: { traces: true, programs: true },
    })
    if (!(exchanged instanceof Uint8Array)) throw new Error('本地工作台未生成结果 ZIP')
    await click('题库')
    await click('导入结果')
    await page.getByLabel('选择结果包').setInputFiles({
      name: 'local.zip',
      mimeType: 'application/zip',
      buffer: Buffer.from(exchanged),
    })
    await expect(page.getByText('新增 2', { exact: true })).toBeVisible()
    await expect(page.getByText('重复 1', { exact: true })).toBeVisible()
    await expect(page.getByText('评分差异 0', { exact: true })).toBeVisible()
    await click('确认导入')
    await expect(page.getByText('已导入测试结果。')).toBeVisible()
    await page.reload()
    await expect(page.getByRole('button', { name: '本地复测 2/2' })).toBeVisible()
    await click('成绩与比较')
    const matrix = page.locator('.wh-ex-matrix tbody')
    await expect(matrix.locator('b')).toHaveText('75%')
    await page.getByLabel('统计方式').selectOption('first')
    await expect(matrix.locator('b')).toHaveText('50%')

    // 导入只复核预测。必须明确请求重新评分，浏览器才可执行 ZIP 中的程序。
    await page
      .locator('.wh-ex-table')
      .getByRole('button', { name: /^Q0005 ·/ })
      .click()
    await expect(page.getByText(/程序尚未复测/).filter({ visible: true })).toBeVisible()
    await click('重新评分')
    await expect(page.getByText('历次评分 · 3')).toBeVisible()
    await expect(page.getByText('程序复测 64 / 64').filter({ visible: true })).toBeVisible()
  } finally {
    await work.close()
    rmSync(root, { recursive: true, force: true })
  }
})
