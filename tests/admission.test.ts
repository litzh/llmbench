import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Workspace } from '../packages/engine/local/workspace.ts'
import {
  Admission,
  type AdmissionList,
  type AdmissionPreview,
  type AdmissionReceipt,
} from '../packages/engine/local/admission.ts'
import { build } from '../packages/cli/build.ts'
import { registerModel, scaffoldBenchmark } from '../packages/cli/publish.ts'
import { optionsSchema } from '../packages/engine/types.ts'
import { presetForTier } from '../packages/engine/harness/config.ts'
import { createNodeSandbox } from '../packages/engine/harness/node-sandbox.ts'
import { createRun, makeProfile } from '../packages/engine/experiments/attempt.ts'
import { exportResults, readResults } from '../packages/engine/experiments/archive.ts'
import { prepareQueue } from '../packages/engine/experiments/queue.ts'
import type { HarnessRunHost } from '../packages/engine/harness/context.ts'
import type { AttemptRecord, TestRun } from '../packages/engine/experiments/types.ts'

async function project(t: TestContext) {
  const repo = mkdtempSync(join(tmpdir(), 'llmbench-admit-'))
  const db = new Workspace(join(repo, 'workspace'), repo)
  const admission = new Admission(db)
  t.after(() => {
    db.close()
    rmSync(repo, { recursive: true, force: true })
  })
  for (const id of ['Q0001', 'Q0005'])
    cpSync('content/questions/' + id, join(repo, 'content/questions', id), { recursive: true })
  const topic = join(repo, 'content/topics')
  mkdirSync(topic, { recursive: true })
  writeFileSync(join(topic, 'agent.yaml'), 'name: Agent\n')
  registerModel({ id: 'example', name: 'Registered' }, repo)
  registerModel({ id: 'alias', name: 'Other' }, repo)
  await scaffoldBenchmark({ id: 'test', title: 'test', kind: 'exact', repoRoot: repo })
  const questions = (await db.questions()).questions
  async function make(mode: 'live' | 'demo' = 'live', box = false) {
    const config = presetForTier('L3')
    const tools = [
      { name: 'query', arguments: '{"input":1986}' },
      { name: 'get_exam', arguments: '{}' },
      {
        name: 'submit',
        arguments: JSON.stringify({
          answer: { answers: [5, 4, 6, 2], program: 'function solve(n){return 0}' },
        }),
      },
    ]
    const host: HarnessRunHost = {
      mode,
      sandbox: createNodeSandbox(),
      options: optionsSchema.parse({ model: 'model-name', stream: false, inputPrice: 54321 }),
      systemPrompt: 'sensitive prompt',
      baseUrl: 'https://private.example/v1',
      signal: new AbortController().signal,
      send: async () => {
        const item = box && tools.shift()
        const choice = item
          ? {
              message: {
                content: '',
                tool_calls: [{ id: item.name, type: 'function', function: item }],
              },
              finish_reason: 'tool_calls',
            }
          : { message: { content: '233168' }, finish_reason: 'stop' }
        return Response.json({ choices: [choice] })
      },
    }
    const run = await createRun(questions, await makeProfile(config, host), 'Private run title')
    let record: AttemptRecord | undefined
    const execute = await prepareQueue({
      run,
      host,
      questions: [questions[box ? 1 : 0]],
      previous: [],
      pauseRequested: () => false,
      writer: {
        async saveRun() {},
        async saveAttempt(r) {
          record = r
        },
        async saveEvaluation(e) {
          record!.evaluations.push(e)
        },
      },
    })
    await execute()
    assert.ok(record)
    assert.equal(record.attempt.status, 'submitted', record.attempt.error)
    return { record, run }
  }
  const add = ({ run, record }: { run: TestRun; record: AttemptRecord }) => {
    db.saveRun(run)
    db.saveAttempt(record)
    return record.attempt.id
  }
  const list = () => admission.handle('list', {}) as Promise<AdmissionList>
  const preview = (id: string, options: object = {}) =>
    admission.handle('preview', {
      items: [{ id, modelId: 'example' }],
      ...options,
    }) as Promise<AdmissionPreview>
  const publish = (token: string) =>
    admission.handle('publish', { token, confirm: true }) as Promise<AdmissionReceipt>
  const read = (path: string) =>
    JSON.parse(readFileSync(join(repo, 'site/public/data/question-results', path), 'utf8'))
  return { db, repo, admission, make, add, list, preview, publish, read }
}

