import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { parse } from 'yaml'
import {
  listRegisteredModels,
  pickPokerHighlightSeeds,
  publishRun,
  registerModel,
  resolveModel,
  scaffoldBenchmark,
  suggestRunId,
} from '../packages/cli/publish.ts'
import { unzipSync } from 'fflate'
import { sanitizeText } from '../packages/engine/local/evidence.ts'
import { validateVerdict, judgeProject } from '../packages/engine/local/judge.ts'
import { createHtmlProject } from '../packages/engine/local/html.ts'
import { serve } from '../packages/engine/local/server.ts'
import { Store } from '../packages/engine/local/store.ts'
import { parseRun } from '../packages/cli/run.ts'

function createTempRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'llmbench-repo-'))
  mkdirSync(join(dir, 'content/models'), { recursive: true })
  mkdirSync(join(dir, 'content/topics'), { recursive: true })
  mkdirSync(join(dir, 'content/benchmarks'), { recursive: true })
  writeFileSync(join(dir, 'content/topics/agent.yaml'), 'name: 智能体编程\n')
  writeFileSync(join(dir, 'content/topics/induction.yaml'), 'name: 归纳推理\n')
  writeFileSync(join(dir, 'content/topics/spatial.yaml'), 'name: 空间智能\n')
  return dir
}

