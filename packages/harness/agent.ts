import { z } from 'zod'
import { ensure, sha } from '@llmbench/common'
import { endpoint, modelFingerprint, optionsSchema, type ModelConfig } from '@llmbench/model'
import {
  computeHarnessFingerprint,
  harnessConfigSchema,
  manifestForConfig,
  presetForTier,
} from './config.ts'
import type { HarnessRunHost } from './context.ts'
import { computeCaseHash } from './records.ts'
import { runAgentTurn } from './runner.ts'
import {
  HARNESS_ENGINE_VERSION,
  type AgentHistory,
  type AgentSession,
  type HarnessConfig,
  type HarnessRunRecord,
  type TaskContent,
  type VfsFile,
} from './types.ts'

export interface AgentSessionOptions {
  name?: string
  systemPrompt?: string
  config?: HarnessConfig
  options?: HarnessRunHost['options']
  baseUrl?: string
  initialFiles?: Record<string, VfsFile>
}

export interface AgentInput {
  content: TaskContent[]
  config?: HarnessConfig
  systemPrompt?: string
}

export interface AgentHost extends Omit<HarnessRunHost, 'mode' | 'chat'> {
  mode?: 'live'
  onRunUpdate?: (session: AgentSession) => void | Promise<void>
}

export const agentInputSchema = z
  .array(
    z.discriminatedUnion('type', [
      z.strictObject({ type: z.literal('text'), text: z.string() }),
      z.strictObject({ type: z.literal('json'), value: z.json() }),
      z.strictObject({
        type: z.literal('image'),
        data: z.string().min(1),
        mimeType: z.string().min(1),
      }),
    ]),
  )
  .min(1)
  .refine(
    (items) => items.some((item) => item.type !== 'text' || item.text.trim().length > 0),
    '消息不能为空',
  )

async function sessionSettings(config: HarnessConfig, options?: ModelConfig, baseUrl?: string) {
  const api = options?.api ?? 'openai-chat'
  const model = options?.model.trim() ?? ''
  const endpointHash = baseUrl?.trim() && model ? await sha(endpoint(baseUrl, api, model)) : ''
  return {
    config,
    manifest: manifestForConfig(config),
    budgets: config.limits,
    harnessFingerprint: await computeHarnessFingerprint(config),
    api,
    model,
    effort: options?.effort ?? '',
    endpointHash,
    modelFingerprint:
      options && endpointHash ? await modelFingerprint(endpointHash, options) : undefined,
  }
}

/** A connection is needed only when sending. No credential or endpoint URL enters a session. */
export async function createAgentSession(input: AgentSessionOptions = {}): Promise<AgentSession> {
  const now = Date.now()
  const config = harnessConfigSchema.parse(input.config ?? presetForTier('L4'))
  return {
    version: HARNESS_ENGINE_VERSION,
    kind: 'harness',
    id: crypto.randomUUID(),
    mode: 'live',
    name: input.name?.trim() || '新对话',
    created: now,
    updated: now,
    state: 'paused',
    scenarioId: 'agent',
    scenarioTitle: '普通对话',
    scenarioHash: '',
    cases: [],
    chat: {
      messages: [],
      retained: [],
      systemPrompt: input.systemPrompt ?? '',
      ...(input.initialFiles ? { initialFiles: structuredClone(input.initialFiles) } : {}),
    },
    score: 0,
    maxScore: 0,
    passedCases: 0,
    ...(await sessionSettings(config, input.options, input.baseUrl)),
  }
}

export function isAgentSession(record: HarnessRunRecord): record is AgentSession {
  return record.mode === 'live' && !!record.chat && !!record.config
}

function historyOf(session: AgentSession): AgentHistory[] {
  const { messages, retained } = session.chat
  ensure(messages.length === session.cases.length, '对话记录与消息数量不一致')
  const ids = new Set(retained)
  const history: AgentHistory[] = []
  for (const [index, caseRun] of session.cases.entries()) {
    const message = messages[index]
    ensure(message.caseId === caseRun.caseId, '对话消息顺序不一致')
    if (
      ids.has(caseRun.caseId) &&
      caseRun.state === 'completed' &&
      caseRun.finalText !== undefined
    ) {
      history.push({ content: message.content, caseRun })
    }
  }
  return history
}

const inFlight = new Set<string>()

/** Advance one exchange using only serializable session state and the current live connection. */
export async function sendAgentMessage(
  session: HarnessRunRecord,
  input: AgentInput,
  host: AgentHost,
): Promise<AgentSession> {
  ensure(
    isAgentSession(session) && session.version === HARNESS_ENGINE_VERSION,
    '请选择当前版本的普通对话',
  )
  ensure(!inFlight.has(session.id), '当前对话仍有消息正在执行')
  inFlight.add(session.id)
  try {
    const current = structuredClone(session)
    const config = harnessConfigSchema.parse(input.config ?? current.config)
    const options = optionsSchema.parse(host.options)
    const content = agentInputSchema.parse(input.content)
    const systemPrompt = input.systemPrompt ?? host.systemPrompt ?? current.chat.systemPrompt
    const key = host.apiKey
    if (key) {
      const fields = [
        current.name,
        systemPrompt,
        options.model,
        options.effort,
        ...config.context.pinnedKeys,
        ...Object.keys(config.limits.toolLimits ?? {}),
        ...content.map((item) =>
          item.type === 'text' ? item.text : item.type === 'json' ? JSON.stringify(item.value) : '',
        ),
      ]
      ensure(
        !fields.some((field) => field.includes(key)),
        '请从消息、标题和公开设置中移除当前 API Key',
      )
    }
    const history = historyOf(current)
    const previous = current.cases.at(-1)
    if (previous?.state === 'running') {
      // A page reload can leave an interrupted exchange. Keep the last committed
      // environment without automatically repeating a possibly billable request.
      previous.state = 'aborted'
      previous.termination = 'aborted'
      previous.error = '上次请求已中断，保留最后保存的环境'
      previous.finishedAt = current.updated
      previous.contentHash = await computeCaseHash(previous)
    }
    Object.assign(current, await sessionSettings(config, options, host.baseUrl))
    const caseId = crypto.randomUUID()
    const text = content.find((item) => item.type === 'text')?.text.trim()
    const title = text
      ? Array.from(text.replace(/\s+/g, ' ')).slice(0, 60).join('')
      : '消息 ' + (current.cases.length + 1)
    if (!current.cases.length && current.name === '新对话') current.name = title
    current.chat.systemPrompt = systemPrompt
    const index = current.cases.length
    current.chat.messages.push({
      caseId,
      content,
      options,
      config,
      systemPrompt,
      endpointHash: current.endpointHash,
    })
    await runAgentTurn(
      {
        caseId,
        title,
        content,
        previous: previous ?? { memory: {}, vfs: current.chat.initialFiles ?? {} },
        onHistory(retained, summary) {
          current.chat.retained = [...retained]
          current.chat.summary = summary
        },
      },
      config,
      {
        ...host,
        mode: 'live',
        options,
        systemPrompt,
        chat: { history, summary: current.chat.summary },
        async onCaseUpdate(c) {
          current.cases[index] = c
          current.updated = Date.now()
          current.state = c.state === 'timeout' ? 'failed' : c.state
          if (c.state === 'completed') current.chat.retained.push(c.caseId)
          // The first save is awaited by the runner before any model request.
          await host.onRunUpdate?.(structuredClone(current))
          await host.onCaseUpdate?.(structuredClone(c))
        },
      },
    )
    return current
  } finally {
    inFlight.delete(session.id)
  }
}
