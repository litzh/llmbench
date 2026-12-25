import { harnessInput, type PreparedRequest } from '../../chat.ts'
import { ensure, type ApiProtocol } from '../../types.ts'
import type { TraceStore } from '../trace/index.ts'
import type { HarnessCaseRun, TaskContent } from '../types.ts'

interface WireView {
  api: ApiProtocol
  field: 'messages' | 'input' | 'contents'
  header: Record<string, unknown>
  tools?: string
  rows: (string | null)[]
  user: Record<string, unknown>
}

// These provider-specific replay fields stay in the running conversation only.
const privateFields = new Set([
  'signature',
  'thoughtSignature',
  'thought_signature',
  'encrypted_content',
  'encryptedContent',
])
function publicRow(row: unknown) {
  return JSON.parse(
    JSON.stringify(row, (name, value) => {
      if (privateFields.has(name)) return '[REDACTED]'
      if (value?.type === 'redacted_thinking')
        return { type: 'redacted_thinking', data: '[REDACTED]' }
      return value
    }),
  )
}

export function artifact<T>(c: HarnessCaseRun, ref: string): T {
  ensure(c.artifacts && Object.hasOwn(c.artifacts, ref), '运行记录缺少上下文素材')
  return c.artifacts[ref] as T
}

// Keep each encoded history message once, including wire IDs and result envelopes.
// The first user message is backed by the original typed materials, so large images
// are not copied a second time, even if the injected memory changes every turn.
export function recordProtocol(store: TraceStore, { api, body }: PreparedRequest) {
  const field = api === 'gemini' ? 'contents' : api === 'openai-responses' ? 'input' : 'messages'
  const { [field]: messages, tools, ...header } = body
  const userIndex = messages[0]?.role === 'system' ? 1 : 0
  const { [api === 'gemini' ? 'parts' : 'content']: _input, ...user } = messages[userIndex]
  const view: WireView = {
    api,
    field,
    header,
    user,
    ...(tools ? { tools: store.put(tools) } : {}),
    rows: messages.map((message: unknown, i: number) =>
      i === userIndex ? null : store.put(publicRow(message)),
    ),
  }
  return store.put(view)
}

export function readProtocol(c: HarnessCaseRun, ref: string, content: TaskContent[]) {
  const { api, header, tools, field, rows, user } = artifact<WireView>(c, ref)
  const messages = rows.map((row) =>
    row === null
      ? { ...user, [api === 'gemini' ? 'parts' : 'content']: harnessInput(api, content) }
      : artifact(c, row),
  )
  return { ...header, [field]: messages, ...(tools ? { tools: artifact(c, tools) } : {}) }
}