test('v0.5 · 逐条复判收录，公开白名单、分片、快照、重复冲突与预览确认', async (t) => {
  const { db, repo, admission, make, add, list, preview, publish, read } = await project(t)
  const entry = await make()
  entry.record.evaluations[0].grade!.score = 0
  const id = add(entry)
  const other = add(await make())
  const manual = add(await make('demo'))
  assert.equal((await list()).items.find((a) => a.id === manual)?.source, 'demo')
  await assert.rejects(preview(manual), /演示/)
  await assert.rejects(preview(id, { items: [{ id, modelId: 'missing' }] }), /模型/)
  await assert.rejects(preview(id, { items: Array(2).fill({ id, modelId: 'example' }) }), /重复/)
  const { review, token, path, warnings } = await preview(id)
  assert.match(warnings.join(''), /复判/)
  assert.equal(review.evaluations[0].score, 1)
  assert.equal(review.attempts[0].answer, 233168)
  assert.equal(review.attempts[0].source, 'managed')
  assert.doesNotMatch(
    JSON.stringify(review),
    /private.example|sensitive prompt|Private run title|54321|contextControlSecret|checks|reasoning/,
  )
  assert.equal(existsSync(join(repo, path)), false)
  await assert.rejects(admission.handle('publish', { token }))
  await assert.rejects(admission.handle('publish', { token, confirm: true, review }))
  const response = await publish(token)
  assert.equal(response.warning, '')
  assert.ok(db.backups().includes(response.backup))
  assert.equal(db.load(id).evaluations.at(-1)?.grade?.score, 1)
  // 固定 v0.5 的公开输出。每次生成的 ID、时间与作答摘要只和本次记录核对。
  const baseline = JSON.parse(
    readFileSync(join(import.meta.dirname, 'fixtures/v0.5/publishing.json'), 'utf8'),
  )
  const { id: publicationId, created } = review.manifest
  const { digest, startedAt, elapsedSeconds } = entry.record.attempt
  const row = {
    ...baseline.result,
    id,
    publicationId,
    digest,
    startedAt,
    elapsedSeconds,
    evaluation: { ...baseline.result.evaluation, attemptId: id },
  }
  assert.deepEqual(read('catalog.json'), {
    ...baseline.catalog,
    publications: [{ id: publicationId, created, count: 1 }],
  })
  assert.deepEqual(read('questions/Q0001.json'), [row])
  assert.deepEqual(read('models/example.json'), [row])
  assert.deepEqual(read('profiles.json'), baseline.profiles)
  assert.equal((await list()).items.find((a) => a.id === id)!.reason, '已收录')
  await assert.rejects(publish(token), /预览/)
  await assert.rejects(preview(id), /已收录/)
  await assert.rejects(preview(other, { items: [{ id: other, modelId: 'alias' }] }), /映射/)
  await publish((await preview(other, { answers: false })).token)
  assert.equal(read('catalog.json').count, 2)
  assert.equal(
    'answer' in read('questions/Q0001.json').find((a: { id: string }) => a.id === other),
    false,
  )
  const source = join(repo, 'content/questions/Q0001/question.yaml')
  writeFileSync(source, readFileSync(source, 'utf8').replace('version: 1', 'version: 2'))
  await build(repo)
  assert.equal(read('catalog.json').questions[0].current, 0)
  assert.equal(read('questions/Q0001.json')[0].current, false)
  const broken = join(repo, path, 'evaluations.jsonl')
  writeFileSync(broken, JSON.stringify({ ...review.evaluations[0], score: 0 }) + '\n')
  await assert.rejects(build(repo), /摘要/)
  assert.equal(read('catalog.json').count, 2)
})

