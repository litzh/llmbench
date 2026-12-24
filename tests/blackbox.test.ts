import assert from 'node:assert/strict'
import test from 'node:test'
import { canonical, optionsSchema } from '../packages/engine/types.ts'
import {
  advance,
  count,
  correct,
  decode,
  fresh,
  hiddenFor,
  prompt,
  runPuzzle,
  testsFor,
} from '../packages/engine/blackbox/protocol.ts'
import jsonTemplate from '../content/benchmarks/blackbox/templates/json.ts'
import template from '../content/benchmarks/blackbox/templates/puzzle.ts'
import { loadBlackbox } from '../packages/cli/blackbox.ts'
import {
  definePuzzle,
  z,
  hint,
  puzzleScopes,
  puzzleTags,
  tagLabel,
  registerPuzzles,
} from '../packages/engine/blackbox/puzzles.ts'
import {
  compatible,
  readable,
  puzzleSetVersion,
  selectionVersion,
} from '../packages/engine/blackbox/version.ts'

const { puzzles: allPuzzles, puzzleHashes } = await loadBlackbox()
console.log(
  '已加载 ' + allPuzzles.length + ' 道黑盒题，题号为 ' + allPuzzles.map((p) => p.id).join('、'),
)
const puzzles = [
  '数字机器',
  '神秘的数字串',
  '黑色方块',
  '奇怪的数字',
  '图案发生器',
  '隐形的直线',
].map((title) => allPuzzles.find((p) => p.title === title)!)

test('模板可直接复制，文件名按数值排序，注册时拒绝错误命名和重复题号', () => {
  const files = {
    '1000-four.ts': template,
    'name/puzzles/007-counter.ts': template,
    '015-two.ts': template,
  }
  const list = registerPuzzles(files)
  assert.deepEqual(
    list.map((p) => p.id),
    ['07', '15', '1000'],
  )
  assert.deepEqual(
    list[0].tests.map((row) => row.output),
    [3, 5, 2, 6],
  )
  assert.throws(() => registerPuzzles({ ...files, '007-new.ts': template }), /007-new.ts.*题号重复/)
  assert.throws(() => registerPuzzles({ 'puzzle.ts': template }), /文件名/)
  assert.throws(() => registerPuzzles({ '007-broken.ts': undefined }), /export default/)
})

test('通用 JSON 模板保留类型，允许对象的字段顺序不同', () => {
  const [p] = registerPuzzles({ '008-letters.ts': jsonTemplate })
  assert.equal(p.kind, 'json')
  assert.deepEqual(p.evaluate('BOOK').output, { a: 2, b: 1 })
  assert.ok(correct({ b: 1, a: 2 }, p.tests[0].output))
  assert.ok(!correct({ b: 1, a: '2' }, p.tests[0].output))
  assert.throws(() => p.evaluate('中文'))
})

test('错误题目会在注册时指明文件和原因', () => {
  const definition = {
    kind: 'number' as const,
    title: '测试',
    level: 3,
    limit: 15,
    description: '请提供正整数',
    schema: z.int().positive(),
    initial: 9,
    samples: [1],
    tests: [2, 3, 4, 5],
    solve: (x: number) => x,
    rule: '原样返回',
    features: (x: number) => [x],
    generate: (r: (n: number) => number) => 1 + r(10000),
  }
  const register = (change: Partial<typeof definition> & { checks?: [number, number][] }) =>
    registerPuzzles({ '008-test.ts': definePuzzle({ ...definition, ...change }) })
  assert.throws(() => register({ limit: 61 }), /008-test.ts.*查询额度/)
  assert.throws(() => register({ initial: -1 }), /请提供正整数/)
  assert.throws(() => register({ tests: [1, 2, 3, 4] }), /重复/)
  assert.throws(() => register({ tests: [1, 2, 3] }), /4 个试题/)
  assert.throws(() => register({ generate: () => 1 }), /候选用例不足/)
  assert.throws(() => register({ features: () => [NaN] }), /features/)
  assert.throws(() => register({ solve: () => -1 }), /作答格式/)
  assert.throws(() => register({ checks: [[7, 8]] }), /自测未通过/)
})

