import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it, type TestContext } from 'node:test'
import { parse, stringify } from 'yaml'
import {
  lockQuestionVersions,
  newQuestion,
  nextQuestionId,
  readQuestions,
  testQuestion,
} from '@llmbench/publishing/questions'
import { optionsSchema } from '@llmbench/model'
import { presetForTier, runHarnessCase, type HarnessRunHost } from 'web-harness'
import {
  createQuestionTask,
  evaluateQuestion,
  graderVersion,
  loadQuestion,
  materializeQuestion,
  questionSourceSchema,
} from '@llmbench/catalog'
import {
  questionConfigErrors,
  questionSummarySchema,
  type StaticQuestion,
  type AnswerSpec,
  validateStaticFixtures,
} from '@llmbench/questions'

const source = join(import.meta.dirname, '../content')
const sandbox: HarnessRunHost['sandbox'] = async () => assert.fail('静态题评分不能启动沙箱')
const demo: HarnessRunHost = {
  mode: 'demo',
  options: optionsSchema.parse({ model: 'demo' }),
  signal: new AbortController().signal,
  sandbox,
}

function temp(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'questions-'))
  t.after(() => rmSync(dir, { force: true, recursive: true }))
  return dir
}
function update(path: string, patch: Record<string, unknown>) {
  const raw = parse(readFileSync(path, 'utf8'))
  writeFileSync(path, stringify({ ...raw, ...patch }))
}
async function make(
  answer: AnswerSpec,
  grading: StaticQuestion['grading'],
  options: Record<string, unknown> = {},
) {
  const { type, ...config } = grading
  const spec = questionSourceSchema.parse({
    type: 'static',
    id: 'Q0011',
    version: 1,
    title: '测试',
    prompt: 'prompt.md',
    answer,
    grading: { type },
    ...options,
  })
  const q = await materializeQuestion(spec, '请作答', config, async (path) =>
    new TextEncoder().encode('内容 ' + path),
  )
  assert.equal(q.type, 'static')
  return q
}

