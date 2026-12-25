import {
  buildHarnessRequest,
  requestHarnessTurn,
  RequestError,
  type HarnessReply,
  type HarnessTurn,
  type ToolDefinition,
} from '../chat.ts'
import { endpoint, ensure, type Attempt, type Options } from '../types.ts'
import { Stop } from './budget.ts'
import { permissions, type Runtime } from './tools.ts'
import type {
  DemoScriptStep,
  HarnessCaseRun,
  JsSandboxExecutor,
  TaskContent,
  TaskSession,
} from './types.ts'

export interface HarnessRunHost {
  mode: 'live' | 'demo'
  options: Options
  baseUrl?: string
  apiKey?: string
  sandbox: JsSandboxExecutor
  signal: AbortSignal
  send?: typeof fetch
  clock?: { now: () => number }
  supportsImages?: boolean
  onCaseUpdate?: (caseRun: HarnessCaseRun) => void | Promise<void>
}

export function taskContent(session: TaskSession, host: HarnessRunHost) {
  const content: TaskContent[] = [...session.input.content]
  for (const asset of session.input.assets ?? []) {
    if (asset.model)
      content.push({ type: 'json', value: { name: asset.name, content: asset.content } })
  }
  content.push(...(session.phase.material ?? []))
  ensure(content.length, '题面内容为空')
  if (content.some((c) => c.type === 'image'))
    ensure(host.supportsImages !== false, '该任务需要支持图片输入的模型')
  return content
}

function instructions(rt: Runtime, tools: ToolDefinition[]) {
  const { budget, config } = rt
  const { caps, phase, mode } = permissions(rt)
  const lines = [
    `当前题目阶段为 ${phase.id}。`,
    {
      auto: '请通过 submit 的 answer 字段交卷，或在无工具调用的最终回复中直接给出答案。',
      tool: '只能通过 submit 的 answer 字段交卷。纯文本回复将视为未交卷。',
      text: '请在无工具调用的最终回复中直接给出答案。',
      none: '本阶段尚不能交卷。请使用题目工具进入作答阶段。',
    }[mode],
  ]
  if (tools.length)
    lines.push(
      `每轮最多调用 ${budget.limits.maxToolCallsPerTurn} 个工具，按返回顺序依次执行。伴随工具调用的文本不会交卷。`,
    )
  if (tools.some((t) => t.name === 'run_js')) {
    const api = ['console.log']
    if (caps.memory) api.push('memo.get/set/delete/has/keys/all')
    if (caps.facts) api.push('只读 FACTS')
    if (caps.workspace) api.push('fs.list/read/write/patch/delete、只读初始快照 FILES')
    if (rt.assets) api.push(`只读 ASSETS，键名 ${JSON.stringify(Object.keys(rt.assets))}`)
    lines.push(`每次调用创建全新的 QuickJS 环境，提供 ${api.join('、')}。脚本成功时才保存写入。`)
  }
  if (config.context.budgetFeedback === 'automatic') {
    lines.push(
      `剩余预算（轮数不含当前请求）${JSON.stringify({ ...budget.feedback(), ...(caps.javascript ? { remainingJsCalls: budget.jsLeft } : {}) })}`,
    )
  }
  if (budget.finalTurn) lines.push('本轮仅可交卷，请现在提交最终答案。')
  return lines.join('\n')
}

function demoReply(rt: Runtime, step: DemoScriptStep | undefined): HarnessReply {
  if (!step) throw new Stop('demo_exhausted', '演示步骤已耗尽，尚未交卷')
  const { answer, reasoning, content } = step
  const text = permissions(rt).mode === 'text'
  const calls =
    answer !== undefined && !text ? [{ name: 'submit', arguments: { answer } }] : step.calls
  if (calls?.length)
    return {
      status: 'tool_calls',
      reasoning,
      content: content ?? '',
      calls: calls.map((call, i) => ({
        id: `demo-${rt.budget.usage.turns}-${i}`,
        name: call.name,
        arguments: JSON.stringify(call.arguments),
      })),
    }
  const response =
    answer === undefined
      ? step.finalResponse
      : typeof answer === 'string'
        ? answer
        : JSON.stringify(answer)
  if (!response) throw new Stop('protocol_error', '演示回复为空')
  return { status: 'ok', reasoning, response }
}

export async function requestDecision(
  rt: Runtime,
  host: HarnessRunHost,
  tools: ToolDefinition[],
  history: HarnessTurn[],
  attempt: Attempt,
  script?: DemoScriptStep[],
) {
  const { budget } = rt
  if (host.mode === 'demo') return demoReply(rt, script?.[budget.usage.turns - 1])
  const url = endpoint(host.baseUrl ?? '', host.options.api, host.options.model)
  const request = buildHarnessRequest(
    host.options,
    instructions(rt, tools),
    taskContent(rt.session, host),
    undefined,
    history,
    tools,
    tools.length > 0,
  )
  budget.guard()
  const start = budget.elapsedMs
  const timeout = Math.min(budget.remainingMs, host.options.timeout * 1000)
  const signal = AbortSignal.any([budget.signal, AbortSignal.timeout(timeout)])
  try {
    const reply = await budget.wait(
      requestHarnessTurn(
        url,
        host.apiKey ?? '',
        request,
        tools.map((t) => t.name),
        budget.limits.maxToolCallsPerTurn,
        signal,
        attempt,
        () => {},
        host.send ?? fetch,
      ),
      signal,
    )
    if (budget.elapsedMs - start >= timeout) throw new Stop('request_timeout', '模型请求超时')
    return reply
  } catch (e) {
    budget.guard()
    if (e instanceof Stop) throw e
    if (signal.aborted) throw new Stop('request_timeout', '模型请求超时')
    throw new Stop(
      'request_error',
      e instanceof RequestError ? e.message : '模型请求失败，请检查网络和服务配置',
    )
  }
}