test('格式版本决定能否回看，题库版本和选中题目的指纹决定是否可以复测', async () => {
  const extra = { ...puzzleHashes, '999999': 'new' }
  const selected = ['03', '01']
  const record = await selectionVersion(selected, puzzleHashes)
  assert.equal(record.schemaVersion, 1)
  assert.equal(record.puzzleSetVersion, puzzleSetVersion)
  assert.ok(readable(record))
  const historical = { ...record, puzzleSetVersion: 'other' }
  assert.ok(readable(historical))
  assert.ok(!compatible(historical, extra))
  assert.ok(!readable({ ...record, schemaVersion: 999 }))
  assert.deepEqual(record.ids, selected)
  assert.deepEqual(Object.keys(record.puzzleHashes), selected)
  const updated = { ...extra, '04': 'changed' }
  assert.ok(compatible(record, updated))
  assert.deepEqual(await selectionVersion(selected, updated), record)
  assert.notEqual((await selectionVersion(['01', '03'], updated)).hash, record.hash)
  assert.ok(!compatible(record, { ...extra, '03': 'changed' }))
  assert.ok(!compatible({ ...record, ids: ['01', '01'] }, extra))
  assert.ok(!compatible({ ...record, schemaVersion: 999 }, extra))
})

test('六个黑盒的例题、边界、复测样本', () => {
  assert.deepEqual(
    puzzles.map((p) => p.examples.map((row) => row.output)),
    [
      [
        [4, 2, 2, 1],
        [3, 3, 2, 1, 1],
      ],
      ['12369', '2456', '358'],
      [3, 2, 0],
      [0, 8, 3, 2],
      [['##..', '.#..', '####', '.#.#']],
      [
        [1, 1, 1, 1, 1],
        [5, 4, 3, 2, 1],
        [2, 1, 2, 1],
      ],
    ],
  )
  assert.deepEqual(
    puzzles.map((p) => p.tests.map((t) => t.output)),
    [
      [
        [3, 2, 2],
        [5, 4, 2, 2, 1],
        [4, 4, 1, 1, 1, 1],
        [5, 1, 1, 1, 1, 1, 1],
      ],
      ['1235789', '9514753', '6852', '4963'],
      [6, 0, 6, 1],
      [5, 4, 6, 2],
      [
        ['...#', '..##', '.#..', '##..'],
        ['#.#.', '.#.#', '....', '....'],
        ['....', '....', '..##', '..#.'],
        ['.#..', '#...', '...#', '..#.'],
      ],
      [
        [4, 1, 2, 1, 1],
        [6, 1, 4, 1, 2, 1],
        [3, 1, 1, 2, 1],
        [1, 3, 2, 1, 1],
      ],
    ],
  )
  const invalid = [
    [10],
    '122',
    Array(5).fill('..##'),
    0,
    { a: ['..', '..'], b: ['..', '.#'], c: 5 },
    [],
  ]
  puzzles.forEach((p, i) => {
    assert.throws(() => p.evaluate(invalid[i]))
  })
  for (const p of allPuzzles) {
    assert.equal(p.hidden.length, 64)
    const candidates = [...p.tests, ...p.hidden, ...p.reserve]
    assert.equal(candidates.length, 128)
    const cases = [...p.examples, ...candidates]
    assert.equal(cases.length, new Set(cases.map((t) => JSON.stringify(t.input))).size)
    assert.equal(
      count(
        p.tests,
        p.tests.map((t) => t.output),
      ),
      4,
    )
  }
  assert.equal(puzzles[1].evaluate('191').output, '15951')
  assert.equal(puzzles[2].evaluate(['.#...', '....#', '.....', '#....', '...#.']).output, 0)
})
test('首题验证工具往返，精选题组按难度 3、4、5 分配 2、5、3 题', () => {
  const [tool] = allPuzzles
  assert.equal(tool.title, '奇怪的数字')
  assert.equal(tool.group, 'tool')
  assert.match(prompt(tool, 600), /先调用至少一次 query/)
  assert.throws(() => advance(tool, fresh(), { name: 'get_tests' }), /先查询/)
  const scope = puzzleScopes(allPuzzles)
  assert.deepEqual(scope.find((s) => s.id === 'all')!.puzzles, allPuzzles)
  const core = scope.find((s) => s.id === 'featured')!.puzzles
  assert.deepEqual(
    core.map((p) => p.level),
    [3, 3, 4, 4, 4, 4, 4, 5, 5, 5],
  )
  assert.ok(!core.includes(tool))
  assert.deepEqual(puzzleTags(allPuzzles), [
    { id: 'public', label: '公开', count: 16 },
    { id: 'auto-generate', label: '自动生成', count: 8 },
    { id: 'variant', label: '规则变体', count: 4 },
    { id: 'process', label: '过程模拟', count: 12 },
    { id: 'structure', label: '结构规律', count: 9 },
    { id: 'optimization', label: '极值策略', count: 2 },
    { id: 'algebra', label: '代数运算', count: 1 },
  ])
  assert.equal(tagLabel('unknown-tag'), 'unknown-tag')
  assert.equal(scope.find((s) => s.id === 'tag:public')?.puzzles.length, 16)
  assert.equal(scope.find((s) => s.id === 'tag:auto-generate')?.puzzles.length, 8)
  assert.equal(scope.find((s) => s.id === 'tag:variant')?.puzzles.length, 4)
  assert.equal(scope.find((s) => s.id === 'tag:process')?.puzzles.length, 12)
})
test('新题的区分用例与输入边界', () => {
  const cases: [string, unknown[], unknown[], unknown[]][] = [
    [
      '第三组数字',
      [
        [3, 1, 3],
        [3, 3, 1],
      ],
      [
        [1, 2, 2],
        [1, 1, 1],
      ],
      [[0], Array(11).fill(1)],
    ],
    ['黑白序列', ['1101010', '1011100', '0'.repeat(20)], [4, 5, 0], [101, '2', '1'.repeat(21)]],
    [
      '方格纸',
      ['RULDRULD', 'RULDLDRU', 'RRUULLDDRUU', 'UD'.repeat(15)],
      [1, 2, 2, 0],
      ['X', 'U'.repeat(31)],
    ],
    [
      '散落的棋子',
      [
        ['.##..', '#....', '#....', '.....', '.....'],
        ['##...', '#....', '..#..', '.....', '.....'],
      ],
      [2, 3],
      [Array(4).fill('.....'), Array(5).fill('.....#')],
    ],
    [
      '左右之间',
      ['RLLRL', 'LRRLL'],
      [
        [3, 6, 11, 10, 3],
        [1, 6, 11, 10, 5],
      ],
      ['RLX', 'L'.repeat(13)],
    ],
    [
      '彩色纸带',
      ['ABCBA', 'ABACB', 'ABACADA', 'D'.repeat(12)],
      [3, 4, 4, 1],
      ['ABCDE', 'A'.repeat(13)],
    ],
    [
      '四个按键',
      ['AAAD', 'AAADA', 'AAABD', 'B'],
      [[1, 2, 3, 4], [1, 2, 3, 4, 4], [3, 1, 2, 5], []],
      ['ABCDE', 'A'.repeat(13)],
    ],
    [
      '三字母串',
      ['ABC', 'ABCAB', 'BAB', 'BA'],
      ['CC', 'CBB', 'A', 'BA'],
      ['ABCD', 'A'.repeat(13)],
    ],
    [
      '字母棋盘',
      [
        ['..A..', '.....', '.....', '.....', '.....'],
        ['...AB', '.A..B', '.....', '.A.A.', '.....'],
      ],
      [
        ['..B..', '.....', '.....', '.....', '.....'],
        ['.....', '.B...', '.....', '.B...', '.....'],
      ],
      [Array(4).fill('.....'), Array(5).fill('..#..')],
    ],
    [
      '成对字母',
      [['AB', 'CD'], ['AB', 'AB'], ['AB', 'BC', 'AC']],
      [9, 3, 7],
      [['AA'], ['AF'], Array(13).fill('AB')],
    ],
    [
      '七个数字',
      [[1, 2], [2, 1], [1, 2, 2], [0, 4]],
      [[1, 3], [2, 0], [1, 3, 1], [0, 1]],
      [[7], [-1], Array(11).fill(0)],
    ],
    [
      '第四组数字',
      [[1, 3, 1], [2, 2], [3, 1, 2], [2, 1, 2]],
      [[1, 5, 3], [4, 3], [6, 2, 4], [5, 2, 4]],
      [[0], [10], Array(9).fill(1)],
    ],
    [
      '字母配对',
      [['AB'], ['AB', 'BC'], ['BA', 'BC'], ['AB', 'BC', 'BD']],
      [1, 3, 2, 5],
      [['AA'], ['AF'], Array(13).fill('AB')],
    ],
    [
      '方向序列',
      ['LLL', 'RL', 'RRL', 'RRRLLL'],
      [[1, 2, 2], [3, 3], [2, 3, 3], [8, 5, 6, 6, 5, 8]],
      ['RLX', 'L'.repeat(13)],
    ],
  ]
  for (const [title, inputs, outputs, invalid] of cases) {
    const p = allPuzzles.find((p) => p.title === title)!
    assert.deepEqual(
      inputs.map((x) => p.evaluate(x).output),
      outputs,
      title,
    )
    for (const x of ['', [], ...invalid]) assert.throws(() => p.evaluate(x))
  }
})
test('所有题自动发卷都避开查询、样例和被查询的备用项，顺序不影响结果', () => {
  for (const p of allPuzzles) {
    const start =
      p.group === 'tool' ? advance(p, fresh(), { name: 'query', input: p.initial }) : fresh()
    const initial = advance(p, start, { name: 'get_tests' })
    assert.deepEqual(testsFor(p, initial), p.tests)
    assert.deepEqual(hiddenFor(p, initial), p.hidden)
    const inputs = [...p.tests, ...p.reserve.slice(0, 3), ...p.hidden]
      .slice(0, p.limit)
      .map((t) => t.input)
    const run = (xs: typeof inputs) =>
      xs.reduce((s, input) => advance(p, s, { name: 'query', input }), fresh())
    const state = run(inputs)
    assert.ok(state.sealed && state.paper)
    assert.deepEqual(state.paper, run(inputs.toReversed()).paper)
    const all = [...state.paper.tests, ...state.paper.hidden]
    assert.equal(state.paper.tests.length, 4)
    assert.equal(state.paper.hidden.length, 64)
    assert.equal(new Set(all.map(canonical)).size, 68)
    const excluded = new Set([...inputs, ...p.examples.map((t) => t.input)].map(canonical))
    for (const input of all) assert.ok(!excluded.has(canonical(input)))
    assert.equal(
      count(
        testsFor(p, state),
        state.paper.tests.map((x) => p.evaluate(x).output),
      ),
      4,
    )
  }
})
test('666999 重复查询消耗次数，只替换正式卷的一项，复测单独去重', () => {
  const p = puzzles[3]
  let s = fresh()
  for (const input of [1986, 666999, 666999, 888888888]) s = advance(p, s, { name: 'query', input })
  assert.equal(s.log.length, 4)
  assert.equal(s.paper, undefined)
  const sealed = advance(p, s, { name: 'get_tests' })
  assert.deepEqual(sealed.paper?.tests, [10086, 987654321, 446664, 123578])
  assert.equal(count(testsFor(p, sealed), [5, 4, 3, 2]), 4)
  assert.equal(count(testsFor(p, sealed), [5, 4, 6, 2]), 3)
  assert.ok(!sealed.paper!.hidden.includes(888888888))
  assert.equal(sealed.paper!.hidden.filter((x, i) => x !== p.hidden[i].input).length, 1)
  assert.throws(() => advance(p, sealed, { name: 'get_tests' }))
})
test('图案对象按输入内容去重，不依赖字段顺序', () => {
  const p = puzzles[4]
  const s = advance(p, fresh(), { name: 'query', input: { b: ['.#', '##'], a: ['.#', '#.'] } })
  const closed = advance(p, s, { name: 'get_tests' })
  assert.notDeepEqual(closed.paper!.tests[0], p.tests[0].input)
  assert.deepEqual(testsFor(p, closed).slice(1), p.tests.slice(1))
})
test('手动与自动关卷都不可逆，违规输入不执行', () => {
  const p = puzzles[0],
    action = { name: 'query', input: [1, 3] } as const
  let s = fresh()
  assert.throws(() => advance(p, s, { name: 'query', input: [] }))
  const closed = advance(p, s, { name: 'get_tests' })
  assert.throws(() => advance(p, closed, action))
  assert.throws(() => advance(p, closed, { name: 'get_tests' }))
  for (let i = 0; i < p.limit; i++) {
    assert.equal(s.sealed, false)
    s = advance(p, s, action)
  }
  assert.equal(s.sealed, true)
  assert.throws(() => advance(p, s, action))
  assert.throws(() => decode(p, '{"answers":[]}'))
})
const options = optionsSchema.parse({ model: 'local' })
const call = (id: number, name = 'query') => ({
  id: String(id),
  type: 'function',
  function: { name, arguments: JSON.stringify(name === 'query' ? { input: [2, 2, 2] } : {}) },
})
const tool = (...calls: ReturnType<typeof call>[]) =>
  Response.json({ choices: [{ finish_reason: 'tool_calls', message: { tool_calls: calls } }] })
