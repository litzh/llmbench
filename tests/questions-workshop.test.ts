import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { parse, stringify } from 'yaml'
import { Workspace } from '@llmbench/local/workspace'
import { Workshop, type WorkshopDraft } from '@llmbench/local/workshop'
import { scaffoldBenchmark } from '@llmbench/publishing/publish'
import { newQuestion, readQuestions, testQuestion } from '@llmbench/publishing/questions'
import { repository } from '@llmbench/publishing/paths'
import { loadQuestion, evaluateQuestion, previewPaper, prepareQueue } from '@llmbench/catalog'
import { compileRule, customPuzzle } from '@llmbench/blackbox'
import { createNodeSandbox } from 'web-harness/node'
import { makeProfile, createRun } from '@llmbench/experiments'
import { presetForTier } from 'web-harness'
import { optionsSchema } from '@llmbench/model'

async function project(t: TestContext) {
  const repo = mkdtempSync(join(tmpdir(), 'llmbench-workshop-'))
  const db = new Workspace(join(repo, 'workspace'), repo)
  const workshop = new Workshop(db)
  const content = join(repo, 'content')
  t.after(() => {
    db.close()
    rmSync(repo, { force: true, recursive: true })
  })
  mkdirSync(join(content, 'topics'), { recursive: true })
  writeFileSync(join(content, 'topics/agent.yaml'), 'name: 示例\n')
  await scaffoldBenchmark({ id: 'test', kind: 'exact', title: 'Test', repoRoot: repo })
  const create = (type: string, existing?: string) =>
    workshop.handle('new', { type, existing }) as Promise<WorkshopDraft>
  const save = (d: WorkshopDraft, changes: Partial<WorkshopDraft>) => {
    const { id, revision, source, prompt, grading, fixtures, assets, structure } = d
    return workshop.handle('save', {
      id,
      revision,
      files: { source, prompt, grading, fixtures, assets, structure, ...changes },
    }) as Promise<WorkshopDraft>
  }
  const check = (d: WorkshopDraft) =>
    workshop.handle('check', d) as Promise<{
      review: {
        token: string
        minimum: number
        impact: { compatible: number; regrade: number; historical: number }
      }
    }>
  const publish = async (d: WorkshopDraft, token?: string) =>
    workshop.handle('publish', {
      ...d,
      confirm: true,
      token: token ?? (await check(d)).review.token,
    })
  return { repo, db, content, create, save, check, publish, workshop }
}

test('结构草稿只发布原始 JSON，原题保留编号，拒绝重复形状及篡改生成材料', async (t) => {
  const { workshop, db, content, create, save, check, publish } = await project(t)
  const source = (id: string) =>
    readFileSync(join(repository.content, 'questions', id, 'structure.json'), 'utf8')
  const initial = (await workshop.handle('new', {
    type: 'structure',
    structure: source('Q0109'),
  })) as WorkshopDraft
  assert.equal(initial.questionId, 'Q0001')
  assert.equal(initial.structure, true)
  assert.deepEqual(initial.assets, {})
  await assert.rejects(save(initial, { structure: undefined }), /不能更换题目来源/)
  const safe = await save(initial, { prompt: '伪造的题面', grading: '伪造的答案', fixtures: 'bad' })
  assert.equal(safe.prompt, '')
  assert.equal(safe.grading, '')
  const folder = join(content, 'questions', initial.questionId)
  assert.equal(existsSync(folder), false)
  const preview = (await workshop.handle('preview', safe)) as { input: { content: unknown[] } }
  assert.match(JSON.stringify(preview.input.content), /单位方块/)
  await publish(safe)
  assert.equal(existsSync(join(folder, 'question.yaml')), false)
  assert.equal(readFileSync(join(folder, 'structure.json'), 'utf8'), initial.source)
  const stale = await create('edit', initial.questionId)
  const editable = await create('edit', initial.questionId)
  const family = JSON.parse(editable.source)
  assert.equal(family.revision, 2)
  family.tags = ['桥形']
  const edited = await save(editable, { source: JSON.stringify(family) })
  await publish(edited)
  assert.equal((await db.question(initial.questionId)).version, 2)
  assert.deepEqual((await db.question(initial.questionId)).tags, ['MRBench', '桥形'])
  await assert.rejects(check(stale), /仓库题目已改动/)
  const copy = await create('copy', initial.questionId)
  await assert.rejects(check(copy), /已收录.*Q0001/)
  const added = await save(copy, { source: source('Q0113') })
  await publish(added)
  assert.equal(added.questionId, 'Q0002')
  assert.deepEqual(
    (await db.questions()).catalog.sets.find((s) => s.id === 'mrbench-all')?.questions,
    ['Q0001', 'Q0002'],
  )
})