describe('通用题库构建', () => {
  it('跳过 Switch Maze 保留的 Q0118–Q0157，拒绝手动占用', async (t) => {
    const dir = temp(t)
    assert.equal(nextQuestionId(dir, ['Q0116']), 'Q0117')
    assert.equal(nextQuestionId(dir, ['Q0117']), 'Q0158')
    assert.equal(nextQuestionId(dir, ['Q0139']), 'Q0158')
    assert.equal(nextQuestionId(dir, ['Q0157']), 'Q0158')
    assert.equal(nextQuestionId(dir, ['Q0158']), 'Q0159')
    mkdirSync(join(dir, 'questions/Q0118'), { recursive: true })
    await assert.rejects(readQuestions(dir), /Q0118 为 Switch Maze 保留题号/)
  })
  it('按目录发现题目和题组，目录不带答案，按需加载验证图像和判分配置', async (t) => {
    const out = temp(t)
    const { catalog, questions } = await readQuestions(source, out)
    for (const id of ['Q0001', 'Q0002', 'Q0109', 'Q0113', 'Q0005', 'Q0006']) {
      const summary = catalog.questions.find((q) => q.id === id)!
      assert.ok(summary)
      questionSummarySchema.parse(summary)
      assert.ok(!('grading' in summary))
      const q = await loadQuestion(summary, (path) => readFile(join(out, path)))
      const compiled = questions.find((item) => item.id === id)!
      assert.deepEqual(q, compiled)
      const task = createQuestionTask(q)
      const config = presetForTier(q.recommended)
      assert.deepEqual(questionConfigErrors(q, config), [])
      const result = await runHarnessCase(task, config, demo)
      assert.equal(result.grade?.passed, true)
      const frozen = JSON.parse(
        JSON.stringify({ answer: result.submission, evidence: result.evidence }),
      )
      assert.deepEqual(await evaluateQuestion(q, frozen, sandbox), result.grade)
      if (q.hasImages) {
        const input = task.createSession(config.capabilities).input
        assert.equal(input.content[1].type, 'image')
        assert.ok(!input.assets?.length)
        await assert.rejects(
          loadQuestion(summary, async (path) => {
            const data = await readFile(join(out, path))
            if (path.endsWith('.png')) data[data.length - 1] ^= 1
            return data
          }),
          /摘要/,
        )
      }
    }
    assert.ok(catalog.sets.some((s) => s.id === 'starter' && s.questions.includes('Q0005')))
    const q = catalog.questions.find((q) => q.id === 'Q0001')!
    writeFileSync(join(out, 'Q0001/grading.json'), '{"expected":1}')
    await assert.rejects(
      loadQuestion(q, (path) => readFile(join(out, path))),
      /摘要/,
    )
  })
  it('CLI 模板不覆盖已有目录，草稿不发布，发布后无需手动注册', async (t) => {
    const dir = temp(t)
    const { id, folder } = newQuestion(dir)
    const second = newQuestion(dir, 'blackbox', '未知函数')
    assert.equal(id, 'Q0001')
    assert.equal(second.id, 'Q0002')
    const file = join(folder, 'question.yaml')
    assert.equal((await readQuestions(dir)).catalog.questions.length, 0)
    update(file, { status: 'active' })
    update(join(second.folder, 'question.yaml'), { status: 'active' })
    const { catalog, questions } = await readQuestions(dir)
    assert.equal(catalog.questions.length, 2)
    await testQuestion(questions.find((q) => q.id === id)!)
    assert.equal(await lockQuestionVersions(dir), 2)
    writeFileSync(join(folder, 'prompt.md'), '新的题面')
    await assert.rejects(readQuestions(dir), /递增 version/)
    update(file, { version: 2 })
    const q = (await readQuestions(dir)).questions[0]
    assert.equal(q.version, 2)
    assert.equal(await lockQuestionVersions(dir), 2)
    update(file, { title: '改名', difficulty: 3, tags: ['new'] })
    assert.equal((await readQuestions(dir)).questions[0].contentHash, q.contentHash)
    update(file, { id: 'Q0009' })
    await assert.rejects(readQuestions(dir), /题号/)
    update(file, { id, prompt: '../prompt.md' })
    await assert.rejects(readQuestions(dir), /相对文件路径/)
  })
  it('已有版本内容被编辑但未更新版本时检查失败，纯评分口径变化允许独立复判', async (t) => {
    const dir = temp(t)
    cpSync(join(source, 'questions/Q0002'), join(dir, 'questions/Q0002'), { recursive: true })
    cpSync(join(source, 'question-versions.json'), join(dir, 'question-versions.json'))
    const original = (await readQuestions(dir)).questions[0]
    update(join(dir, 'questions/Q0002/grading.yaml'), { absolute: 0.0000009 })
    const revised = (await readQuestions(dir)).questions[0]
    assert.equal(original.contentHash, revised.contentHash)
    assert.notEqual(graderVersion(original), graderVersion(revised))
    update(join(dir, 'questions/Q0002/question.yaml'), { restrictions: { maxSeconds: 120 } })
    await assert.rejects(readQuestions(dir), /递增 version/)
    assert.ok(Number(newQuestion(dir).id.slice(1)) > 6)
  })
})