test('导入来源独立于评分，程序复测与公开源码需要独立授权', async (t) => {
  const { db, make, preview, publish, read } = await project(t)
  const entry = await make('live', true)
  const id = entry.record.attempt.id
  const bytes = await exportResults(
    { runs: [entry.run], records: [entry.record] },
    { programs: true, traces: true, prompts: true },
  )
  db.importResults(await readResults(bytes))
  await assert.rejects(preview(id), /来源/)
  const { review } = await preview(id, { confirmSource: true })
  assert.equal(review.attempts[0].source, 'imported')
  assert.equal(review.evaluations[0].source, 'verified')
  assert.equal(review.evaluations[0].program, undefined)
  assert.doesNotMatch(JSON.stringify(review), /function solve|sensitive prompt|hidden/)
  await assert.rejects(preview(id, { confirmSource: true, programs: true }), /复测/)
  await assert.rejects(preview(id, { confirmSource: true, replies: true }), /程序/)
  const authorized = await preview(id, {
    confirmSource: true,
    verifyPrograms: true,
    programs: true,
    replies: true,
    tools: true,
    prompts: true,
  })
  assert.equal(authorized.review.evaluations[0].program?.total, 64)
  await publish(authorized.token)
  const row = read('questions/Q0005.json')[0]
  const extra = read('artifacts/' + row.artifact + '.json')
  assert.match(extra.program, /function solve/)
  assert.equal(extra.systemPrompt, 'sensitive prompt')
  assert.ok(extra.turns[0].tools.length)
  assert.equal(row.source, 'imported')
  assert.equal(db.source(id), 'imported')
})

test('确认时重新检查题目与密钥，失败时回滚新增配置和投稿且保留之前的静态数据', async (t) => {
  const { db, repo, make, add, preview, publish, read } = await project(t)
  const id = add(await make())
  const one = await preview(id)
  const key = join(repo, 'content/questions/Q0001/question.yaml')
  const original = readFileSync(key)
  writeFileSync(key, original.toString().replace('version: 1', 'version: 2'))
  await assert.rejects(publish(one.token), /变化/)
  writeFileSync(key, original)
  const two = await preview(id)
  const path = join(repo, 'content/benchmarks/test/benchmark.yaml')
  writeFileSync(path, 'id: invalid\n')
  await assert.rejects(publish(two.token))
  assert.equal(read('catalog.json').count, 0)
  assert.equal(existsSync(join(repo, two.path)), false)
  assert.deepEqual(readdirSync(join(repo, 'content/question-results/profiles')), [])
  db.protect('sensitive prompt')
  await assert.rejects(preview(id, { prompts: true }), /凭据/)
})

test(
  '本地工作台从首页逐条选择、复判预览、确认收录并更新静态成绩',
  { skip: process.env.LLMBENCH_BROWSER !== '1', timeout: 45000 },
  async (t) => {
    const { chromium } = await import('@playwright/test')
    const { serve } = await import('../packages/engine/local/server.ts')
    const { repo, make, read } = await project(t)
    const { run, record } = await make()
    const app = await serve(join(repo, 'runs'), 0, undefined, 'local', repo)
    try {
      app.work.db.saveRun(run)
      app.work.db.saveAttempt(record)
      const browser = await chromium.launch({
        executablePath: process.env.CHROMIUM_BIN,
        chromiumSandbox: true,
      })
      try {
        const page = await browser.newPage()
        page.setDefaultTimeout(8000)
        await page.addInitScript(
          (key) => sessionStorage.setItem('bench-console', key),
          app.db.admin,
        )
        await page.goto(app.origin)
        const button = (name: string) => page.getByRole('button', { name, exact: true })
        await button('成绩收录').click()
        await page.getByRole('checkbox', { name: /^选择 Q0001 / }).check()
        assert.equal(await button('复判并预览').isEnabled(), false)
        await page.getByRole('combobox', { name: /^登记模型 model-name/ }).selectOption('example')
        await button('复判并预览').click()
        await page.getByText('233168', { exact: true }).waitFor()
        assert.equal(await button('确认写入项目').isEnabled(), false)
        assert.equal(read('catalog.json').count, 0)
        await page.getByLabel('我已核对成绩、来源和全部公开内容').check()
        await button('确认写入项目').click()
        await page.getByText('已收录 1 条成绩', { exact: true }).waitFor()
        await page.getByText('暂无待收录成绩', { exact: true }).waitFor()
        assert.equal(read('catalog.json').count, 1)
        assert.equal(read('models/example.json')[0].id, record.attempt.id)
        await page.getByLabel('显示全部 1 条').check()
        assert.equal(await page.getByRole('checkbox', { name: /^选择 Q0001 / }).isEnabled(), false)
        await page.setViewportSize({ width: 375, height: 812 })
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 375))
      } finally {
        await browser.close()
      }
    } finally {
      await app.close()
    }
  },
)