const final = {
  answers: puzzles[0].tests.map((t) => t.output),
  rule: '简单规律',
  solution: 'function solve(x){return x}',
}
const answer = () =>
  Response.json({
    choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(final) } }],
  })
function simulate(mock: (body: any, i: number) => Response) {
  let i = 0
  return runPuzzle(
    puzzles[0],
    options,
    'http://localhost',
    'secret-key',
    new AbortController().signal,
    () => {},
    async (_, init) => mock(JSON.parse(String(init?.body)), i++),
  )
}
test('流式工具调用、消息回传、首次发卷只含测试输入、最终禁用工具', async () => {
  const p = puzzles[0]
  const trial = await simulate((body, i) => {
    const text = JSON.stringify(body)
    assert.ok(text.includes(hint))
    assert.ok(!text.includes(p.rule))
    assert.ok(!text.includes('secret-key'))
    assert.ok(!text.includes(JSON.stringify(p.hidden[0])))
    if (i === 0) {
      assert.equal(body.tool_choice, 'auto')
      assert.deepEqual(
        body.tools.map((t: any) => t.function.name),
        ['query', 'get_tests'],
      )
      return new Response(
        [
          { tool_calls: [{ ...call(1), function: { name: 'que', arguments: '{"in' } }] },
          { tool_calls: [{ function: { name: 'ry', arguments: 'put":[2,2,2]}' } }] },
        ]
          .map(
            (delta, j) =>
              'data: ' +
              JSON.stringify({ choices: [{ delta, finish_reason: j ? 'tool_calls' : null }] }) +
              '\n',
          )
          .join('') + 'data: [DONE]\n',
        { headers: { 'content-type': 'text/event-stream' } },
      )
    }
    const result = JSON.parse(body.messages.at(-1).content)
    if (i === 1) {
      assert.equal(result.tests, undefined)
      assert.deepEqual(result.output, [3, 3])
      assert.equal(result.remaining_queries, 11)
      return tool(call(2, 'get_tests'))
    }
    assert.deepEqual(
      result.tests,
      p.tests.map((t) => t.input),
    )
    assert.equal(body.tool_choice, 'none')
    return answer()
  })
  assert.deepEqual(trial.submission, final)
  assert.equal(trial.attempts.length, 3)
})
test('并发调用、重复 ID、领卷后查询和提前作答全部失败', async () => {
  for (const responses of [
    [tool(call(1), call(2, 'get_tests'))],
    [tool(call(1)), tool(call(1))],
    [tool(call(1, 'get_tests')), tool(call(2))],
    [answer()],
  ]) {
    const trial = await simulate((_, i) => responses[i])
    assert.ok(trial.error)
    assert.equal(trial.submission, undefined)
    assert.equal(trial.log.length, responses.length === 2 && !trial.sealed ? 1 : 0)
  }
})
test('最后一次查询同步返回输出与试卷，保留一轮终答', async () => {
  const trial = await simulate((body, i) => {
    if (i < 11) return tool(call(i))
    if (i === 11) {
      const last = call(i)
      last.function.arguments = JSON.stringify({ input: puzzles[0].tests[0].input })
      return tool(last)
    }
    const result = JSON.parse(body.messages.at(-1).content)
    assert.deepEqual(result.output, [3, 2, 2])
    assert.equal(result.tests.length, 4)
    assert.deepEqual(result.tests[0], [2, 4, 2])
    assert.equal(result.hidden, undefined)
    assert.equal(body.tool_choice, 'none')
    return answer()
  })
  assert.equal(trial.log.length, 12)
  assert.equal(count(testsFor(puzzles[0], trial), final.answers), 3)
  assert.deepEqual(trial.submission, final)
})

