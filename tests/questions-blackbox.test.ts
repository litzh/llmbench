import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { describe, it } from 'node:test'
import { parse } from 'yaml'
import { optionsSchema } from '../packages/engine/types.ts'
import {
  presetForTier,
  runHarnessCase,
  type HarnessRunHost,
} from '../packages/engine/harness/index.ts'
import { createNodeSandbox } from '../packages/engine/harness/node-sandbox.ts'
import {
  createQuestionTask,
  evaluateQuestion,
  materializeQuestion,
  questionConfigErrors,
  questionSourceSchema,
  type BlackboxQuestion,
} from '../packages/engine/questions/index.ts'
import { validateBlackbox } from '../packages/engine/questions/blackbox.ts'

const read = (id: string, name: string) =>
  readFile(new URL('../content/questions/' + id + '/' + name, import.meta.url), 'utf8')
async function load(id: string, policy?: 'closed' | 'assisted') {
  const spec = questionSourceSchema.parse(parse(await read(id, 'question.yaml')))
  assert.equal(spec.type, 'blackbox')
  if (policy) spec.paper.policy = policy
  const q = await materializeQuestion(spec, await read(id, spec.prompt), undefined, async () =>
    assert.fail(),
  )
  assert.equal(q.type, 'blackbox')
  return q
}
const sandbox = createNodeSandbox()
const demo: HarnessRunHost = {
  mode: 'demo',
  signal: new AbortController().signal,
  options: optionsSchema.parse({ model: 'offline' }),
  sandbox,
}
const holes = await load('Q0005')
const histogram = await load('Q0006')
const call = (input: number) => ({ name: 'query', arguments: { input } })
const exam = { name: 'get_exam', arguments: {} }
const numberSolution =
  'function solve(input) {return [...String(input)].reduce((s,c)=>s+("069".includes(c)?1:c==="8"?2:0),0)}'
const listSolution =
  'function solve(xs) {return Array.from({length:Math.max(...xs)}, (_,i)=>xs.filter(x=>x>i).length)}'

async function runDemo(q: BlackboxQuestion) {
  const result = await runHarnessCase(createQuestionTask(q), presetForTier('L0'), demo)
  assert.equal(result.grade?.score, 4)
  assert.equal(result.selfTest?.passed, true)
  return JSON.parse(JSON.stringify({ answer: result.submission, evidence: result.evidence }))
}

