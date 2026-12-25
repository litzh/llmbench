import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import {
  createQuestionRegistry,
  questionSummary,
  sourceSchema,
  staticQuestionType,
  type Question,
  type QuestionType,
} from '@llmbench/questions'
import { blackboxExample, createBlackboxQuestionType } from '@llmbench/blackbox'
import { definePuzzle } from '@llmbench/blackbox/puzzles'

const metadata = { id: 'Q9999', version: 1, title: '注册测试', prompt: 'prompt.md' }
const noRead = async () => assert.fail('此题不读取附件或运行沙箱')

test('题型注册表拒绝重复或不匹配的声明，未注册的题型不能创建或复判', async () => {
  assert.throws(() => createQuestionRegistry([]), /至少注册/)
  assert.throws(() => createQuestionRegistry([staticQuestionType, staticQuestionType]), /重复/)
  assert.throws(() => createQuestionRegistry([{ ...staticQuestionType, id: 'other' }]), /不匹配/)
  const registry = createQuestionRegistry([staticQuestionType])
  const unknown = { ...metadata, type: 'unknown' }
  assert.equal(registry.questionSourceSchema.safeParse(unknown).success, false)
  const q = await registry.materializeQuestion(
    registry.questionSourceSchema.parse({
      ...metadata,
      type: 'static',
      answer: { type: 'integer' },
      grading: { type: 'exact' },
    }),
    '1 + 1',
    { expected: 2 },
    noRead,
  )
  assert.equal(registry.supportsProgram(q), false)
  assert.throws(() => registry.createQuestionTask({ ...q, type: 'unknown' }), /未注册/)
  await assert.rejects(registry.evaluateQuestion({ ...q, type: 'unknown' }, {}, noRead), /未注册/)
})

test('宿主提供独立题型，评分器升级只改变评分摘要', async () => {
  const schema = sourceSchema.extend({ type: z.literal('echo'), word: z.string().min(1) })
  type Echo = Question & z.infer<typeof schema>
  function grade(q: Echo, answer: unknown) {
    const passed = answer === q.word
    return { passed, score: Number(passed), maxScore: 1, summary: 'echo', checks: [] }
  }
  const type: QuestionType<z.infer<typeof schema>, Echo> = {
    id: 'echo',
    version: 1,
    source: schema,
    async materialize(spec, { base }) {
      return {
        question: { ...spec, ...base, recommended: 'L0' },
        content: { word: spec.word },
        grading: {},
      }
    },
    createTask(q) {
      return {
        id: q.id,
        title: q.title,
        version: String(q.version),
        createSession: () => ({
          input: { content: [{ type: 'text', text: q.prompt }] },
          phase: { id: 'answer' },
          answerSchema: z.string(),
          grade: ({ submission }) => grade(q, submission),
        }),
      }
    },
    grade: (q, frozen) => grade(q, frozen.answer),
  }
  const registry = createQuestionRegistry([type])
  const revised = createQuestionRegistry([{ ...type, version: 2 }])
  const spec = registry.questionSourceSchema.parse({ ...metadata, type: 'echo', word: 'hello' })
  const q = await registry.materializeQuestion(spec, '请重复', undefined, noRead)
  const updated = await revised.materializeQuestion(spec, '请重复', undefined, noRead)
  assert.equal(q.contentHash, updated.contentHash)
  assert.notEqual(q.gradingHash, updated.gradingHash)
  assert.equal(registry.graderVersion(q), 'echo-' + q.gradingHash)
  assert.equal(registry.createQuestionTask(q).id, q.id)
  assert.equal((await registry.evaluateQuestion(q, { answer: 'hello' }, noRead)).passed, true)
})

function localRule(offset: number) {
  return definePuzzle<number>({
    title: '本地测试规则',
    kind: 'number',
    level: 1,
    limit: 15,
    description: '正整数',
    schema: z.int().positive(),
    initial: 1,
    samples: [1],
    tests: [2, 3, 4, 5],
    solve: (x) => x + offset,
    rule: '加常数',
    features: (x) => [x],
    generate: (rand) => rand(10000) + 1,
  })('01')
}

test('黑盒规则由各宿主独立提供，不能从题目文件加载另一规则或伪造的编译表', async () => {
  const host = createBlackboxQuestionType({ local: localRule(1) })
  const registry = createQuestionRegistry([host])
  const other = createQuestionRegistry([createBlackboxQuestionType({ local: localRule(2) })])
  const source = {
    ...metadata,
    ...blackboxExample.fields,
    type: 'blackbox',
    implementation: 'local',
  }
  for (const implementation of ['holes', 'constructor', 'toString'])
    assert.equal(
      registry.questionSourceSchema.safeParse({ ...source, implementation }).success,
      false,
    )

  const definition = registry.questionSourceSchema.parse(source)
  const prompt = '探索规则'
  const q = await registry.materializeQuestion(definition, prompt, undefined, noRead)
  const read = async () => new TextEncoder().encode(JSON.stringify({ definition, prompt }))
  const summary = questionSummary(q)
  assert.deepEqual(await registry.loadQuestion(summary, read), q)
  await assert.rejects(other.loadQuestion(summary, read), /摘要/)
  assert.equal(registry.supportsProgram(q), true)
  assert.deepEqual(host.previewPaper(q, [1]).expected.answers, [3, 4, 5, 6])

  const compiled = registry.questionSourceSchema.parse({
    ...source,
    implementation: {
      type: 'compiled',
      description: '正整数',
      input: { type: 'integer', min: 1, max: 100 },
      output: 'integer',
      examples: [{ input: 1, output: 0 }],
      seed: 1,
      table: Array(100).fill(0),
    },
  })
  await assert.rejects(
    registry.materializeQuestion(compiled, prompt, undefined, noRead),
    /编译结果/,
  )
  await assert.rejects(
    registry.loadQuestion(summary, async () =>
      new TextEncoder().encode(JSON.stringify({ definition: compiled, prompt })),
    ),
    /摘要/,
  )
})
