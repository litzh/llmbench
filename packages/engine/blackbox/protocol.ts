import { z } from 'zod'
import { postChat, readCompletion, RequestError, payload } from '../chat.ts'
import { canonical, ensure, type Attempt, type Options } from '../types.ts'
import { hint, question, type Puzzle, type Example, type Value } from './puzzles.ts'

export interface Session {
  log: Example[]
  sealed: boolean
  paper?: { tests: Value[]; hidden: Value[] }
}
export function fresh(): Session {
  return { log: [], sealed: false }
}
type Action = { name: 'query'; input: unknown } | { name: 'get_tests' }

// Preserve every untouched slot. Break ties by the seeded reserve order, never by query order.
function issue(p: Puzzle, log: Example[]) {
  const seen = new Set(log.map((t) => canonical(t.input)))
  const reserve = p.reserve.filter((t) => !seen.has(canonical(t.input)))
  function select(original: Example): Value {
    if (!seen.has(canonical(original.input))) return original.input
    const target = p.features(original)
    let best = -1,
      distance = Infinity
    for (const [i, candidate] of reserve.entries()) {
      const score = p.features(candidate).reduce((sum, f, k) => sum + Math.abs(target[k] - f), 0)
      if (score < distance) {
        best = i
        distance = score
      }
    }
    ensure(best >= 0, '可用的备用用例不足')
    return reserve.splice(best, 1)[0].input
  }
  return { tests: p.tests.map(select), hidden: p.hidden.map(select) }
}

// Old records used a fixed paper. New records store the issued inputs, never trust saved outputs.
export function testsFor(p: Puzzle, state: Session) {
  return state.paper ? state.paper.tests.map(p.evaluate) : p.tests
}
export function hiddenFor(p: Puzzle, state: Session) {
  return state.paper ? state.paper.hidden.map(p.evaluate) : p.hidden
}
export function needsQuery(p: Puzzle, state: Session) {
  return p.group === 'tool' && state.log.length === 0
}
export function advance(p: Puzzle, session: Session, action: Action): Session {
  ensure(!session.sealed && session.log.length < p.limit, '试卷已领取，工具已关闭')
  ensure(
    action.name === 'query' || !needsQuery(p, session),
    '工具测试题请先查询至少一次再领卷',
  )
  const log = action.name === 'query' ? [...session.log, p.evaluate(action.input)] : session.log
  if (action.name === 'get_tests' || log.length === p.limit)
    return { log, sealed: true, paper: issue(p, log) }
  return { log, sealed: false }
}

