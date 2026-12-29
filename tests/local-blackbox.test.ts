import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { loadBlackbox } from '@llmbench/publishing/blackbox'
import { createBlackboxProject } from '@llmbench/local/blackbox'
import { gradeProgram } from '@llmbench/local/blackbox-judge'
import {
  queryForgePuzzleInSandbox,
  runReimplInSandbox,
  verifyPuzzleInSandbox,
} from '@llmbench/local/blackbox-forge-sandbox'
import { forgeExampleBatch, verifyForgePuzzle } from '@llmbench/blackbox/forge'
import type { Job } from '@llmbench/engine/project'

const catalog = await loadBlackbox()
const blackbox = createBlackboxProject(catalog)
const { puzzles } = catalog
const first = puzzles[0]
const query = new URLSearchParams()
const encode = (data: unknown) => Buffer.from(JSON.stringify(data))
const strategy =
  'function solve(x) {return [...String(x)].reduce((n,c)=>n+(c==="8"?2:Number("069".includes(c))),0)}'

function fixture(t: TestContext, option = first.id) {
  const dir = mkdtempSync(join(tmpdir(), 'blackbox-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const ctx: Job = {
    dir,
    work: dir,
    base: 'http://127.0.0.1/s/private',
    signal: new AbortController().signal,
    option,
    mode: 'local',
    progress: () => {},
  }
  const call = async (path: string, data?: unknown) =>
    (
      await blackbox.route!(
        { ...ctx },
        data === undefined ? 'GET' : 'POST',
        path,
        query,
        encode(data ?? {}),
      )
    )?.body
  return { ctx, call }
}

test('BlackBox 任务只发所选题面，重复查询扣额，自动领卷后拒绝后续查询', async (t) => {
  const { ctx, call } = fixture(t)
  const { id } = first
  const input = first.tests[0].input
  assert.match(blackbox.task(ctx), /blackbox-agent-1/)
  const [visible] = (await call('/questions')) as Record<string, unknown>[]
  assert.deepEqual(await call('/example'), {
    [id]: { answers: [null, null, null, null], rule: '', solution: '' },
  })
  assert.equal(visible.id, id)
  assert.equal(visible.remaining, first.limit)
  assert.equal(visible.tests, undefined)
  assert.doesNotMatch(JSON.stringify(visible), /"hidden"|"reserve"|"rule"/)
  await assert.rejects(call('/query', { id: puzzles[1].id, input }), /不在本会话/)
  await assert.rejects(call('/query', { id, input: false }), /输入无效/)
  await assert.rejects(call('/paper', { id }), /先调用/)
  for (let i = 1; i <= first.limit; ++i) {
    const reply = (await call('/query', { id, input })) as Record<string, unknown>
    assert.equal(reply.remaining, first.limit - i)
    assert.equal(reply.sealed, i === first.limit)
    assert.deepEqual(reply.output, first.tests[0].output)
    if (i < first.limit) assert.equal(reply.tests, undefined)
  }
  const [paper] = (await call('/questions')) as Array<{ tests: unknown[]; log: unknown[] }>
  assert.equal(paper.tests.length, 4)
  assert.equal(paper.log.length, first.limit)
  assert.notDeepEqual(paper.tests[0], input)
  assert.doesNotMatch(JSON.stringify(blackbox.status?.(ctx)), /"hidden"|"reserve"|"rule"/)
  await assert.rejects(call('/query', { id, input }), /已领卷/)
  await assert.rejects(call('/paper', { id }), /已领卷/)
})

test('BlackBox 答案与程序分开评分，已交卷不可更换，公开报告不带复测输入与凭据', async (t) => {
  const { ctx, call } = fixture(t)
  const { id } = first
  const data = encode({
    [id]: { answers: first.tests.map((t) => t.output), rule: '我的规律', solution: strategy },
  })
  const grade = () => blackbox.test({ ...ctx }, data, query)
  await assert.rejects(grade(), /先领取/)
  await call('/query', { id, input: first.initial })
  const paper = (await call('/paper', { id })) as { tests: unknown[] }
  assert.deepEqual(
    paper.tests,
    first.tests.map((t) => t.input),
  )
  await assert.rejects(blackbox.check!(ctx, encode({ [id]: {} }), query), /交卷格式/)
  await assert.rejects(blackbox.test(ctx, encode({}), query), /所有题目/)
  assert.deepEqual(await blackbox.check!(ctx, data, query), {
    ok: true,
    formatOnly: true,
    locked: false,
    unsealed: [],
  })
  const result = await grade()
  assert.equal(result.eligible, true)
  assert.equal(result.rows![0].预测, '4/4')
  assert.equal(result.rows![0].复测, '64/64')
  const report = readFileSync(join(ctx.work, 'record.json'), 'utf8')
  assert.doesNotMatch(report, /"hidden"|"reserve"|"rule"|private/)
  assert.doesNotMatch(JSON.stringify(result), /"hidden"|"reserve"|"rule"|private/)
  await assert.rejects(grade(), /已锁定/)
  await assert.rejects(blackbox.test(ctx, encode({}), query), /已锁定/)
})

test('BlackBox 全部题按题独立领卷，基础设施中断只可重试相同原文', async (t) => {
  const { ctx, call } = fixture(t, 'all')
  const data = encode(
    Object.fromEntries(
      puzzles.map((p) => [
        p.id,
        {
          answers: [null, null, null, null],
          rule: '未解',
          solution: 'function solve(x){return 0}',
        },
      ]),
    ),
  )
  await call('/query', { id: first.id, input: first.initial })
  await call('/paper', { id: first.id })
  await assert.rejects(blackbox.test(ctx, data, query), /先领取/)
  for (const p of puzzles.slice(1)) await call('/paper', { id: p.id })
  await assert.rejects(
    blackbox.test({ ...ctx, signal: AbortSignal.abort() }, data, query),
    /abort/i,
  )
  await assert.rejects(blackbox.test(ctx, encode({}), query), /已锁定/)
  const result = await blackbox.test(ctx, data, query)
  assert.match(result.summary, /工具测试单独计分/)
  assert.equal(result.rows?.length, puzzles.length)
  assert.deepEqual(
    result.rows?.map((row) => row.题号),
    puzzles.map((p) => p.id),
  )
})

test('BlackBox 精选题组单独发卷，允许直接领卷', async (t) => {
  const { call } = fixture(t, 'featured')
  const questions = (await call('/questions')) as Array<{ id: string }>
  assert.deepEqual(
    questions.map((q) => q.id),
    puzzles.filter((p) => p.group === 'featured').map((p) => p.id),
  )
  await call('/paper', { id: questions[0].id })
  await assert.rejects(call('/paper', { id: first.id }), /不在本会话/)
})

test('BlackBox Docker 不可用时明确失败，不切换到本机执行', async (t) => {
  const { ctx } = fixture(t)
  const oldPath = process.env.PATH
  try {
    process.env.PATH = ctx.dir
    await assert.rejects(
      gradeProgram({ ...ctx, mode: 'docker' }, strategy, first.hidden),
      /复测进程不可用/,
    )
  } finally {
    process.env.PATH = oldPath
  }
})

test(
  'Docker 只加载指定游戏模块，独立完成解题复测、工坊验题、查询和复现',
  { skip: process.env.LLMBENCH_DOCKER !== '1' },
  async (t) => {
    const ctx = { ...fixture(t).ctx, mode: 'docker' as const }
    assert.deepEqual(await gradeProgram(ctx, strategy, first.hidden), { passed: 64 })
    const [draft] = forgeExampleBatch()
    const verified = await verifyForgePuzzle(draft, 0, [], (request) =>
      verifyPuzzleInSandbox(ctx, request),
    )
    assert.equal(verified.hidden.length, 64)
    const [{ input, output }] = verified.examples
    const { validate, solve } = draft
    const queried = await queryForgePuzzleInSandbox(ctx, { validate, solve, input })
    assert.ok(queried.ok)
    assert.deepEqual(queried.output, output)
    const result = await runReimplInSandbox(ctx, solve, [input])
    assert.ok(result.ok)
    assert.deepEqual(JSON.parse(result.outputs[0]), output)
  },
)

test('BlackBox 隐藏用例不会从程序异常返回，QuickJS 超时强制中断', async (t) => {
  const { ctx } = fixture(t)
  const hidden = [{ input: 'private-input', output: 0 }]
  const failure = await gradeProgram(ctx, 'function solve(x) {throw Error(x)}', hidden)
  assert.equal(failure.passed, 0)
  assert.doesNotMatch(JSON.stringify(failure), /private-input/)
  assert.equal(
    (await gradeProgram(ctx, 'function solve(x) {while(true){}}', hidden)).error,
    '程序执行超时',
  )
})
