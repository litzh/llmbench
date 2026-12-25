import { z } from 'zod'
import { issueExamples } from './protocol.ts'
import { editors, type Example, type Puzzle } from './puzzles.ts'
import { compileRule, customPuzzle, customRuleSchema } from './custom-rule.ts'
import {
  sourceSchema,
  type QuestionSummary,
  type FrozenSubmission,
  type QuestionGrade,
  type QuestionType,
} from '@llmbench/questions'
import type {
  DemoScriptStep,
  HarnessTask,
  JsSandboxExecutor,
  TaskRequirements,
  TaskSession,
} from '@llmbench/harness'
import { canonical, ensure } from '@llmbench/common'
import { verifyProgram } from './blackbox-program.ts'

function blackboxSource(rules: ReadonlyMap<string, Puzzle>) {
  return sourceSchema.extend({
    type: z.literal('blackbox'),
    implementation: z.union([
      z.string().refine((name) => rules.has(name), '未注册黑盒规则'),
      customRuleSchema,
    ]),
    exploration: z
      .strictObject({
        minQueries: z.int().min(0).max(60).default(0),
        maxQueries: z.int().min(1).max(60),
      })
      .refine((x) => x.minQueries <= x.maxQueries, '最少查询次数不能超过查询上限'),
    paper: z.strictObject({
      predictions: z.int().min(1).max(4).default(4),
      verification: z.int().min(1).max(64).default(64),
      policy: z.enum(['assisted', 'closed']).default('assisted'),
    }),
    program: z.strictObject({
      language: z.literal('javascript'),
      optional: z.literal(true),
    }),
  })
}

type BlackboxSource = z.infer<ReturnType<typeof blackboxSource>>
export type BlackboxQuestion = QuestionSummary & BlackboxSource

function puzzle(rules: ReadonlyMap<string, Puzzle>, q: BlackboxQuestion) {
  if (typeof q.implementation !== 'string')
    return customPuzzle(
      q.implementation,
      q.paper.predictions,
      q.paper.verification,
      q.exploration.maxQueries,
    )
  const p = rules.get(q.implementation)
  ensure(p, '未注册黑盒规则 ' + q.implementation)
  return {
    ...p,
    outputSchema: editors[p.kind][1],
    outputLabel: p.kind === 'number' ? '非负整数' : '非负整数数组',
  }
}

type Rule = ReturnType<typeof puzzle>

export const blackboxExample = {
  fields: {
    implementation: 'holes',
    exploration: { minQueries: 1, maxQueries: 15 },
    paper: { predictions: 4, verification: 64, policy: 'assisted' },
    program: { language: 'javascript', optional: true },
  },
  prompt: '通过实验推断未知函数的规律，并预测领卷后各项输入的输出。',
  fixtures: {
    queries: [1986],
    cases: [
      { answer: { answers: [5, 4, 6, 2] }, score: 4 },
      { answer: { answers: [0, 0, 0, 0] }, score: 0 },
      { answer: { answers: [5, 4, 6] }, valid: false },
    ],
  },
}

export function blackboxRequirements(
  q: Pick<BlackboxQuestion, 'exploration' | 'requirements' | 'paper'>,
): TaskRequirements {
  const { requirements, paper } = q
  ensure(
    paper.policy !== 'closed' || requirements?.submission !== 'tool',
    '关闭工具后必须支持文本交卷',
  )
  return {
    ...requirements,
    tools: [...new Set(['query', 'get_exam', ...(requirements?.tools ?? [])])],
    minTurns: Math.max(requirements?.minTurns ?? 0, q.exploration.minQueries ? 2 : 1),
    ...(paper.policy === 'closed' ? { submission: 'text' } : {}),
  }
}

function blackboxFingerprint(q: BlackboxQuestion, p: Rule) {
  return {
    template: 1,
    implementation: q.implementation,
    exploration: q.exploration,
    paper: q.paper,
    program: q.program,
    input: p.parameters,
    output: p.kind,
    description: p.description,
    examples: p.examples,
    candidates: [...p.tests, ...p.hidden, ...p.reserve].map((example) => ({
      ...example,
      features: p.features(example),
    })),
  }
}