test('本地私有草稿允许临时错误，校验、试玩、预览与正式发布分离，保留冻结版本并发检测', async (t) => {
  const { db, repo, content, create, save, check, publish, workshop } = await project(t)
  const d = await create('static')
  const broken = await save(d, { source: 'invalid: [' })
  await assert.rejects(save(d, {}), /另一窗口/)
  await assert.rejects(check(broken))
  assert.equal((await db.questions()).questions.length, 0)
  assert.equal(existsSync(join(content, 'questions')), false)
  const fixed = await save(broken, { source: d.source })
  const trial = (await workshop.handle('trial', { ...fixed, answer: 4 })) as {
    grade: { score: number }
  }
  assert.equal(trial.grade.score, 0)
  const { review } = await check(fixed)
  await assert.rejects(workshop.handle('publish', { ...fixed, token: review.token }))
  const changed = await save(fixed, { prompt: '求 1+4。' })
  await assert.rejects(publish(changed, review.token), /重新验证/)
  await publish(changed)
  assert.equal((await db.question(d.questionId)).prompt, '求 1+4。')
  assert.equal(db.backups().length, 1)
  assert.equal(db.list('drafts').length, 0)
  assert.ok(existsSync(join(repo, 'apps/site/public/data/questions/Q0001/question.json')))
  const revision = await create('edit', d.questionId)
  const stale = await create('edit', d.questionId)
  const edit = await save(revision, { prompt: '求 3+2。' })
  assert.equal((await check(edit)).review.minimum, 2)
  await assert.rejects(publish(edit), /递增版本/)
  const bumped = await save(edit, { source: stringify({ ...parse(edit.source), version: 2 }) })
  await publish(bumped)
  assert.equal((await db.question('Q0001')).version, 2)
  await assert.rejects(check(stale), /已改动/)
  const copy = await create('copy', 'Q0001')
  assert.equal(copy.questionId, 'Q0002')
  assert.equal(parse(copy.source).version, 1)
  assert.equal(copy.prompt, '求 3+2。')
  await workshop.handle('remove', copy)
  assert.equal(db.list('drafts').length, 1)
})

test('只修改评分规则可沿用题号版本，预览统计受影响的旧成绩且发布后保留原有评价', async (t) => {
  const { db, create, save, check, publish } = await project(t)
  const draft = await create('static')
  await publish(draft)
  const q = await db.question(draft.questionId)
  const host = {
    mode: 'demo' as const,
    options: optionsSchema.parse({ model: 'demo' }),
    sandbox: createNodeSandbox(),
    signal: new AbortController().signal,
  }
  const run = await createRun([q], await makeProfile(presetForTier('L0'), host), '验证旧成绩')
  const execute = await prepareQueue({
    run,
    host,
    questions: [q],
    previous: [],
    pauseRequested: () => false,
    writer: {
      async saveRun(item) {
        db.saveRun(item)
      },
      async saveAttempt(item) {
        db.saveAttempt(item)
      },
      async saveEvaluation(item) {
        db.saveEvaluation(item)
      },
    },
  })
  await execute()
  const { rows } = db.library()
  assert.equal(rows[0].evaluation?.grade?.score, 1)
  const edit = await create('edit', q.id)
  const update = await save(edit, {
    grading: stringify({ expected: 6 }),
    fixtures: stringify({
      cases: [
        { answer: 6, score: 1 },
        { answer: 5, score: 0 },
      ],
    }),
  })
  const { review } = await check(update)
  assert.equal(review.minimum, 1)
  assert.deepEqual(review.impact, { compatible: 1, regrade: 1, historical: 0 })
  await publish(update, review.token)
  assert.equal((await db.question(q.id)).contentHash, q.contentHash)
  assert.notEqual((await db.question(q.id)).gradingHash, q.gradingHash)
  assert.deepEqual(db.library().rows, rows)
})

