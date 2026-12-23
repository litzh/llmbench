import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import {
  cpSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { publishRun, scaffoldBenchmark } from '../packages/cli/publish.ts'
import { root } from '../packages/cli/build.ts'
import { Store } from '../packages/engine/local/store.ts'
import { solo } from '../packages/engine/local/solo.ts'
import { judgeProject } from '../packages/engine/local/judge.ts'
import { readManifest } from '../packages/engine/local/evidence.ts'

function sandbox(t: TestContext) {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), 'llmbench-publish-')))
  t.after(() => rmSync(repo, { recursive: true, force: true }))
  cpSync(join(root, 'content/topics'), join(repo, 'content/topics'), { recursive: true })
  return repo
}

test('收录使用真实构建，校验失败恢复原成绩、注册表及站点，新增失败也无残留', async (t) => {
  const repo = sandbox(t)
  const repoRoot = repo + '/'
  const bench = await scaffoldBenchmark({
    id: 'test-bench',
    title: '测试',
    kind: 'metrics',
    repoRoot,
  })
  const base = {
    benchmark: bench.id,
    id: 'entry',
    repoRoot,
    registerModel: true,
    model: 'Original',
    resultsData: { metrics: { score: 95, 'pass-rate': 0.95 } },
  }
  const first = await publishRun(base)
  const catalog = join(repo, 'site/public/data/catalog.json')
  const before = readFileSync(catalog)
  const original = readFileSync(join(first.dir, 'run.yaml'))
  for (const id of ['entry', 'new-entry']) {
    await assert.rejects(
      publishRun({
        ...base,
        id,
        model: 'New Model',
        overwrite: true,
        resultsData: { metrics: { score: 0 } },
      }),
      /缺少指标字段/,
    )
    assert.deepEqual(readFileSync(catalog), before)
    assert.deepEqual(readFileSync(join(first.dir, 'run.yaml')), original)
    assert.deepEqual(readdirSync(join(repo, 'content/models')), ['original.yaml'])
    assert.deepEqual(readdirSync(join(bench.folder, 'runs')), ['entry'])
  }
  await assert.rejects(scaffoldBenchmark({ id: 'invalid', title: ' ', kind: 'html', repoRoot }))
  assert.ok(!existsSync(join(repo, 'content/benchmarks/invalid')))
  assert.deepEqual(readFileSync(catalog), before)
  const [a, b] = await Promise.allSettled([
    publishRun({ ...base, id: 'first' }),
    publishRun({ ...base, id: 'second' }),
  ])
  assert.equal(a.status, 'fulfilled')
  assert.equal(b.status, 'rejected')
  assert.match(String((b as PromiseRejectedResult).reason), /构建或收录/)
})

test('冻结后按同一批提交执行复测、盲评、归档和重建，拒绝过期结论和不一致的证据', async (t) => {
  const repo = sandbox(t)
  for (const folder of ['content/benchmarks/switchrun', 'archive/switchrun/private/v1']) {
    cpSync(join(root, folder), join(repo, folder), {
      recursive: true,
      filter: (src) => !src.endsWith('/runs'),
    })
  }
  const db = new Store(join(repo, 'sessions-root'), [solo, judgeProject], 'local', repo + '/')
  const candidate = db.create('Example Model · CLI', 'switchrun', '', {
    model: 'Example Model',
    tool: 'Example CLI',
    effort: 'high',
  })
  const code = '// example-model-high-example-cli\nexport function solve(){return []}\n'
  const test = db.test(candidate, code, new URLSearchParams())
  await db.queue
  assert.ok(test.eligible, test.error)
  db.submit(candidate, test.testId)
  const opts = { model: 'Judge Test', effort: 'high' }
  assert.throws(() => db.createJudgeSession(candidate, opts), /正式复测/)
  const ev = await db.evaluate(candidate)
  await db.queue
  assert.equal(ev.status, 'completed', ev.error)
  const judge = db.createJudgeSession(candidate, opts)
  const dir = db.context(judge).dir
  const manifest = readManifest(dir)
  assert.ok(!manifest.files.some((f) => f.name === 'report.json'))
  assert.match(readFileSync(join(dir, 'evidence/solver.ts'), 'utf8'), /^\/\/ Candidate\n/)
  const metrics = JSON.parse(readFileSync(join(dir, 'evidence/metrics.json'), 'utf8'))
  assert.deepEqual(metrics.solvers, [{ id: 'Candidate', pool: 'public' }])
  assert.equal(metrics.maps.length, 27)
  assert.equal(metrics.maps.filter((m: { pool: string }) => m.pool === 'private').length, 12)
  for (const file of manifest.files) {
    const text = readFileSync(join(dir, 'evidence', file.name), 'utf8')
    assert.doesNotMatch(text, /example[ -]model|example[ -]cli|referenceFrames|"author":|"rows":/i)
  }
  const verdict = {
    summary: '全部未解',
    review: '公开图和保密图均未解出。求解函数恒返回空数组，缺少实际求解策略。',
    flags: [],
    scores: { 算法设计: 0, 泛化能力: 0, 代码质量: 0 },
  }
  const r = db.test(judge, JSON.stringify(verdict), new URLSearchParams())
  await db.queue
  assert.ok(r.eligible, r.error)
  db.submit(judge, r.testId)
  const input = { id: 'example', judgeSessionId: judge.meta.id }
  const bad = join(repo, 'content/benchmarks/z-broken')
  mkdirSync(bad)
  await assert.rejects(db.publishSession(candidate, input), /benchmark.yaml/)
  assert.ok(!existsSync(join(repo, 'archive/switchrun/example')))
  assert.ok(!existsSync(join(repo, 'content/benchmarks/switchrun/runs/example')))
  assert.ok(!existsSync(join(repo, 'content/models/example-model.yaml')))
  rmSync(bad, { recursive: true })
  const published = await db.publishSession(candidate, input)
  assert.equal(readFileSync(join(published.archived!.dir, 'solver.ts'), 'utf8'), code)
  const before = readFileSync(join(published.dir, 'run.yaml'))
  const catalog = JSON.parse(readFileSync(join(repo, 'site/public/data/catalog.json'), 'utf8'))
  assert.equal(catalog.benchmarks[0].runs[0].judge.rubric, 'switchrun-v1')
  assert.equal(catalog.benchmarks[0].runs[0].judge.effort, 'high')
  await db.publishSession(candidate, { ...input, overwrite: true })
  const archive = join(published.archived!.dir, 'solver.ts')
  writeFileSync(archive, 'changed')
  await assert.rejects(db.publishSession(candidate, { ...input, overwrite: true }), /已归档/)
  assert.deepEqual(readFileSync(join(published.dir, 'run.yaml')), before)
  writeFileSync(archive, code)
  writeFileSync(join(dir, 'evidence/metrics.json'), '{}')
  await assert.rejects(db.publishSession(candidate, input), /证据包已改变/)
  writeFileSync(ev.resultsPath!, '{}')
  await assert.rejects(db.publishSession(candidate, input), /文件摘要不符/)
  const next = await db.evaluate(candidate)
  assert.notEqual(ev.id, next.id)
  assert.equal(db.view(candidate, '').judges[0].stale, true)
  await db.queue
  assert.equal(next.status, 'completed', next.error)
  await assert.rejects(db.publishSession(candidate, input), /过期/)
  writeFileSync(join(db.context(candidate).dir, 'final/solver.ts'), 'changed')
  assert.throws(() => db.createJudgeSession(candidate, opts), /冻结提交摘要/)
})