test('模型注册、ID 生成与 Poker 精选种子抽取', (t) => {
  const repo = createTempRepo()
  t.after(() => rmSync(repo, { recursive: true, force: true }))

  const added = registerModel({ id: 'claude-4-5-sonnet', name: 'Claude 4.5 Sonnet' }, repo)
  assert.deepEqual(added, { id: 'claude-4-5-sonnet', name: 'Claude 4.5 Sonnet' })
  assert.equal(listRegisteredModels(repo).length, 1)

  const resolved = resolveModel('Claude 4.5 Sonnet', {}, repo)
  assert.equal(resolved.id, 'claude-4-5-sonnet')
  assert.throws(() => resolveModel('Unknown Model', {}, repo), /未在 content\/models\//)

  const auto = resolveModel('New Model X', { register: true }, repo)
  assert.equal(auto.id, 'new-model-x')
  assert.equal(listRegisteredModels(repo).length, 2)

  assert.equal(
    suggestRunId({ model: 'gemini-2.5-pro', effort: 'high', tool: 'Antigravity CLI' }),
    'gemini-2.5-pro-high-antigravity-cli',
  )

  const games = [
    { seed: 'SEED_WIN_HIGH', status: 'win', peakAnte: 8, round: 24, bestHandScore: 950000 },
    { seed: 'SEED_WIN_LOW', status: 'win', peakAnte: 8, round: 24, bestHandScore: 50000 },
    { seed: 'SEED_LOSS_CLOSE', status: 'loss', peakAnte: 8, round: 23, bestHandScore: 40000 },
    { seed: 'SEED_LOSS_EARLY', status: 'loss', peakAnte: 2, round: 5, bestHandScore: 1200 },
  ]
  const greedyGames = [
    { seed: 'SEED_WIN_HIGH', status: 'loss', peakAnte: 3, round: 8, bestHandScore: 3000 },
    { seed: 'SEED_WIN_LOW', status: 'loss', peakAnte: 2, round: 6, bestHandScore: 2000 },
    { seed: 'SEED_LOSS_CLOSE', status: 'loss', peakAnte: 5, round: 14, bestHandScore: 8000 },
    { seed: 'SEED_LOSS_EARLY', status: 'loss', peakAnte: 6, round: 18, bestHandScore: 12000 },
  ]
  const seeds = pickPokerHighlightSeeds({ games } as never, { games: greedyGames } as never)
  assert.equal(seeds.length, 4)
  assert.equal(seeds[0], 'SEED_WIN_HIGH')
  assert.ok(seeds.includes('SEED_LOSS_CLOSE'))
  assert.ok(seeds.includes('SEED_LOSS_EARLY'))
})

test('通用 metrics / html 评测脚手架创建与 publishRun 写入校验', async (t) => {
  const repo = createTempRepo()
  t.after(() => rmSync(repo, { recursive: true, force: true }))

  registerModel({ id: 'test-model', name: 'Test Model' }, repo)

  const metricsBench = await scaffoldBenchmark({
    id: 'agent-ops',
    title: '智能体运维基准',
    description: '测试自动化运维任务完成率与耗时',
    kind: 'metrics',
    topic: 'agent',
    category: 'formal',
    repoRoot: repo,
  })
  assert.ok(existsSync(join(metricsBench.folder, 'benchmark.yaml')))
  assert.ok(existsSync(join(metricsBench.folder, 'README.md')))

  const publishedMetrics = await publishRun({
    benchmark: 'agent-ops',
    id: 'test-model-high',
    model: 'test-model',
    effort: 'high',
    tool: 'CLI 1.0',
    date: '2026-12-23',
    resultsData: {
      metrics: { score: 87.5, 'pass-rate': 0.9, elapsed_seconds: 123 },
      items: [{ id: 'case-1', title: '日志排障', status: 'pass', score: 90, note: '一次定位根因' }],
    },
    judge: {
      model: 'Judge Model',
      date: '2026-12-23',
      blind: true,
      scores: { 综合表现: 90 },
      flags: [],
      edited: false,
      evidence_sha256: '1'.repeat(64),
      rubric: 'generic-v1',
    },
    review: '## 盲评结论\n\n整体定位准确。',
    repoRoot: repo,
  })
  assert.ok(existsSync(join(publishedMetrics.dir, 'run.yaml')))
  assert.ok(existsSync(join(publishedMetrics.dir, 'results.json')))
  assert.ok(existsSync(join(publishedMetrics.dir, 'review.md')))
  const runYaml = parse(readFileSync(join(publishedMetrics.dir, 'run.yaml'), 'utf8'))
  assert.equal(runYaml.model, 'Test Model')
  assert.equal(runYaml.judge.blind, true)
  assert.equal(runYaml.judge.scores['综合表现'], 90)

  const htmlBench = await scaffoldBenchmark({
    id: 'mini-widget',
    title: '单文件小组件',
    kind: 'html',
    topic: 'spatial',
    category: 'fun',
    repoRoot: repo,
  })
  assert.ok(existsSync(join(htmlBench.folder, 'prompt.md')))

  const publishedHtml = await publishRun({
    benchmark: 'mini-widget',
    id: 'test-model-v1',
    model: 'test-model',
    date: '2026-12-23',
    htmlContent: '<!doctype html><html><body><h1>Demo</h1></body></html>',
    review: '交互清晰，无报错。',
    repoRoot: repo,
  })
  assert.ok(existsSync(join(publishedHtml.dir, 'artifact.html')))
  assert.ok(existsSync(join(publishedHtml.dir, 'review.md')))
})

const htmlVerdict = {
  summary: '结构清晰、交互可用',
  scores: { 外观还原: 80, 结构正确性: 85, 交互体验: 90, 代码实现: 78 },
  flags: [],
  review: '## 盲评结论\n\n从源码看界面简洁清晰，核心按钮响应正常，未提供运行记录。',
}

test('盲评使用固定维度和百分制，拒绝不完整结论、敏感内容及错误的项目字段', () => {
  const validate = (patch: object, project = 'html') =>
    validateVerdict(Buffer.from(JSON.stringify({ ...htmlVerdict, ...patch })), project)
  assert.deepEqual(validate({}), htmlVerdict)
  for (const patch of [
    { scores: undefined },
    { flags: undefined },
    { summary: undefined },
    { scores: { 任意: 87 } },
    { scores: { ...htmlVerdict.scores, 代码实现: 101 } },
    { scores: { ...htmlVerdict.scores, 结构正确性: 8.5 } },
    { scores: { ...htmlVerdict.scores, 多余: 80 } },
    { summary: '/Users/alice/file' },
    { flags: ['/home/author/key'] },
    { strategy: htmlVerdict.review },
  ])
    assert.throws(() => validate(patch))
  for (const raw of [
    '<script>alert(1)</script>',
    '![x](https://evil.example/a.png)',
    '/Users/alice/secret/run.json',
  ])
    assert.throws(() => validate({ review: htmlVerdict.review + raw }))
  const scores = { 策略深度: 89, 稳定性: 90, 经济运营: 91 }
  assert.throws(() => validate({ scores }, 'poker-rogue'), /strategy/)
  assert.ok(validate({ scores, strategy: htmlVerdict.review }, 'poker-rogue').strategy)
  assert.equal(
    sanitizeText('kimi-k3.1-pro-high-kimi-code', ['Kimi K3.1 Pro', 'Kimi Code']),
    'Candidate-high-Candidate',
  )
  assert.equal(
    sanitizeText('DeepSeek-V4 CLI(pi)', ['deepseek-v4', 'CLI', 'pi']),
    'Candidate Candidate(Candidate)',
  )
})

test('本地控制台全流程：HTML 上传冻结 -> 盲评脱敏证据包 -> 裁判提交 -> 一键收录', async (t) => {
  const repo = createTempRepo()
  const storeRoot = mkdtempSync(join(tmpdir(), 'llmbench-local-'))
  t.after(() => {
    rmSync(repo, { recursive: true, force: true })
    rmSync(storeRoot, { recursive: true, force: true })
  })

  await scaffoldBenchmark({
    id: 'cast-infinity',
    title: '魔金永',
    kind: 'html',
    topic: 'spatial',
    category: 'fun',
    repoRoot: repo,
  })
  registerModel({ id: 'secret-model-x', name: 'Secret Model X' }, repo)

  const projects = [createHtmlProject(repo), judgeProject]
  const store = new Store(storeRoot, projects, 'local', repo)

  // 1. Create HTML session and upload + freeze
  const candidate = store.create('Secret Model X · MySecretTool', 'html', 'cast-infinity', {
    model: 'secret-model-x',
    tool: 'MySecretTool',
    effort: 'high',
  })
  const htmlBytes = Buffer.from(
    '<!doctype html><html><body><h1>Secret Model X Widget</h1><button>Spin</button></body></html>',
    'utf8',
  )
  const report = store.test(candidate, htmlBytes, new URLSearchParams())
  await store.queue
  assert.equal(report.status, 'completed', report.error)
  assert.equal(report.eligible, true)
  store.submit(candidate, report.testId)

  // 2. Create blind judge session
  const judge = store.createJudgeSession(candidate, {
    model: 'Judge Alpha',
    tool: 'Judge CLI',
  })
  assert.equal(judge.meta.project, 'judge')
  assert.equal(judge.meta.targetSessionId, candidate.meta.id)

  // Verify evidence pack exists and candidate identifiers are redacted
  const evidenceDir = join(storeRoot, 'sessions', judge.meta.id, 'evidence')
  const manifest = readFileSync(join(evidenceDir, 'manifest.json'), 'utf8')
  const artifact = readFileSync(join(evidenceDir, 'artifact.html'), 'utf8')
  assert.ok(!manifest.includes('secret-model-x'))
  assert.ok(!manifest.includes('MySecretTool'))
  assert.ok(!artifact.includes('Secret Model X'))

  // 3. Judge AI validates, tests, and freezes verdict.json
  const verdictRaw = JSON.stringify(htmlVerdict)
  const jCtx = store.context(judge)
  const jProj = store.project('judge')
  const checkRes = await jProj.check!(jCtx, Buffer.from(verdictRaw, 'utf8'), new URLSearchParams())
  assert.equal((checkRes as { valid: boolean }).valid, true)

  const jReport = store.test(judge, verdictRaw, new URLSearchParams())
  await store.queue
  assert.equal(jReport.status, 'completed', jReport.error)
  assert.equal(jReport.eligible, true)
  store.submit(judge, jReport.testId)

  const view = store.view(candidate, 'http://127.0.0.1:6101')
  assert.equal(view.judges.length, 1)
  assert.equal(view.judges[0].frozen, true)
  assert.equal(view.judges[0].verdict?.summary, '结构清晰、交互可用')

  const runDir = join(
    repo,
    'content/benchmarks/cast-infinity/runs/secret-model-x-high-mysecrettool',
  )
  const publish = { judgeSessionId: judge.meta.id }
  const published = await store.publishSession(candidate, publish)
  assert.equal(published.dir, runDir)
  assert.ok(existsSync(join(runDir, 'artifact.html')))
  assert.ok(existsSync(join(runDir, 'review.md')))
  const meta = parse(readFileSync(join(runDir, 'run.yaml'), 'utf8'))
  assert.equal(meta.judge.model, 'Judge Alpha')
  assert.equal(meta.judge.blind, true)
  assert.equal(meta.judge.rubric, 'html-v1')
  assert.equal(meta.judge.edited, false)
  assert.equal(meta.judge.evidence_sha256, judge.meta.binding?.evidenceSha256)
  const catalog = () =>
    JSON.parse(readFileSync(join(repo, 'site/public/data/catalog.json'), 'utf8')).benchmarks[0]
      .runs[0]
  assert.equal(catalog().judge.model, 'Judge Alpha')
  const second = store.create('other', 'html', 'cast-infinity', { model: 'Secret Model X' })
  const alt = store.test(second, htmlBytes, new URLSearchParams())
  await store.queue
  store.submit(second, alt.testId)
  await assert.rejects(store.publishSession(second, publish), /裁判不属于/)
  await store.publishSession(candidate, {
    ...publish,
    overwrite: true,
    review: htmlVerdict.review + '（编辑过）',
  })
  assert.equal(catalog().judge.edited, true)
  assert.equal(store.verdictOf(judge)?.review, htmlVerdict.review)
  await store.publishSession(candidate, { judgeSessionId: null, overwrite: true })
  assert.equal(catalog().judge, undefined)
  assert.ok(!existsSync(join(runDir, 'review.md')))
  store.updateMetadata(candidate, { tool: 'Revised tool' })
  assert.equal(store.view(candidate, '').judges[0].stale, true)
  await assert.rejects(store.publishSession(candidate, publish), /过期/)
})

test('HTTP 管理接口支持 /admin/models、/admin/benchmarks、/upload 与 /judge', async (t) => {
  const repo = createTempRepo()
  const storeRoot = mkdtempSync(join(tmpdir(), 'llmbench-http-'))
  const app = await serve(storeRoot, 0, [createHtmlProject(repo), judgeProject], 'local', repo)
  t.after(async () => {
    await app.close()
    rmSync(repo, { recursive: true, force: true })
    rmSync(storeRoot, { recursive: true, force: true })
  })
  const headers = {
    Authorization: 'Bearer ' + app.db.admin,
    'Content-Type': 'application/json',
  }

  // Register model via HTTP
  const addModel = await fetch(app.origin + '/admin/models', {
    method: 'POST',
    headers,
    body: JSON.stringify({ id: 'demo-llm', name: 'Demo LLM' }),
  })
  assert.equal(addModel.status, 201)
  const models = await (await fetch(app.origin + '/admin/models', { headers })).json()
  assert.equal(models.length, 1)

  // Scaffold HTML benchmark via HTTP
  const addBench = await fetch(app.origin + '/admin/benchmarks', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      id: 'demo-html',
      title: '演示作品',
      kind: 'html',
      topic: 'spatial',
      category: 'fun',
    }),
  })
  assert.equal(addBench.status, 201)

  // Create session -> upload & freeze -> create blind judge session
  const created = await (
    await fetch(app.origin + '/admin/sessions', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Demo Run',
        project: 'html',
        option: 'demo-html',
        model: 'demo-llm',
        tool: 'TestTool',
      }),
    })
  ).json()

  const uploaded = await fetch(app.origin + `/admin/sessions/${created.id}/upload?freeze=1`, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + app.db.admin },
    body: '<!doctype html><html><body><p>Hello</p></body></html>',
  })
  assert.equal(uploaded.status, 201)
  const afterUpload = await uploaded.json()
  assert.ok(afterUpload.final)

  const judgeRes = await fetch(app.origin + `/admin/sessions/${created.id}/judge`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ model: 'Blind Judge 1' }),
  })
  assert.equal(judgeRes.status, 201)
  const judgeSession = await judgeRes.json()
  assert.equal(judgeSession.project, 'judge')
  assert.equal(judgeSession.targetSessionId, created.id)

  // Judge AI fetches /task and /evidence via single-link token
  const taskMd = await (await fetch(judgeSession.taskUrl)).text()
  assert.match(taskMd, /盲评裁判/)
  const base = judgeSession.taskUrl.slice(0, -5)
  const manifestRes = await fetch(base + '/evidence')
  assert.equal(manifestRes.status, 200)
  const manifestText = await manifestRes.text()
  assert.ok(!manifestText.includes('demo-llm'))
  assert.ok(!manifestText.includes('TestTool'))
  assert.ok(!manifestText.includes(created.id))
  const packet = unzipSync(
    new Uint8Array(await (await fetch(base + '/evidence.zip')).arrayBuffer()),
  )
  assert.deepEqual(Object.keys(packet).sort(), [
    'artifact.html',
    'manifest.json',
    'prompt.md',
    'rubric.md',
  ])
  assert.match(Buffer.from(packet['rubric.md']).toString(), /html-v1/)
  const adminZip = await fetch(
    app.origin + '/admin/sessions/' + judgeSession.id + '/evidence.zip',
    { headers },
  )
  assert.deepEqual(unzipSync(new Uint8Array(await adminZip.arrayBuffer())), packet)
  assert.equal((await fetch(base + '/files/manifest.json')).status, 404)
  const submit = (path: string, body: unknown) =>
    fetch(base + path, { method: 'POST', body: JSON.stringify(body) })
  assert.equal((await submit('/check', htmlVerdict)).status, 200)
  const test = await (await submit('/test', htmlVerdict)).json()
  await app.db.queue
  assert.equal((await submit('/submit', { testId: test.testId })).status, 201)
  const publish = await fetch(app.origin + '/admin/sessions/' + created.id + '/publish', {
    method: 'POST',
    headers,
    body: JSON.stringify({ judgeSessionId: judgeSession.id }),
  })
  assert.equal(publish.status, 201, await publish.text())
  const publicData = readFileSync(join(repo, 'site/public/data/catalog.json'), 'utf8')
  assert.match(publicData, /Blind Judge 1/)
  assert.ok(!publicData.includes(created.id))
  assert.ok(!publicData.includes(judgeSession.id))
})