test('工坊附件按授权投递，拒绝路径穿越，重建失败时回滚题面和版本基线', async (t) => {
  const { db, repo, content, create, save, publish, workshop } = await project(t)
  const d = await create('static')
  const options = parse(d.source)
  const asset = { type: 'text', delivery: 'javascript', path: 'assets/secret.csv' }
  const data = Buffer.from('example').toString('base64')
  const bad = await save(d, {
    source: stringify({ ...options, assets: [{ ...asset, path: 'assets/../secret.csv' }] }),
  })
  await assert.rejects(workshop.handle('preview', bad))
  const valid = await save(bad, {
    source: stringify({ ...options, assets: [asset] }),
    assets: { [asset.path]: data },
  })
  const preview = (await workshop.handle('preview', valid)) as { input: { scripts: string[] } }
  assert.deepEqual(preview.input.scripts, [asset.path])
  assert.doesNotMatch(JSON.stringify(preview), /example/)
  await publish(valid)
  const previous = readFileSync(join(content, 'question-versions.json'))
  const baseline = readFileSync(join(repo, 'apps/site/public/data/questions/catalog.json'))
  const edit = await create('edit', 'Q0001')
  const next = await save(edit, {
    source: stringify({ ...parse(edit.source), version: 2 }),
    prompt: '求 4+1。',
  })
  writeFileSync(join(content, 'benchmarks/test/benchmark.yaml'), 'id: invalid\n')
  await assert.rejects(publish(next))
  assert.deepEqual(readFileSync(join(content, 'question-versions.json')), previous)
  assert.deepEqual(
    readFileSync(join(repo, 'apps/site/public/data/questions/catalog.json')),
    baseline,
  )
  assert.equal(readFileSync(join(content, 'questions/Q0001/prompt.md'), 'utf8'), valid.prompt)
  assert.equal(db.list('drafts').length, 1)
})

test('自定义规则 CLI 草稿与工坊共用 QuickJS 编译，静态站仅读取映射，领卷避碰且复判可验证程序', async (t) => {
  const { db, repo, content, create, publish, workshop } = await project(t)
  const d = await create('custom')
  const trial = (await workshop.handle('trial', {
    ...d,
    queries: [10],
    answer: { answers: [3, 0, 4, 6] },
  })) as { grade: { score: number } }
  assert.equal(trial.grade.score, 4)
  await publish(d)
  const q = await db.question('Q0001')
  assert.equal(q.type, 'blackbox')
  const output = join(repo, 'apps/site/public/data/questions')
  const read = async (path: string) => readFileSync(join(output, path))
  const json = (await read('Q0001/question.json')).toString('utf8')
  assert.doesNotMatch(json, /function solve/)
  const loaded = await loadQuestion((await db.questions()).catalog.questions[0], read)
  assert.equal(loaded.type, 'blackbox')
  assert.equal(loaded.contentHash, q.contentHash)
  const result = await testQuestion(loaded)
  assert.equal(result.grade?.score, 4)
  const { state, expected } = previewPaper(loaded, [444, 0, 9])
  assert.equal(state.paper!.tests.includes(444), false)
  assert.equal(new Set([...state.paper!.tests, ...state.paper!.hidden]).size, 68)
  const grade = await evaluateQuestion(
    loaded,
    { answer: { ...expected, program: 'function solve(x){return x%7}' }, evidence: state },
    createNodeSandbox(),
  )
  assert.equal(grade.metrics?.programPassed, 64)
  state.log[0].output = 4
  await assert.rejects(
    evaluateQuestion(loaded, { answer: expected, evidence: state }, createNodeSandbox()),
    /查询结果/,
  )
  newQuestion(content, 'custom')
  const { questions, catalog } = await readQuestions(content)
  assert.equal(catalog.questions.length, 1)
  assert.equal(questions.length, 2)
})