test('OpenAI Responses 协议支持黑盒多轮工具调用、推理上下文回传与关卷禁工具', async () => {
  let i = 0
  const seenUrls: string[] = []
  const trial = await runPuzzle(
    puzzles[0],
    optionsSchema.parse({ api: 'openai-responses', model: 'gpt-5', effort: 'high' }),
    'https://api.openai.com/v1/responses',
    'resp-secret',
    new AbortController().signal,
    () => {},
    async (input, init) => {
      seenUrls.push(String(input))
      const headers = init?.headers as Record<string, string>
      assert.equal(headers.Authorization, 'Bearer resp-secret')
      const body = JSON.parse(String(init?.body))
      assert.deepEqual(body.reasoning, { effort: 'high' })
      assert.equal(body.tools[0].type, 'function')
      assert.equal(body.tools[0].name, 'query')
      const step = i++
      if (step === 0) {
        assert.equal(body.tool_choice, 'auto')
        return Response.json({
          status: 'completed',
          output: [
            { type: 'reasoning', id: 'rs_1', summary: [], encrypted_content: 'enc_1' },
            {
              type: 'function_call',
              id: 'fc_1',
              call_id: 'call_1',
              name: 'query',
              arguments: '{"input":[2,2,2]}',
            },
          ],
          usage: { input_tokens: 15, output_tokens: 25 },
        })
      }
      if (step === 1) {
        assert.equal(body.input[1].type, 'reasoning')
        assert.equal(body.input[1].encrypted_content, 'enc_1')
        assert.equal(body.input[3].type, 'function_call_output')
        assert.equal(body.input[3].call_id, 'call_1')
        assert.deepEqual(JSON.parse(body.input[3].output).output, [3, 3])
        return Response.json({
          status: 'completed',
          output: [
            {
              type: 'function_call',
              id: 'fc_2',
              call_id: 'call_2',
              name: 'get_tests',
              arguments: '{}',
            },
          ],
          usage: { input_tokens: 20, output_tokens: 10 },
        })
      }
      assert.equal(body.tool_choice, 'none')
      return Response.json({
        status: 'completed',
        output: [
          {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: JSON.stringify(final) }],
          },
        ],
        usage: { input_tokens: 30, output_tokens: 40 },
      })
    },
  )
  assert.equal(seenUrls.length, 3)
  assert.deepEqual(trial.submission, final)
  assert.deepEqual(trial.attempts, [
    { input: 15, output: 25 },
    { input: 20, output: 10 },
    { input: 30, output: 40 },
  ])
})

