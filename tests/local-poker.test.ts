import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { pokerKit } from '../packages/cli/poker.ts'
import { poker } from '../packages/engine/local/poker.ts'
import { Store } from '../packages/engine/local/store.ts'
import type { Job } from '../packages/engine/local/types.ts'
import { pokerSeeds } from '../packages/engine/poker.ts'

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'local-poker-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const control = new AbortController()
  const progress: number[] = []
  const ctx: Job = {
    mode: 'local',
    dir,
    work: dir,
    base: 'http://127.0.0.1/s/SECRET',
    signal: control.signal,
    option: '',
    progress: (n) => progress.push(n),
  }
  const get = async (path: string, query = '') =>
    (await poker.route!(ctx, 'GET', path, new URLSearchParams(query), Buffer.alloc(0)))?.body
  const example = async () => Buffer.from((await get('/example')) as Uint8Array)
  const check = (input: Buffer) => poker.check!(ctx, input, new URLSearchParams())
  const run = (input: Buffer, query = 'games=1') =>
    poker.test(ctx, input, new URLSearchParams(query))
  const expectQuota = (used: number) =>
    assert.deepEqual(poker.status!(ctx), { quota: { limit: 1000, used, remaining: 1000 - used } })
  return { ctx, get, example, run, check, expectQuota, progress, control }
}

test('Poker 独立任务包、会话任务和下载包共用评分目标及开发额度说明', async (t) => {
  const { ctx, get, expectQuota } = fixture(t)
  const standalone = strFromU8(unzipSync(pokerKit())['prompt.md'])
  const session = poker.task(ctx)
  const download = strFromU8(unzipSync((await get('/kit')) as Uint8Array)['prompt.md'])
  const intro = standalone.split('### 开始前')[0].trim()
  assert.match(intro, /Poker Rogue · 自动玩家挑战/)
  assert.match(intro, /正式评测成绩.*通关率.*平均最高底注/)
  assert.match(intro, /用完全部 1,000 局不会扣分，剩余额度也不加分/)
  assert.match(intro, /自主安排试跑批次.*继续迭代.*无需为凑满局数重复试跑/)
  assert.ok(download.startsWith(intro))
  assert.ok(session.startsWith(download))
  assert.match(standalone, /node test\.mjs/)
  assert.match(download, /\$BASE\/test\?games=3/)
  expectQuota(0)
})

test('Poker HTTP 只发放玩家材料、335 条图鉴和可检查的策略 ZIP', async (t) => {
  const { ctx, get, example, expectQuota } = fixture(t)
  const zip = unzipSync((await get('/kit')) as Uint8Array)
  const text = Object.values(zip)
    .map((bytes) => strFromU8(bytes))
    .join('\n')
  assert.match(text, /\$BASE\/check/)
  assert.doesNotMatch(
    text,
    /test\.mjs|\.poker-dev|SECRET|engineRoot|"(seed|fullDeck|drawPile|debug)"\s*:/,
  )
  assert.deepEqual(Object.keys(unzipSync(await example())).sort(), ['agent.json', 'main.mjs'])
  assert.equal(((await get('/catalog')) as unknown[]).length, 335)
  assert.equal(((await get('/catalog', 'id=c_sun')) as { id: string }).id, 'c_sun')
  await assert.rejects(get('/catalog', 'id=not-a-card'), /未知图鉴/)
  assert.equal(await get('/engine'), undefined)
  assert.equal(
    await poker.route!(ctx, 'POST', '/example', new URLSearchParams(), Buffer.alloc(0)),
    undefined,
  )
  expectQuota(0)
})