describe('静态模板与评分器', () => {
  it('手动文本和工具交卷保留十进制大整数，拒绝解析说明文字及不精确整数', async () => {
    const value = '123456789012345678901234567890'
    const q = await make({ type: 'bigint' }, { type: 'exact', expected: value })
    for (const input of [
      { text: value },
      { calls: [{ name: 'submit', arguments: { answer: value } }] },
    ]) {
      const record = await runHarnessCase(createQuestionTask(q), presetForTier('L1'), {
        ...demo,
        mode: 'manual',
        manual: async () => input,
      })
      assert.equal(record.submission, value)
      assert.ok(record.grade?.passed)
    }
    await assert.rejects(evaluateQuestion(q, { answer: '答案 ' + value }, sandbox))
    await assert.rejects(evaluateQuestion(q, { answer: Number(value) }, sandbox))
    await assert.rejects(
      make({ type: 'integer' }, { type: 'exact', expected: Number(value) }),
      /标准答案/,
    )
  })
  it('数值、选择、序列和集合均使用确定性规则，集合不接受重复值', async () => {
    const numeric = await make(
      { type: 'number' },
      { type: 'numeric', relative: 0.01, absolute: 0.25, expected: 100 },
    )
    assert.equal((await evaluateQuestion(numeric, { answer: 99 }, sandbox)).score, 1)
    assert.equal((await evaluateQuestion(numeric, { answer: 98 }, sandbox)).score, 0)
    const choice = await make(
      { type: 'choice', options: ['A', 'B'] },
      { type: 'exact', expected: 'B' },
    )
    await assert.rejects(evaluateQuestion(choice, { answer: 'C' }, sandbox))
    const array = { type: 'array', items: { type: 'integer' } } as const
    const set = await make(array, { type: 'set', expected: [1, 2] })
    const sequence = await make(array, { type: 'sequence', expected: [1, 2] })
    assert.equal((await evaluateQuestion(sequence, { answer: [2, 1] }, sandbox)).score, 0)
    assert.equal((await evaluateQuestion(set, { answer: [2, 1] }, sandbox)).score, 1)
    assert.equal((await evaluateQuestion(set, { answer: [1, 2, 2] }, sandbox)).score, 0)
    await assert.rejects(make(array, { type: 'set', expected: [1, 1] }), /重复/)
    await assert.rejects(make(array, { type: 'structured', expected: [1] }), /object/)
  })
  it('嵌套对象严格校验，分项评分、空提交及反例检查均可脱离 Harness', async () => {
    const spec = {
      type: 'object',
      properties: {
        flag: { type: 'boolean' },
        items: { type: 'array', items: { type: 'string' } },
      },
    } as const
    const expected = { items: ['abc'], flag: false }
    const q = await make(spec, { type: 'composite', expected, weights: { items: 2, flag: 1 } })
    const partial = { ...expected, flag: true }
    const grade = await evaluateQuestion(q, { answer: partial }, sandbox)
    assert.equal(grade.score, 2)
    assert.equal(grade.maxScore, 3)
    assert.equal(grade.passed, false)
    assert.equal((await evaluateQuestion(q, {}, sandbox)).maxScore, 3)
    await assert.rejects(evaluateQuestion(q, { answer: { ...expected, other: 3 } }, sandbox))
    const structured = await make(spec, { type: 'structured', expected })
    assert.equal((await evaluateQuestion(structured, { answer: partial }, sandbox)).score, 0)
    assert.equal(
      (await evaluateQuestion(structured, { answer: { flag: false, items: ['abc'] } }, sandbox))
        .score,
      1,
    )
    assert.throws(
      () =>
        validateStaticFixtures(q, {
          cases: [
            { answer: expected, score: 3 },
            { answer: partial, score: 1 },
          ],
        }),
      /预期得分/,
    )
  })
  it('按投递范围隔离模型、JS 和工作区材料，预检强制限制', async () => {
    const q = await make(
      { type: 'string' },
      { type: 'exact', expected: 'OK' },
      {
        restrictions: { maxSeconds: 60, capabilities: ['memory'] },
        assets: ['model', 'javascript', 'both', 'workspace'].map((delivery) => ({
          path: 'assets/' + delivery + '.txt',
          type: 'text',
          delivery,
        })),
      },
    )
    assert.ok(questionConfigErrors(q, presetForTier('L0')).length)
    const config = presetForTier('L4')
    assert.equal(questionConfigErrors(q, config).length, 2)
    const { input, initialFiles } = createQuestionTask(q).createSession(config.capabilities)
    assert.deepEqual(
      input.assets?.filter((a) => a.model).map((a) => a.name),
      ['assets/model.txt', 'assets/both.txt'],
    )
    assert.deepEqual(
      input.assets?.filter((a) => a.javascript).map((a) => a.name),
      ['assets/javascript.txt', 'assets/both.txt'],
    )
    assert.equal(initialFiles?.['assets/workspace.txt'].readonly, true)
  })
})