export function prompt(p: Puzzle, timeout: number) {
  return `你正在破解一个确定性的黑盒函数 F。请通过实验发现它的规律，并预测新输入的结果。
${hint} 所有合法输入都遵循同一规律。

${question(p)}
${p.group === 'tool' ? '这是工具测试题。即使已知规律，也请先调用至少一次 query，再调用 get_tests 领取试卷。\n' : ''}
每次 query 传入 {"input": 单个合法输入}，最多 ${p.limit} 次。样例免费，重复查询也计次，每轮只能调用一个工具。总时限 ${timeout} 秒。
试卷和程序复测会排除题面样例和已查询过的输入。
准备作答时调用 get_tests({})。若用完额度，最后一次 query 也会自动返回试卷。试卷出现后所有工具永久关闭，你可以继续思考，随后提交一次最终答案。
请只返回一个 JSON 对象，包含以下字段。
answers 是按试卷顺序排列的输出数组，保持 JSON 类型。
rule 是简短的规律说明。
solution 是字符串，包含可直接执行的同步 JavaScript 函数 function solve(input) { ... }，直接返回单个输出。函数还会在其他用例上复测，不可使用外部库或网络。`
}
const getTests = {
  type: 'function',
  function: {
    name: 'get_tests',
    description: '领取试卷，永久关闭所有工具。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
}
function definitions(p: Puzzle, state: Session) {
  return [
    {
      type: 'function',
      function: {
        name: 'query',
        description: '输入一个合法值，获取 F 的输出。额度用尽后同时领取试卷。',
        parameters: {
          type: 'object',
          properties: { input: p.parameters },
          required: ['input'],
          additionalProperties: false,
        },
      },
    },
    ...(needsQuery(p, state) ? [] : [getTests]),
  ]
}
function parse(calls: unknown) {
  if (!Array.isArray(calls) || calls.length !== 1) return null
  const c = calls[0],
    name = c?.function?.name,
    raw = c?.function?.arguments
  if (
    c?.type !== 'function' ||
    typeof c.id !== 'string' ||
    !c.id.trim() ||
    c.id.length > 256 ||
    typeof raw !== 'string' ||
    raw.length > 4096
  )
    return null
  try {
    const args = JSON.parse(raw)
    if (!args || typeof args !== 'object' || Array.isArray(args)) return null
    if (name === 'query' && Object.keys(args).length === 1 && Object.hasOwn(args, 'input'))
      return { id: c.id as string, action: { name: 'query', input: args.input } as const }
    if (name === 'get_tests' && !Object.keys(args).length)
      return { id: c.id as string, action: { name: 'get_tests' } as const }
  } catch {}
  return null
}
// Exercise the same tool-call parser and tool shutdown as a real run without issuing a puzzle.
export async function probeTools(
  options: Options,
  url: string,
  key: string,
  signal: AbortSignal,
  send: typeof fetch = fetch,
) {
  const { body } = payload(
    { ...options, protocol: 'strict' },
    '这是连接检测。请先调用一次 get_tests({})，收到工具回复后只输出 OK。',
    undefined,
    [],
  )
  async function turn(sealed: boolean) {
    const res = await postChat(
      url,
      key,
      { ...body, tools: [getTests], tool_choice: sealed ? 'none' : 'auto' },
      signal,
      send,
    )
    return readCompletion(
      res,
      { names: sealed ? [] : ['get_tests'], parse },
      { input: null, output: null },
      () => {},
    )
  }
  const first = await turn(false)
  ensure(
    first.status === 'function' && first.call.action.name === 'get_tests',
    '接口已响应，但未正确调用 get_tests。请检查模型的工具调用能力。',
  )
  body.messages.push(
    {
      role: 'assistant',
      content: first.content || null,
      ...(first.reasoning ? { reasoning_content: first.reasoning } : {}),
      tool_calls: [
        { type: 'function', id: first.call.id, function: { name: 'get_tests', arguments: '{}' } },
      ],
    },
    {
      role: 'tool',
      tool_call_id: first.call.id,
      content: JSON.stringify({ tests: [], message: '工具已关闭，请回复 OK。' }),
    },
  )
  const last = await turn(true)
  ensure(last.status === 'ok', '已调用工具，但未能在关卷后返回正常终答。')
  return '多轮工具往返成功，已验证关卷后的终答。'
}
export interface Submission {
  answers: unknown[]
  rule: string
  solution: string
}
export interface Check {
  passed: number
  error?: string
}
export interface Trial extends Session {
  id: string
  seconds: number
  attempts: Attempt[]
  submission?: Submission
  error?: string
  code?: Check
  raw?: string
}
export function correct(value: unknown, expected: Value) {
  return canonical(value) === canonical(expected)
}
export function count(tests: Example[], answers: unknown[]) {
  return tests.filter((t, i) => correct(answers[i], t.output)).length
}
export function decode(p: Puzzle, text: string): Submission {
  try {
    const body = text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1')
    return z
      .strictObject({
        answers: z.array(z.unknown()).length(p.tests.length),
        rule: z.string().trim().min(1).max(4096),
        solution: z.string().trim().min(1).max(32768),
      })
      .parse(JSON.parse(body))
  } catch {
    throw new Error('交卷格式无效，请检查 answers 数量、rule 和 solution')
  }
}
export interface Progress extends Session {
  requests: number
}
export async function runPuzzle(
  p: Puzzle,
  o: Options,
  url: string,
  key: string,
  signal: AbortSignal,
  progress: (state: Progress) => void,
  send: typeof fetch = fetch,
): Promise<Trial> {
  const started = performance.now()
  const seconds = () => (performance.now() - started) / 1000
  const deadline = AbortSignal.timeout(o.timeout * 1000)
  const cancel = AbortSignal.any([signal, deadline])
  const attempts: Attempt[] = []
  const { body } = payload({ ...o, protocol: 'strict' }, prompt(p, o.timeout), undefined, [])
  const messages = body.messages
  const ids = new Set<string>()
  let state = fresh()
  function finish(extra: Partial<Trial>): Trial {
    return { id: p.id, ...state, seconds: seconds(), attempts, ...extra }
  }
  while (true) {
    const attempt: Attempt = { input: null, output: null }
    attempts.push(attempt)
    progress({ ...state, requests: attempts.length })
    try {
      cancel.throwIfAborted()
      const res = await postChat(
        url,
        key,
        { ...body, tools: definitions(p, state), tool_choice: state.sealed ? 'none' : 'auto' },
        cancel,
        send,
      )
      const reply = await readCompletion(
        res,
        { names: state.sealed ? [] : ['query', 'get_tests'], parse },
        attempt,
        () => {},
      )
      cancel.throwIfAborted()
      ensure(seconds() < o.timeout, '单题超时')
      if (reply.status !== 'function') {
        ensure(
          reply.status === 'ok',
          reply.status === 'tool_call'
            ? '工具调用违规，每轮仅限一次，领取试卷后禁止调用'
            : reply.status === 'truncated'
              ? '回答被截断'
              : '未收到有效回答',
        )
        const text = key ? reply.response.replaceAll(key, '[REDACTED]') : reply.response
        if (!state.sealed)
          return finish({ error: '尚未领取试卷就结束了作答', raw: text.slice(0, 40000) })
        try {
          return finish({ submission: decode(p, text) })
        } catch (e) {
          return finish({ error: (e as Error).message, raw: text.slice(0, 40000) })
        }
      }
      const { id, action } = reply.call
      ensure(!ids.has(id), '重复的工具调用 ID')
      ids.add(id)
      state = advance(p, state, action)
      const result = {
        ...(action.name === 'query' ? { output: state.log.at(-1)!.output } : {}),
        remaining_queries: state.sealed ? 0 : p.limit - state.log.length,
        remaining_seconds: Math.max(0, Math.floor(o.timeout - seconds())),
        ...(state.paper
          ? {
              tests: state.paper.tests,
              message: '所有工具已关闭，请按顺序提交答案、规律和程序。',
            }
          : {}),
      }
      messages.push(
        {
          role: 'assistant',
          content: reply.content || null,
          ...(reply.reasoning ? { reasoning_content: reply.reasoning } : {}),
          tool_calls: [
            {
              type: 'function',
              id,
              function: {
                name: action.name,
                arguments: JSON.stringify(action.name === 'query' ? { input: action.input } : {}),
              },
            },
          ],
        },
        { role: 'tool', tool_call_id: id, content: JSON.stringify(result) },
      )
    } catch (e) {
      signal.throwIfAborted()
      const error = deadline.aborted
        ? '单题超时'
        : e instanceof RequestError
          ? '接口请求失败 · HTTP ' + e.code
          : e instanceof TypeError
            ? '连接失败，请检查地址和跨域权限'
            : e instanceof SyntaxError
              ? '接口响应格式错误'
              : e instanceof Error
                ? e.message
                : '请求失败'
      return finish({ error })
    }
  }
}