test('Poker HTTP 拒绝越界 ZIP、非法局数、本机非示例代码，校验不扣额度', async (t) => {
  const { check, run, example, expectQuota } = fixture(t)
  const demo = await example()
  const files = unzipSync(demo)
  const archive = (extra: Record<string, Uint8Array>) =>
    Buffer.from(zipSync({ ...files, ...extra }))
  for (const name of ['../outside', '/root', 'a\\b', 'a/./b', 'a//b', 'AGENT.json', '.env']) {
    await assert.rejects(check(archive({ [name]: strToU8('x') })), /ZIP/)
  }
  await assert.rejects(check(archive({ 'agent.json': strToU8('{}') })), /agent.json/)
  await assert.rejects(
    check(archive({ 'main.mjs': strToU8('console.log("untrusted")') })),
    /Docker/,
  )
  await assert.rejects(run(Buffer.from('invalid zip')), /ZIP/)
  for (const query of [
    'games=-2',
    'games=0',
    'games=1001',
    'games=1&games=1',
    'games=2&seed=x',
    'games=1.5',
  ])
    await assert.rejects(run(demo, query), /games/)
  const status = await check(demo)
  assert.match(JSON.stringify(status), /9 次决策/)
  assert.match(JSON.stringify(status), /2 次决策/)
  expectQuota(0)
})

test('Poker HTTP 逐局统计与玩家轨迹不包含种子，额度持久化并按会话隔离', async (t) => {
  const { ctx, run, example, progress, expectQuota } = fixture(t)
  const second = fixture(t)
  const demo = await example()
  const outcome = await run(demo)
  assert.ok(outcome.eligible)
  assert.deepEqual(progress, [0, 1])
  assert.deepEqual(outcome.artifacts, ['report.json', 'trace.jsonl'])
  const report = readFileSync(join(ctx.work, 'report.json'), 'utf8')
  const trace = readFileSync(join(ctx.work, 'trace.jsonl'), 'utf8')
  assert.equal(JSON.parse(report).summary.completed, 1)
  assert.equal(JSON.parse(report).games[0].steps, trace.trim().split('\n').length)
  const data = report + trace + JSON.stringify(outcome)
  assert.doesNotMatch(data, /"(seed|debug|drawPile|fullDeck|token|stderr)"\s*:|SECRET/)
  assert.ok(!data.includes(pokerSeeds(true)[0]))
  assert.ok(!data.includes(ctx.dir))
  assert.ok(!readdirSync(ctx.dir).some((n) => n.startsWith('poker-')))
  expectQuota(1)
  second.expectQuota(0)
  await assert.rejects(run(demo, 'games=1000'), /额度不足/)
  expectQuota(1)
})

test('Poker HTTP 批次获准后中断仍扣除整批额度', async (t) => {
  const { ctx, run, example, control, expectQuota } = fixture(t)
  ctx.progress = () => control.abort()
  await assert.rejects(run(await example(), 'games=998'), { name: 'AbortError' })
  expectQuota(998)
})

test('Poker HTTP 冻结原始策略 ZIP，重启后可导出脱敏结果和完整二进制提交', async (t) => {
  const { ctx, example } = fixture(t)
  const db = new Store(ctx.dir, [poker], 'local')
  const session = db.create('Poker demo', poker.id)
  const zip = await example()
  const report = db.test(session, zip, new URLSearchParams('games=1'))
  await db.queue
  assert.equal(report.status, 'completed', report.error)
  db.submit(session, report.testId)
  const reopened = new Store(ctx.dir, [poker], 'local')
  const saved = reopened.sessions[0]
  assert.equal(saved.final?.testId, report.testId)
  assert.deepEqual(poker.status!(reopened.context(saved)), {
    quota: { limit: 1000, used: 1, remaining: 999 },
  })
  const files = unzipSync(reopened.archive(saved))
  assert.deepEqual(Buffer.from(files['submission.zip']), zip)
  assert.equal(JSON.parse(strFromU8(files['files/report.json'])).games.length, 1)
  assert.ok(files['files/trace.jsonl'].length)
  for (const data of Object.values(files))
    assert.ok(!Buffer.from(data).includes(session.meta.token))
})