function submissionSchema(q: BlackboxQuestion, p: Rule) {
  const output = p.outputSchema
  return z.strictObject({
    answers: z.array(output).length(q.paper.predictions),
    program: z.string().trim().min(1).max(32768).optional(),
  })
}

function issue(q: BlackboxQuestion, p: Rule, log: Example[]) {
  const pool = issueExamples(p, log)
  return {
    tests: pool.tests.slice(0, q.paper.predictions).map((x) => x.input),
    hidden: pool.hidden.slice(0, q.paper.verification).map((x) => x.input),
  }
}

type Evidence = {
  log: Example[]
  paper?: ReturnType<typeof issue>
  issuedBy?: 'tool' | 'auto'
}

function issuePaper(q: BlackboxQuestion, p: Rule, state: Evidence, reason: 'tool' | 'auto') {
  ensure(!state.paper, '已领取试卷')
  ensure(
    state.log.length >= q.exploration.minQueries,
    '领卷前至少需要查询 ' + q.exploration.minQueries + ' 次',
  )
  state.issuedBy = reason
  state.paper = issue(q, p, state.log)
}

function verifyEvidence(q: BlackboxQuestion, p: Rule, evidence: unknown) {
  const input = z.fromJSONSchema(p.parameters)
  const state = z
    .strictObject({
      log: z.array(z.strictObject({ input, output: p.outputSchema })).max(q.exploration.maxQueries),
      paper: z
        .strictObject({
          tests: z.array(input).length(q.paper.predictions),
          hidden: z.array(input).length(q.paper.verification),
        })
        .optional(),
      issuedBy: z.enum(['tool', 'auto']).optional(),
    })
    .parse(evidence)
  const log = state.log.map((x) => p.evaluate(x.input))
  ensure(canonical(log) === canonical(state.log), '黑盒查询结果与题目规则不符')
  ensure(!!state.issuedBy === !!state.paper, '发卷记录不完整')
  if (log.length === q.exploration.maxQueries)
    ensure(state.issuedBy === 'auto', '达到上限时应自动发卷')
  if (state.paper) {
    ensure(log.length >= q.exploration.minQueries, '领卷时未达到最低查询次数')
    ensure(canonical(state.paper) === canonical(issue(q, p, log)), '试卷与查询记录不匹配')
  }
  return state
}

async function evaluateBlackbox(
  q: BlackboxQuestion,
  p: Rule,
  frozen: FrozenSubmission,
  sandbox?: JsSandboxExecutor,
  options?: { verifyProgram?: boolean },
): Promise<QuestionGrade> {
  const { log, paper } = verifyEvidence(q, p, frozen.evidence)
  const maxScore = q.paper.predictions
  if (frozen.answer === undefined)
    return {
      score: 0,
      maxScore,
      passed: false,
      summary: '未有效交卷',
      checks: [],
      metrics: { accuracy: 0, queries: log.length },
    }
  ensure(paper, '缺少正式试卷')
  const { answers, program } = submissionSchema(q, p).parse(frozen.answer)
  const checks: QuestionGrade['checks'] = paper.tests.map((input, i) => {
    const expected = p.evaluate(input).output
    return {
      name: '预测 ' + (i + 1),
      passed: canonical(answers[i]) === canonical(expected),
      detail:
        '输入 ' +
        canonical(input) +
        ' · 提交 ' +
        canonical(answers[i]) +
        ' · 正确 ' +
        canonical(expected),
    }
  })
  const score = checks.filter((c) => c.passed).length
  const metrics: Record<string, number> = { accuracy: score / maxScore, queries: log.length }
  let summary = '预测 ' + score + '/' + maxScore
  if (program && sandbox && options?.verifyProgram !== false) {
    const result = await verifyProgram(program, paper.hidden.map(p.evaluate), sandbox)
    metrics.programPassed = result.passed
    metrics.programTotal = paper.hidden.length
    metrics.programAccuracy = result.passed / paper.hidden.length
    summary += ' · 程序 ' + result.passed + '/' + paper.hidden.length
    checks.push({
      name: '可选程序复测',
      passed: result.passed === paper.hidden.length,
      detail: result.error || result.passed + '/' + paper.hidden.length,
    })
  } else if (program) summary += ' · 程序未复测'
  return { score, maxScore, passed: score === maxScore, summary, metrics, checks }
}