test('Gemini 协议支持黑盒流式工具调用、保留 thoughtSignature 并按头鉴权', async () => {
  let i = 0
  const trial = await runPuzzle(
    puzzles[0],
    optionsSchema.parse({ api: 'gemini', model: 'gemini-3-pro', effort: 'high' }),
    'https://generativelanguage.googleapis.com/v1beta',
    'gem-secret',
    new AbortController().signal,
    () => {},
    async (input, init) => {
      const url = String(input)
      assert.equal(
        url,
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-3-pro:streamGenerateContent?alt=sse',
      )
      assert.ok(!url.includes('gem-secret'))
      const headers = init?.headers as Record<string, string>
      assert.equal(headers['x-goog-api-key'], 'gem-secret')
      const body = JSON.parse(String(init?.body))
      assert.deepEqual(body.generationConfig.thinkingConfig, { thinkingLevel: 'high' })
      assert.ok(body.tools[0].functionDeclarations[0].parametersJsonSchema)
      const step = i++
      if (step === 0) {
        assert.equal(body.toolConfig.functionCallingConfig.mode, 'AUTO')
        const sseBody =
          'data: ' +
          JSON.stringify({
            candidates: [
              {
                content: {
                  role: 'model',
                  parts: [
                    { text: 'internal thought', thought: true },
                    {
                      functionCall: { name: 'query', args: { input: [2, 2, 2] } },
                      thoughtSignature: 'sig_abc',
                    },
                  ],
                },
                finishReason: 'STOP',
              },
            ],
            usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 4, thoughtsTokenCount: 9 },
          }) +
          '\n\n'
        return new Response(sseBody, { headers: { 'content-type': 'text/event-stream' } })
      }
      if (step === 1) {
        const modelParts = body.contents[1].parts
        assert.equal(modelParts[1].thoughtSignature, 'sig_abc')
        const fnResp = body.contents[2].parts[0].functionResponse
        assert.equal(fnResp.name, 'query')
        assert.equal(fnResp.id, undefined)
        assert.deepEqual(fnResp.response.output, [3, 3])
        return Response.json({
          candidates: [
            {
              content: { role: 'model', parts: [{ functionCall: { id: 'g2', name: 'get_tests', args: {} } }] },
              finishReason: 'STOP',
            },
          ],
          usageMetadata: { promptTokenCount: 22, candidatesTokenCount: 5 },
        })
      }
      assert.equal(body.toolConfig.functionCallingConfig.mode, 'NONE')
      assert.equal(body.contents[4].parts[0].functionResponse.id, 'g2')
      return Response.json({
        candidates: [
          {
            content: {
              role: 'model',
              parts: [
                { text: 'ignore this thinking', thought: true },
                { text: JSON.stringify(final) },
              ],
            },
            finishReason: 'STOP',
          },
        ],
        usageMetadata: { promptTokenCount: 33, candidatesTokenCount: 12, thoughtsTokenCount: 8 },
      })
    },
  )
  assert.deepEqual(trial.submission, final)
  assert.deepEqual(trial.attempts, [
    { input: 11, output: 13 },
    { input: 22, output: 5 },
    { input: 33, output: 20 },
  ])
})