test(
  'Poker 示例策略完整跑完正式千局，盲评和收录复用该批回放',
  { skip: process.env.LLMBENCH_POKER_FULL !== '1' },
  async (t) => {
    const { poker } = await import('../packages/engine/local/poker.ts')
    const repo = sandbox(t)
    const folder = 'content/benchmarks/poker-rogue'
    cpSync(join(root, folder), join(repo, folder), {
      recursive: true,
      filter: (src) => !src.endsWith('/runs'),
    })
    const db = new Store(join(repo, 'sessions-root'), [poker, judgeProject], 'local', repo)
    const candidate = db.create('Test Model', 'poker-rogue', '', { model: 'Test Model' })
    const packet = await poker.route!(
      db.context(candidate),
      'GET',
      '/example',
      new URLSearchParams(),
      Buffer.alloc(0),
    )
    const r = db.test(
      candidate,
      Buffer.from(packet!.body as Uint8Array),
      new URLSearchParams('games=1'),
    )
    await db.queue
    assert.ok(r.eligible, r.error)
    db.submit(candidate, r.testId)
    const ev = await db.evaluate(candidate)
    await db.queue
    assert.equal(ev.status, 'completed', ev.error)
    assert.ok(ev.seeds?.length)
    const judge = db.createJudgeSession(candidate, { model: 'Example Judge' })
    const read = (name: string) =>
      readFileSync(join(db.context(judge).dir, 'evidence', name), 'utf8')
    const stats = JSON.parse(read('metrics.json'))
    assert.equal(stats.candidate.count, 1000)
    assert.equal(stats.developmentGames, 1)
    assert.match(read('RULES.md'), /一局如何进行/)
    assert.doesNotMatch(read('sources.txt'), /test.model|"demo"/i)
    const first = ev.seeds[0] + '.json'
    const ids = (data: string) =>
      JSON.parse(data).traces.map((t: { strategy: string }) => t.strategy)
    assert.deepEqual(ids(read('replay-' + first)), ['Candidate', 'greedy'])
    const verdict = {
      summary: '示例策略',
      review: '本条为自动测试评语，用于验证千局对照的盲评结果和收录路径。',
      strategy: '本条为自动测试说明，仅用于验证自动玩家策略说明的导出。',
      flags: [],
      scores: { 策略深度: 30, 稳定性: 40, 经济运营: 30 },
    }
    const test = db.test(judge, JSON.stringify(verdict), new URLSearchParams())
    await db.queue
    assert.ok(test.eligible, test.error)
    db.submit(judge, test.testId)
    const published = await db.publishSession(candidate, {
      id: 'example-poker',
      judgeSessionId: judge.meta.id,
    })
    const readResult = (file: string) => readFileSync(join(published.dir, file), 'utf8')
    assert.equal(JSON.parse(readResult('results.json')).strategy, 'example-poker')
    assert.deepEqual(ids(readResult('replays/' + first)), ['example-poker', 'greedy'])
    assert.equal(readResult('strategy.md').trim(), verdict.strategy)
    const catalog = JSON.parse(readFileSync(join(repo, 'site/public/data/catalog.json'), 'utf8'))
    assert.equal(catalog.benchmarks[0].runs[0].poker.count, 1000)
  },
)