function createSession(q: BlackboxQuestion, p: Rule): TaskSession {
  const { minQueries, maxQueries } = q.exploration
  const closed = q.paper.policy === 'closed'
  const state: Evidence = { log: [] }
  const instructions = [
    q.prompt,
    [
      p.description,
      ...p.examples.map(
        ({ input, output }) => 'F(' + JSON.stringify(input) + ') = ' + JSON.stringify(output),
      ),
    ].join('\n'),
    '使用 query 查询单个输入，每次有效查询（含重复）计一次。最多查询 ' +
      maxQueries +
      ' 次，至少查询 ' +
      minQueries +
      ' 次后可调用 get_exam 领卷。查询额度用尽或只剩最后一轮时会在满足最低查询次数后自动发卷。',
    '领卷后' +
      (closed
        ? '关闭所有工具，请直接用文本作答。'
        : '关闭查询与领卷，仍可使用当前配置允许的辅助工具。'),
    '答案为 JSON 对象。answers 字段是按顺序排列的 ' +
      q.paper.predictions +
      ' 个预测输出，每项为' +
      p.outputLabel +
      '。',
    '可选的 program 字段是定义同步 JavaScript 函数 solve(input) 的源码字符串。程序单独复测 ' +
      q.paper.verification +
      ' 项，不影响预测得分。',
  ]
  return {
    input: { content: [{ type: 'text', text: instructions.join('\n\n') }] },
    answerSchema: submissionSchema(q, p),
    get phase(): TaskSession['phase'] {
      const paper = state.paper
      if (!paper) return { id: 'explore', submission: 'none' }
      return {
        id: 'exam',
        tools: [],
        paperId: q.id + '@' + q.version + '/' + canonical(paper.tests),
        material: [{ type: 'json', value: { tests: paper.tests } }],
        ...(closed ? { capabilities: [], submission: 'text' } : {}),
      }
    },
    tools: [
      {
        name: 'query',
        description: p.description,
        parameters: z.strictObject({ input: z.fromJSONSchema(p.parameters) }),
        defaultLimit: maxQueries,
        execute({ input }) {
          ensure(!state.paper && state.log.length < maxQueries, '查询已关闭')
          const observation = p.evaluate(input)
          state.log.push(observation)
          if (state.log.length === maxQueries) issuePaper(q, p, state, 'auto')
          return {
            output: { ...observation, queries: state.log.length },
            recordFact: true,
            factOutput: observation.output,
          }
        },
      },
      {
        name: 'get_exam',
        description: '领取预测试卷并永久关闭查询。领卷后按 tests 的顺序提交 answers。',
        parameters: z.strictObject({}),
        execute() {
          issuePaper(q, p, state, 'tool')
          return { output: { tests: state.paper!.tests } }
        },
      },
    ],
    advance({ finalTurn, remaining }) {
      if (
        !state.paper &&
        state.log.length >= minQueries &&
        (finalTurn || remaining('query') === 0)
      ) {
        issuePaper(q, p, state, 'auto')
      }
    },
    evidence: () => structuredClone(state),
    grade({ submission, sandbox }) {
      return evaluateBlackbox(q, p, { answer: submission, evidence: state }, sandbox)
    },
  }
}

function createBlackboxTask(q: BlackboxQuestion, p: Rule): HarnessTask {
  return {
    id: q.id,
    version: String(q.version),
    title: q.title,
    requirements: blackboxRequirements(q),
    createSession: () => createSession(q, p),
    demoScript(_capabilities, maxCalls) {
      const steps: DemoScriptStep[] = []
      const target = Math.max(q.exploration.minQueries, 1)
      const submit: DemoScriptStep['decide'] = ({ phase }) => {
        const material = phase.material?.[0]
        ensure(material?.type === 'json', '领取试卷失败')
        const tests = (material.value as { tests: unknown[] }).tests
        return { answer: { answers: tests.map((input) => p.evaluate(input).output) } }
      }
      for (let i = 0; i < target; i += maxCalls) {
        const count = Math.min(target - i, maxCalls)
        steps.push({
          reasoning: '通过实际查询检查输入格式和额度。',
          decide: (view) =>
            view.phase.id === 'exam'
              ? submit(view)
              : {
                  calls: Array.from({ length: count }, (_, index) => ({
                    name: 'query',
                    arguments: {
                      input:
                        i + index === 0
                          ? p.initial
                          : p.examples[(i + index) % p.examples.length].input,
                    },
                  })),
                },
        })
      }
      steps.push(
        {
          reasoning: '确认领卷后的正式输入。',
          decide: (view) =>
            view.phase.id === 'exam'
              ? submit(view)
              : { calls: [{ name: 'get_exam', arguments: {} }] },
        },
        { reasoning: '根据实际试卷计算参考答案。', decide: submit },
      )
      return steps
    },
  }
}