test('会话元数据手工填报接口支持部分填写、清空与持久化，且 parseRun 支持 model_seconds', async (t) => {
  // 1. parseRun 校验：允许省略全部可选字段，也接受 model_seconds 与 human_interventions
  const minimal = parseRun({ model: 'Demo LLM', date: '2026-12-23' }, true)
  assert.equal(minimal.usage, undefined)
  assert.equal(minimal.execution, undefined)

  const full = parseRun(
    {
      model: 'Claude 4.5 Sonnet',
      date: '2026-12-23',
      tool: 'Claude Code 1.2.0',
      effort: 'high',
      execution: { turns: 2, human_interventions: 1 },
      usage: {
        model_seconds: 94.5,
        input_tokens: 25000,
        cached_input_tokens: 180000,
        output_tokens: 12000,
      },
    },
    true,
  )
  assert.equal(full.usage?.model_seconds, 94.5)
  assert.equal(full.execution?.human_interventions, 1)

  // 2. HTTP /admin/sessions/:id/metadata 持久化与清空
  const repo = createTempRepo()
  const storeRoot = mkdtempSync(join(tmpdir(), 'llmbench-meta-'))
  const app = await serve(storeRoot, 0, [createHtmlProject(repo), judgeProject], 'local', repo)
  t.after(async () => {
    await app.close()
    rmSync(repo, { recursive: true, force: true })
    rmSync(storeRoot, { recursive: true, force: true })
  })
  const headers = {
    Authorization: 'Bearer ' + app.db.admin,
    'Content-Type': 'application/json',
  }

  await fetch(app.origin + '/admin/benchmarks', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      id: 'meta-html',
      title: '元数据测试',
      kind: 'html',
      topic: 'spatial',
      category: 'fun',
    }),
  })
  const created = await (
    await fetch(app.origin + '/admin/sessions', {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Meta Run', project: 'html', option: 'meta-html' }),
    })
  ).json()

  // 部分填写（允许其余字段为空/省略）
  const saveRes = await fetch(app.origin + `/admin/sessions/${created.id}/metadata`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: 'Claude 4.5 Sonnet',
      effort: 'high',
      tool: 'Claude Code',
      execution: { human_interventions: 1 },
      usage: {
        model_seconds: 62.5,
        input_tokens: 12000,
        cached_input_tokens: 80000,
        output_tokens: 4500,
      },
    }),
  })
  assert.equal(saveRes.status, 200)
  const saved = await saveRes.json()
  assert.equal(saved.model, 'Claude 4.5 Sonnet')
  assert.equal(saved.effort, 'high')
  assert.equal(saved.tool, 'Claude Code')
  assert.equal(saved.execution?.human_interventions, 1)
  assert.equal(saved.usage?.model_seconds, 62.5)
  assert.equal(saved.usage?.cached_input_tokens, 80000)

  // 从磁盘重新加载 Store 验证持久化
  const reloaded = new Store(storeRoot, [createHtmlProject(repo), judgeProject], 'local', repo)
  const reloadedSession = reloaded.sessions.find((item) => item.meta.id === created.id)!
  const reloadedView = reloaded.view(reloadedSession, app.origin)
  assert.equal(reloadedView.usage?.model_seconds, 62.5)
  assert.equal(reloadedView.execution?.human_interventions, 1)

  // 允许全部留空/清空
  const clearRes = await fetch(app.origin + `/admin/sessions/${created.id}/metadata`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: '',
      effort: '',
      tool: '',
      execution: {},
      usage: {},
    }),
  })
  assert.equal(clearRes.status, 200)
  const cleared = await clearRes.json()
  assert.equal(cleared.model, undefined)
  assert.equal(cleared.effort, undefined)
  assert.equal(cleared.tool, undefined)
  assert.equal(cleared.execution, undefined)
  assert.equal(cleared.usage, undefined)

  // 非法负数返回 400
  const badRes = await fetch(app.origin + `/admin/sessions/${created.id}/metadata`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ model: 'invalid change', usage: { model_seconds: -5 } }),
  })
  assert.equal(badRes.status, 400)
  assert.equal(app.db.sessions.find((s) => s.meta.id === created.id)!.meta.model, undefined)
})