describe('通用题库黑盒模板', () => {
  for (const [q, program] of [
    [holes, numberSolution],
    [histogram, listSolution],
  ] as const) {
    it(q.id + ' 独立验证用例、离线交卷、JSON 冻结与可选程序复测', async () => {
      const fixtures = parse(await read(q.id, 'fixtures.yaml'))
      await validateBlackbox(q, fixtures)
      fixtures.cases[0].score = 0
      await assert.rejects(validateBlackbox(q, fixtures), /得分不符/)
      const frozen = await runDemo(q)
      const grade = await evaluateQuestion(q, frozen, async () =>
        assert.fail('缺少程序时不调用沙箱'),
      )
      assert.equal(grade.score, 4)
      assert.equal(grade.metrics?.programAccuracy, undefined)
      frozen.answer.program = program
      const checked = await evaluateQuestion(q, frozen, async (req, signal) => {
        assert.equal(req.allowMemory, false)
        assert.equal(req.allowFacts, false)
        assert.equal(req.files, undefined)
        assert.equal(req.assets, undefined)
        return sandbox(req, signal)
      })
      assert.equal(checked.metrics?.programPassed, 64)
      assert.equal(checked.metrics?.programAccuracy, 1)
      const skipped = await evaluateQuestion(
        q,
        frozen,
        async () => assert.fail('外部程序禁止自动运行'),
        { verifyProgram: false },
      )
      assert.equal(skipped.score, 4)
      assert.equal(skipped.metrics?.programAccuracy, undefined)
    })
  }

  it('验证查询条件，按实际查询替换冲突试题，领卷后当批新查询也会被拒绝', async () => {
    const result = await runHarnessCase(createQuestionTask(holes), presetForTier('L3'), {
      ...demo,
      mode: 'manual',
      async manual(view) {
        if (view.turn === 1) return { calls: [exam, call(10086), exam, call(100)] }
        assert.equal(view.phase, 'exam')
        const names = view.context.tools.map((t) => t.name)
        assert.ok(names.includes('run_js'))
        assert.ok(!names.includes('query'))
        assert.ok(!names.includes('get_exam'))
        assert.ok(!JSON.stringify(view.context).includes('"hidden"'))
        return { text: JSON.stringify({ answers: [0, 4, 0, 2] }) }
      },
    })
    assert.deepEqual(
      result.turns[0].toolCalls.map((c) => c.ok),
      [false, true, true, false],
    )
    const { log, paper } = JSON.parse(JSON.stringify(result.evidence))
    assert.deepEqual(log, [{ input: 10086, output: 5 }])
    assert.equal(paper.tests.length, 4)
    assert.equal(paper.hidden.length, 64)
    assert.ok(!paper.tests.includes(10086))
    assert.ok(!paper.hidden.includes(10086))
    assert.equal(new Set([...paper.tests, ...paper.hidden]).size, 68)
    assert.equal(result.grade?.maxScore, 4)
    assert.ok(result.grade!.score >= 2 && result.grade!.score <= 3)
  })

  it('重复查询累计扣费，达到题目上限自动发卷并排除已查询的程序复测输入', async () => {
    const q = structuredClone(holes)
    q.exploration.maxQueries = 2
    const result = await runHarnessCase(createQuestionTask(q), presetForTier('L0'), {
      ...demo,
      mode: 'manual',
      async manual(view) {
        if (view.turn === 1) return { calls: [call(1), call(1), call(2)] }
        assert.equal(view.phase, 'exam')
        return { text: '{"answers":[5,4,6,2]}' }
      },
    })
    assert.deepEqual(
      result.turns[0].toolCalls.map((c) => c.ok),
      [true, true, false],
    )
    const { log, issuedBy, paper } = JSON.parse(JSON.stringify(result.evidence))
    assert.equal(log.length, 2)
    assert.equal(issuedBy, 'auto')
    assert.ok(!paper.hidden.includes(1))
    assert.equal(result.grade?.score, 4)
  })

  it('耗尽查询配额或只剩最后一轮时自动发卷，关闭辅助工具后仅允许文本交卷', async () => {
    const closed = await load('Q0005', 'closed')
    assert.notEqual(closed.contentHash, holes.contentHash)
    const config = presetForTier('L4')
    config.submission.mode = 'tool'
    assert.ok(questionConfigErrors(closed, config).length)
    config.submission.mode = 'auto'
    for (const limits of [{ toolLimits: { query: 1 } }, { maxTurns: 2 }]) {
      const result = await runHarnessCase(
        createQuestionTask(closed),
        { ...config, limits: { ...config.limits, ...limits } },
        {
          ...demo,
          mode: 'manual',
          async manual(view) {
            if (view.turn === 1) return { calls: [call(1986)] }
            assert.equal(view.phase, 'exam')
            assert.deepEqual(view.context.tools, [])
            return { text: '{"answers":[5,4,6,2]}' }
          },
        },
      )
      assert.equal(result.grade?.score, 4)
      assert.equal(result.answerSource, 'text')
      assert.equal(JSON.parse(JSON.stringify(result.evidence)).issuedBy, 'auto')
    }
  })

  it('无法满足最低查询时在启动前报告，不要求查询的题目可在零工具预算下直接答题', async () => {
    const config = presetForTier('L0')
    for (const limits of [{ maxToolCalls: 0 }, { maxTurns: 1 }]) {
      const single = { ...config, limits: { ...config.limits, ...limits } }
      assert.ok(questionConfigErrors(holes, single).length)
      assert.deepEqual(questionConfigErrors(histogram, single), [])
      const result = await runHarnessCase(createQuestionTask(histogram), single, demo)
      assert.equal(result.turns.length, 1)
      assert.equal(result.grade?.passed, true)
    }
  })

  it('独立复判检查查询输出、最低查询次数、试卷顺序和复测输入', async () => {
    const frozen = await runDemo(holes)
    const badOutput = structuredClone(frozen)
    badOutput.evidence.log[0].output++
    await assert.rejects(evaluateQuestion(holes, badOutput, sandbox), /查询结果/)
    const noQueries = structuredClone(frozen)
    noQueries.evidence.log = []
    await assert.rejects(evaluateQuestion(holes, noQueries, sandbox), /最低查询/)
    for (const key of ['tests', 'hidden']) {
      const mutated = structuredClone(frozen)
      mutated.evidence.paper[key].reverse()
      await assert.rejects(evaluateQuestion(holes, mutated, sandbox), /试卷/)
    }
    await assert.rejects(
      evaluateQuestion(holes, { ...frozen, evidence: { log: [] } }, sandbox),
      /正式试卷/,
    )
    const noAnswer = await evaluateQuestion(holes, { evidence: { log: [] } }, sandbox)
    assert.equal(noAnswer.score, 0)
    assert.equal(noAnswer.maxScore, 4)
  })

  it('程序失败与预测主成绩隔离，直接运行任务时复测也不消耗考生脚本次数', async () => {
    const result = await runHarnessCase(createQuestionTask(holes), presetForTier('L0'), {
      ...demo,
      mode: 'manual',
      async manual(view) {
        if (view.turn === 1) return { calls: [call(1986), exam] }
        return {
          text: JSON.stringify({
            answers: [5, 4, 6, 2],
            program: 'function solve(input){ throw Error("oops") }',
          }),
        }
      },
    })
    assert.equal(result.grade?.passed, true)
    assert.equal(result.usage.jsCalls, 0)
    const grade = await evaluateQuestion(
      holes,
      { answer: result.submission, evidence: result.evidence },
      sandbox,
    )
    assert.equal(grade.metrics?.programPassed, 0)
    assert.equal(grade.score, 4)
    const syntax = await evaluateQuestion(
      holes,
      { answer: { answers: [5, 4, 6, 2], program: 'function solve(' }, evidence: result.evidence },
      sandbox,
    )
    assert.equal(syntax.passed, true)
    assert.equal(syntax.metrics?.programAccuracy, 0)
  })
})