test('有限域整数序列规则无主机权限，拒绝非确定性、样例错误、候选不足和域大小超限', async () => {
  const sandbox = createNodeSandbox()
  const rule = {
    type: 'custom' as const,
    description: '数组求和',
    seed: 567,
    input: { type: 'list' as const, min: -2, max: 2, minLength: 1, maxLength: 3 },
    output: 'integer' as const,
    examples: [{ input: [1, 2], output: 3 }],
    solve:
      'function solve(x){ if(typeof process!=="undefined" || typeof require!=="undefined" || typeof fetch!=="undefined") throw Error(); return x.reduce((a,n)=>a+n,0) }',
  }
  const compiled = await compileRule(rule, sandbox)
  const p = customPuzzle(compiled, 4, 64, 60)
  assert.equal(p.evaluate([-1, 1, 2]).output, 2)
  assert.throws(() => p.evaluate([3]))
  assert.throws(
    () => customPuzzle({ ...compiled, examples: [{ input: [1, 2], output: 2 }] }, 4, 64, 60),
    /样例/,
  )
  assert.throws(() => customPuzzle(compiled, 100, 64, 60), /候选/)
  await assert.rejects(
    compileRule({ ...rule, input: { ...rule.input, maxLength: 8 } }, sandbox),
    /8192/,
  )
  await assert.rejects(
    compileRule({ ...rule, solve: 'function solve(){return Math.random()}' }, sandbox),
    /执行失败/,
  )
  await assert.rejects(
    compileRule(
      { ...rule, solve: 'function solve(){return globalThis.n=(globalThis.n||0)+1}' },
      sandbox,
    ),
    /确定性/,
  )
})

test(
  '本地工坊界面可保存、恢复、试玩以及确认发布题目',
  { skip: process.env.LLMBENCH_BROWSER !== '1', timeout: 45000 },
  async (t) => {
    const { chromium } = await import('@playwright/test')
    const { serve } = await import('../apps/console/server.ts')
    const repo = mkdtempSync(join(tmpdir(), 'llmbench-workshop-browser-'))
    mkdirSync(join(repo, 'content/topics'), { recursive: true })
    writeFileSync(join(repo, 'content/topics/agent.yaml'), 'name: 示例\n')
    await scaffoldBenchmark({ id: 'test', kind: 'exact', title: 'Test', repoRoot: repo })
    const app = await serve(join(repo, 'runs'), 0, [], 'local', repo)
    const browser = await chromium.launch({
      headless: true,
      executablePath: process.env.CHROMIUM_BIN,
      chromiumSandbox: true,
    })
    t.after(async () => {
      await browser.close()
      await app.close()
      rmSync(repo, { force: true, recursive: true })
    })
    const page = await browser.newPage()
    page.setDefaultTimeout(8000)
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.addInitScript((key) => sessionStorage.setItem('bench-console', key), app.db.admin)
    await page.goto(app.origin)
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await button('题目工坊').click()
    await page.getByRole('button', { name: /新建静态题/ }).click()
    await page.getByLabel('题目名称').fill('加法试题')
    await button('保存草稿').click()
    await page.getByText('草稿已保存在本地工作区。').waitFor()
    await button('返回工坊').click()
    await button('继续编辑').click()
    assert.equal(await page.getByLabel('题目名称').inputValue(), '加法试题')
    await button('答案与规则').click()
    assert.match(
      await page.getByLabel('评分方式').locator('option[value=voxlang]').innerText(),
      /三维结构/,
    )
    await page.getByLabel(/提交答案 · JSON/).fill('5')
    await button('运行试玩').click()
    await page.getByText(/回答正确 · 1\/1/).waitFor()
    await button('验证并检查变更').click()
    await button('发布到题库').waitFor()
    assert.equal(existsSync(join(repo, 'content/questions/Q0001')), false)
    page.once('dialog', (d) => d.accept())
    await button('发布到题库').click()
    await page.getByText(/Q0001 已写入题库并重建/).waitFor()
    assert.match(
      readFileSync(join(repo, 'apps/site/public/data/questions/catalog.json'), 'utf8'),
      /加法试题/,
    )
    await page.getByRole('button', { name: /内置黑盒/ }).click()
    await button('答案与规则').click()
    const rules = page.getByLabel('内置规则')
    assert.equal(await rules.locator('option').count(), 42)
    await rules.selectOption('p41')
    await button('保存草稿').click()
    await page.getByText('草稿已保存在本地工作区。').waitFor()
    await button('返回工坊').click()
    await button('继续编辑').click()
    await button('答案与规则').click()
    assert.equal(await rules.inputValue(), 'p41')
    assert.equal(await rules.locator('option:checked').innerText(), 'B41 黑白方块')
    await button('返回工坊').click()
    await page.getByRole('button', { name: /自定义黑盒/ }).click()
    await button('答案与规则').click()
    const script = page.getByLabel(/规则函数 · JavaScript/)
    assert.match(await script.inputValue(), /function solve/)
    await button('运行试玩').click()
    await page.getByText(/参考答案:/).waitFor()
    assert.deepEqual(errors, [])
  },
)
