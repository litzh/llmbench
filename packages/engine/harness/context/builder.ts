import { buildHarnessRequest, type ToolDefinition } from '../../chat.ts'
import { ensure } from '../../types.ts'
import type { HarnessRunHost } from '../context.ts'
import { byteLength } from '../memory.ts'
import { permissions, type Runtime } from '../tools.ts'
import type { ContextSnapshot, TaskContent, TaskSession } from '../types.ts'
import { injectedContent, injectMemory } from './injection.ts'
import { measureContent, textBytes } from './measure.ts'
import { recordProtocol } from './protocol.ts'

export function taskContent(session: Pick<TaskSession, 'input' | 'phase'>, host: HarnessRunHost) {
  const content: TaskContent[] = [...session.input.content]
  for (const asset of session.input.assets ?? []) {
    if (asset.model)
      content.push({ type: 'json', value: { name: asset.name, content: asset.content } })
  }
  content.push(...(session.phase.material ?? []))
  ensure(content.length, host.chat ? '用户消息为空' : '题面内容为空')
  if (content.some((c) => c.type === 'image'))
    ensure(
      host.supportsImages !== false,
      host.chat ? '该消息需要支持图片输入的模型' : '该任务需要支持图片输入的模型',
    )
  return content
}

function instructions(rt: Runtime, host: HarnessRunHost, tools: ToolDefinition[]) {
  const { budget, config } = rt
  const { caps, phase, mode } = permissions(rt)
  const lines: string[] = []
  const system = host.systemPrompt?.trim()
  if (system) lines.push(host.apiKey ? system.replaceAll(host.apiKey, '[REDACTED]') : system)
  if (!host.chat)
    lines.push(
      `当前题目阶段为 ${phase.id}。`,
      {
        auto: '请通过 submit 的 answer 字段交卷，或在无工具调用的最终回复中直接给出答案。',
        tool: '只能通过 submit 的 answer 字段交卷。纯文本回复将视为未交卷。',
        text: '请在无工具调用的最终回复中直接给出答案。',
        none: '本阶段尚不能交卷。请使用题目工具进入作答阶段。',
      }[mode],
    )
  if (tools.length)
    lines.push(
      `每轮最多调用 ${budget.limits.maxToolCallsPerTurn} 个工具，按返回顺序依次执行。` +
        (host.chat ? '' : '伴随工具调用的文本不会交卷。'),
    )
  if (tools.some((t) => t.name === 'run_js')) {
    const api = ['console.log']
    if (caps.memory) api.push('memo.get/set/delete/has/keys/all')
    if (caps.facts) api.push('只读 FACTS')
    if (caps.workspace) api.push('fs.list/read/write/patch/delete、只读初始快照 FILES')
    if (rt.assets) api.push(`只读 ASSETS，键名 ${JSON.stringify(Object.keys(rt.assets))}`)
    lines.push(`每次调用创建全新的 QuickJS 环境，提供 ${api.join('、')}。脚本成功时才保存写入。`)
  }
  if (tools.some((t) => t.name === 'context_compact')) {
    lines.push('上下文操作在整批工具执行后生效，每批限一次。摘要替换旧摘要，已清除的对话无法恢复。')
  }
  if (config.context.budgetFeedback === 'automatic') {
    lines.push(
      `剩余预算（轮数不含当前请求）${JSON.stringify({ ...budget.feedback(), ...(caps.javascript ? { remainingJsCalls: budget.jsLeft } : {}) })}`,
    )
  }
  if (budget.finalTurn)
    lines.push(
      host.chat ? '本轮请直接回复，不能再调用工具。' : '本轮仅可交卷，请现在提交最终答案。',
    )
  return lines.join('\n')
}

// Build once for all drivers. The recorded selection and the encoded request always
// describe the same decision, including when a request fails before a response.
export function buildContext(rt: Runtime, host: HarnessRunHost, tools: ToolDefinition[]) {
  const { config, session, conversation, trace } = rt
  const { caps, phase } = permissions(rt)
  if (host.chat) conversation.restore(host.chat.history, host.options.api, host.chat.summary)
  const systemPrompt = instructions(rt, host, tools)
  const content = taskContent(session, host)
  const memory = caps.memory ? injectMemory(rt.stores.memory, config.context) : undefined
  const summary = caps.contextControl ? conversation.summary : undefined
  const injected = injectedContent(memory, summary)
  const material = measureContent(content)
  const sections = [
    { name: '系统提示', bytes: textBytes(systemPrompt) },
    { name: host.chat ? '当前用户消息' : '题面与阶段材料', bytes: material.bytes },
    { name: '记忆与摘要', bytes: measureContent(injected).bytes },
    { name: '工具定义', bytes: tools.length ? byteLength(tools) : 0 },
  ]
  const fixedBytes = sections.reduce((sum, part) => sum + part.bytes, 0)
  const { history, bytes, previous, excludedChat, chatBytes, ...selection } = conversation.select(
    config.context,
    fixedBytes,
  )
  const exchanges = previous.map((entry) => entry.exchange)
  if (host.chat) sections.push({ name: '前序对话', bytes: chatBytes })
  sections.push({ name: '历史交互', bytes })
  const snapshot: ContextSnapshot = {
    ...(host.chat
      ? {
          chat: {
            included: previous.map((entry) => entry.caseId),
            excluded: excludedChat,
            refs: exchanges.map((exchange) => trace.put(exchange)),
          },
        }
      : {}),
    source: host.mode,
    strategy: config.context.strategy,
    paperId: phase.paperId,
    systemPrompt,
    materialRefs: content.map((part) => trace.put(part)),
    toolRefs: tools.map((tool) => trace.put(tool)),
    ...selection,
    summary,
    memoryRef: memory === undefined ? undefined : trace.put(memory),
    inputBytes: fixedBytes + bytes + chatBytes,
    maxInputBytes: config.context.maxInputBytes,
    imageCount: material.imageCount + previous.reduce((n, entry) => n + entry.imageCount, 0),
    imageBytes: material.imageBytes + previous.reduce((n, entry) => n + entry.imageBytes, 0),
    requestBytes: 0,
    sections,
  }
  if (snapshot.imageCount)
    ensure(host.supportsImages !== false, '该对话历史包含图片，请选择支持图片输入的模型')
  if (snapshot.maxInputBytes && snapshot.inputBytes > snapshot.maxInputBytes) return { snapshot }
  const request = buildHarnessRequest(
    host.options,
    systemPrompt,
    [...content, ...injected],
    undefined,
    history,
    tools,
    tools.length > 0,
    exchanges,
  )
  snapshot.requestBytes = byteLength(request.body)
  snapshot.protocolRef = recordProtocol(trace, request)
  return { snapshot, request }
}
