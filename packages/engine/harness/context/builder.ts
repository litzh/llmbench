import { buildHarnessRequest, type ToolDefinition } from '../../chat.ts'
import { ensure } from '../../types.ts'
import type { HarnessRunHost } from '../context.ts'
import { byteLength } from '../memory.ts'
import { permissions, type Runtime } from '../tools.ts'
import type { ContextSnapshot, TaskContent, TaskSession } from '../types.ts'
import { injectedContent, injectMemory } from './injection.ts'
import { measureContent, textBytes } from './measure.ts'
import { recordProtocol } from './protocol.ts'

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
  if (tools.some((t) => t.name === 'context_compact')) {
    lines.push('上下文操作在整批工具执行后生效，每批限一次。摘要替换旧摘要，已清除的对话无法恢复。')
  }
  if (config.context.budgetFeedback === 'automatic') {
    lines.push(
      `剩余预算（轮数不含当前请求）${JSON.stringify({ ...budget.feedback(), ...(caps.javascript ? { remainingJsCalls: budget.jsLeft } : {}) })}`,
    )
  }
  if (budget.finalTurn) lines.push('本轮仅可交卷，请现在提交最终答案。')
  return lines.join('\n')
}

// Build once for all drivers. The recorded selection and the encoded request always
// describe the same decision, including when a request fails before a response.
export function buildContext(rt: Runtime, host: HarnessRunHost, tools: ToolDefinition[]) {
  const { config, session, conversation, trace } = rt
  const { caps, phase } = permissions(rt)
  const systemPrompt = instructions(rt, tools)
  const content = taskContent(session, host)
  const memory = caps.memory ? injectMemory(rt.stores.memory, config.context) : undefined
  const summary = caps.contextControl ? conversation.summary : undefined
  const injected = injectedContent(memory, summary)
  const material = measureContent(content)
  const sections = [
    { name: '系统提示', bytes: textBytes(systemPrompt) },
    { name: '题面与阶段材料', bytes: material.bytes },
    { name: '记忆与摘要', bytes: measureContent(injected).bytes },
    { name: '工具定义', bytes: tools.length ? byteLength(tools) : 0 },
  ]
  const fixedBytes = sections.reduce((sum, part) => sum + part.bytes, 0)
  const { history, bytes, ...selection } = conversation.select(config.context, fixedBytes)
  sections.push({ name: '历史交互', bytes })
  const snapshot: ContextSnapshot = {
    source: host.mode,
    strategy: config.context.strategy,
    paperId: phase.paperId,
    systemPrompt,
    materialRefs: content.map((part) => trace.put(part)),
    toolRefs: tools.map((tool) => trace.put(tool)),
    ...selection,
    summary,
    memoryRef: memory === undefined ? undefined : trace.put(memory),
    inputBytes: fixedBytes + bytes,
    maxInputBytes: config.context.maxInputBytes,
    imageCount: material.imageCount,
    imageBytes: material.imageBytes,
    requestBytes: 0,
    sections,
  }
  if (snapshot.maxInputBytes && snapshot.inputBytes > snapshot.maxInputBytes) return { snapshot }
  const request = buildHarnessRequest(
    host.options,
    systemPrompt,
    [...content, ...injected],
    undefined,
    history,
    tools,
    tools.length > 0,
  )
  snapshot.requestBytes = byteLength(request.body)
  snapshot.protocolRef = recordProtocol(trace, request)
  return { snapshot, request }
}