test('Anthropic 协议支持黑盒流式思考签名回传、CORS 浏览器头与关卷 tool_choice=none', async () => {
  let i = 0
  const trial = await runPuzzle(
    puzzles[0],
    optionsSchema.parse({
      api: 'anthropic',
      model: 'claude-opus-4-6',
      thinking: 'enabled',
      effort: 'high',
    }),
    'https://api.anthropic.com/v1/messages',
    'ant-secret',
    new AbortController().signal,
    () => {},
    async (input, init) => {
      assert.equal(String(input), 'https://api.anthropic.com/v1/messages')
      const headers = init?.headers as Record<string, string>
      assert.equal(headers['x-api-key'], 'ant-secret')
      assert.equal(headers['anthropic-version'], '2023-06-01')
      assert.equal(headers['anthropic-dangerous-direct-browser-access'], 'true')
      const body = JSON.parse(String(init?.body))
      assert.equal(body.max_tokens, 16384)
      assert.deepEqual(body.thinking, { type: 'adaptive' })
      assert.deepEqual(body.output_config, { effort: 'high' })
      assert.ok(body.tools[0].input_schema)
      const step = i++
      if (step === 0) {
        assert.deepEqual(body.tool_choice, { type: 'auto' })
        const events = [
          { type: 'message_start', message: { usage: { input_tokens: 10, cache_read_input_tokens: 5 } } },
          { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } },
          { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'hmm' } },
          { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig_ant' } },
          { type: 'content_block_stop', index: 0 },
          { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'tu_1', name: 'query', input: {} } },
          { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"in' } },
          { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: 'put":[2,2,2]}' } },
          { type: 'content_block_stop', index: 1 },
          { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 18 } },
          { type: 'message_stop' },
        ]
        return new Response(events.map((e) => 'data: ' + JSON.stringify(e) + '\n\n').join(''), {
          headers: { 'content-type': 'text/event-stream' },
        })
      }
      if (step === 1) {
        assert.equal(body.messages[1].content[0].type, 'thinking')
        assert.equal(body.messages[1].content[0].signature, 'sig_ant')
        assert.equal(body.messages[1].content[1].type, 'tool_use')
        assert.deepEqual(body.messages[1].content[1].input, { input: [2, 2, 2] })
        assert.equal(body.messages[2].content[0].type, 'tool_result')
        assert.equal(body.messages[2].content[0].tool_use_id, 'tu_1')
        return Response.json({
          content: [{ type: 'tool_use', id: 'tu_2', name: 'get_tests', input: {} }],
          stop_reason: 'tool_use',
          usage: { input_tokens: 25, output_tokens: 7 },
        })
      }
      assert.deepEqual(body.tool_choice, { type: 'none' })
      assert.equal(body.tools.length, 2)
      return Response.json({
        content: [{ type: 'text', text: JSON.stringify(final) }],
        stop_reason: 'end_turn',
        usage: { input_tokens: 40, output_tokens: 35 },
      })
    },
  )
  assert.deepEqual(trial.submission, final)
  assert.deepEqual(trial.attempts, [
    { input: 15, output: 18 },
    { input: 25, output: 7 },
    { input: 40, output: 35 },
  ])
})
