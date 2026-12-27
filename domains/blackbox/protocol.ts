import {
  buildTurnRequest,
  requestTurn,
  RequestError,
  type Turn,
  type Options,
} from '@llmbench/model'
import { ensure } from '@llmbench/common'
import type { Puzzle } from 'blackbox/puzzles'
import type { Progress, Trial } from 'blackbox/protocol'
import { getTests, parseToolCall, runSession } from 'blackbox/runner'

export * from 'blackbox/protocol'

// Exercise the same tool-call parser and tool shutdown as a real run without issuing a puzzle.
export async function probeTools(
  options: Options,
  url: string,
  key: string,
  signal: AbortSignal,
  send: typeof fetch = fetch,
) {
  const probePrompt = '这是连接检测。请先调用一次 get_tests({})，收到工具回复后只输出 OK。'
  const turns: Turn[] = []
  async function turn(sealed: boolean) {
    const prepared = buildTurnRequest(options, probePrompt, undefined, turns, [getTests], !sealed)
    return requestTurn(
      url,
      key,
      prepared,
      { names: sealed ? [] : ['get_tests'], parse: parseToolCall },
      signal,
      { input: null, output: null },
      () => {},
      send,
    )
  }
  const first = await turn(false)
  ensure(
    first.status === 'function' && first.call.action.name === 'get_tests',
    '接口已响应，但未正确调用 get_tests。请检查模型的工具调用能力。',
  )
  turns.push({
    call: first.rawCall,
    result: { tests: [], message: '工具已关闭，请回复 OK。' },
    reasoning: first.reasoning,
    content: first.content,
    raw: first.raw,
  })
  const last = await turn(true)
  ensure(last.status === 'ok', '已调用工具，但未能在关卷后返回正常终答。')
  return '多轮工具往返成功，已验证关卷后的终答。'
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
  // The game owns the session and validates every decision. Provider-specific
  // history stays here, including signed reasoning and the raw tool call.
  const turns: Turn[] = []
  return runSession({
    puzzle: p,
    timeout: o.timeout,
    signal,
    onProgress: progress,
    async decide(view, cancel, attempt) {
      if (view.result) turns.at(-1)!.result = view.result
      try {
        const prepared = buildTurnRequest(
          o,
          view.prompt,
          undefined,
          turns,
          view.tools,
          !view.sealed,
        )
        const reply = await requestTurn(
          url,
          key,
          prepared,
          { names: view.sealed ? [] : ['query', 'get_tests'], parse: parseToolCall },
          cancel,
          attempt,
          () => {},
          send,
        )
        if (reply.status === 'function') {
          turns.push({
            call: reply.rawCall,
            result: undefined,
            reasoning: reply.reasoning,
            content: reply.content,
            raw: reply.raw,
          })
          return { ...reply.call.action, id: reply.call.id }
        }
        ensure(
          reply.status === 'ok',
          reply.status === 'tool_call'
            ? '工具调用违规，每轮仅限一次，领取试卷后禁止调用'
            : reply.status === 'truncated'
              ? '回答被截断'
              : '未收到有效回答',
        )
        return {
          name: 'submit',
          text: key ? reply.response.replaceAll(key, '[REDACTED]') : reply.response,
        }
      } catch (e) {
        if (e instanceof RequestError) throw Error('接口请求失败 · HTTP ' + e.code)
        if (e instanceof TypeError) throw Error('连接失败，请检查地址和跨域权限')
        if (e instanceof SyntaxError) throw Error('接口响应格式错误')
        throw e
      }
    },
  })
}