function previewPaper(q: BlackboxQuestion, p: Rule, inputs: unknown) {
  const queries = z
    .array(z.json())
    .min(q.exploration.minQueries)
    .max(q.exploration.maxQueries)
    .parse(inputs)
  const state: Evidence = { log: queries.map(p.evaluate) }
  issuePaper(q, p, state, state.log.length === q.exploration.maxQueries ? 'auto' : 'tool')
  return {
    state,
    expected: { answers: state.paper!.tests.map((input) => p.evaluate(input).output) },
  }
}

async function validateBlackbox(q: BlackboxQuestion, p: Rule, fixtures: unknown) {
  const { queries, cases } = z
    .strictObject({
      queries: z.array(z.json()).min(q.exploration.minQueries).max(q.exploration.maxQueries),
      cases: z
        .array(
          z.strictObject({
            answer: z.json(),
            valid: z.boolean().optional(),
            score: z.int().min(0).max(q.paper.predictions).optional(),
          }),
        )
        .min(3),
    })
    .parse(fixtures)
  const { state } = previewPaper(q, p, queries)
  for (const [i, fixture] of cases.entries()) {
    const label = '黑盒用例 ' + (i + 1) + ' '
    const parsed = submissionSchema(q, p).safeParse(fixture.answer)
    if (fixture.valid === false) {
      ensure(!parsed.success && fixture.score === undefined, label + '应为无效提交且不计分')
    } else {
      ensure(parsed.success, label + '答案格式无效')
      const grade = await evaluateBlackbox(q, p, { answer: fixture.answer, evidence: state })
      ensure(grade.score === fixture.score, label + '得分不符，实际 ' + grade.score)
    }
  }
  ensure(
    cases.some((f) => f.score === q.paper.predictions) &&
      cases.some((f) => f.score === 0) &&
      cases.some((f) => f.valid === false),
    '需要满分、零分和无效提交用例',
  )
}

// Each host supplies the trusted rule implementations and their original seeded pools.
export function createBlackboxQuestionType(builtins: Readonly<Record<string, Puzzle>>) {
  const rules = new Map(Object.entries(builtins))
  const resolve = (q: BlackboxQuestion) => puzzle(rules, q)
  const type: QuestionType<BlackboxSource, BlackboxQuestion> = {
    id: 'blackbox',
    version: 'blackbox-1',
    source: blackboxSource(rules),
    supportsProgram: true,
    async materialize(spec, { base, sandbox, published }) {
      let implementation = spec.implementation
      if (typeof implementation !== 'string') {
        if (implementation.type === 'compiled') {
          ensure(published, '源文件不能直接写入编译结果')
        } else {
          ensure(sandbox, '请在本地控制台或 CLI 中编译自定义规则')
          implementation = await compileRule(implementation, sandbox)
        }
      }
      const q: BlackboxQuestion = {
        ...spec,
        ...base,
        implementation,
        recommended: spec.recommended ?? 'L3',
        requirements: blackboxRequirements(spec),
        minQueries: spec.exploration.minQueries,
      }
      return {
        question: q,
        content: blackboxFingerprint(q, resolve(q)),
        grading: { program: q.program, paper: q.paper },
      }
    },
    createTask: (q) => createBlackboxTask(q, resolve(q)),
    grade: (q, frozen, sandbox, options) =>
      evaluateBlackbox(q, resolve(q), frozen, sandbox, options),
  }
  return {
    ...type,
    previewPaper: (q: BlackboxQuestion, inputs: unknown) => previewPaper(q, resolve(q), inputs),
    validateBlackbox: (q: BlackboxQuestion, fixtures: unknown) =>
      validateBlackbox(q, resolve(q), fixtures),
  }
}
