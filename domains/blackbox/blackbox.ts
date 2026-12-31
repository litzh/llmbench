import { z } from 'zod'
import type { Puzzle } from 'blackbox/puzzles'
import { compileRule, customRuleSchema } from 'blackbox/custom-rule'
import {
  settings,
  puzzle,
  submissionSchema,
  gradeExam,
  issuePaper,
  previewPaper,
  query,
  type Evidence,
  type Rule,
} from 'blackbox/exam'
import { sourceSchema, type QuestionSummary, type QuestionType } from '@llmbench/questions'
import type { DemoScriptStep, HarnessTask, TaskRequirements, TaskSession } from 'web-harness'
import { canonical, ensure } from '@llmbench/common'

function blackboxSource(rules: ReadonlyMap<string, Puzzle>) {
  return sourceSchema.extend({
    type: z.literal('blackbox'),
    implementation: z.union([
      z.string().refine((name) => rules.has(name), '未注册黑盒规则'),
      customRuleSchema,
    ]),
    ...settings,
    program: z.strictObject({
      language: z.literal('javascript'),
      optional: z.literal(true),
    }),
  })
}

type BlackboxSource = z.infer<ReturnType<typeof blackboxSource>>
export type BlackboxQuestion = QuestionSummary & BlackboxSource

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
          const observation = query(q, p, state, input)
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
      return gradeExam(q, p, { answer: submission, evidence: state }, sandbox)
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
      const grade = await gradeExam(q, p, { answer: fixture.answer, evidence: state })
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
  const resolve = (q: BlackboxQuestion) => {
    const p = puzzle(rules, q)
    if (typeof q.implementation !== 'string') return p
    // The original two built-ins only needed number and list output labels.
    const labels: Partial<Record<Rule['kind'], string>> = {
      tiles: '由四个字符串组成的 4×4 图案',
      grid: '非负整数',
      digits: '数字字符串',
      json: '题面规定的 JSON 值',
    }
    return { ...p, outputLabel: labels[p.kind] ?? p.outputLabel }
  }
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
    grade: (q, frozen, sandbox, options) => gradeExam(q, resolve(q), frozen, sandbox, options),
  }
  return {
    ...type,
    previewPaper: (q: BlackboxQuestion, inputs: unknown) => previewPaper(q, resolve(q), inputs),
    validateBlackbox: (q: BlackboxQuestion, fixtures: unknown) =>
      validateBlackbox(q, resolve(q), fixtures),
  }
}
