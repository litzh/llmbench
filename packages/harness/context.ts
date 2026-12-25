import { ensure } from '@llmbench/common'
import type { ChatExchange, ModelConfig, ModelTurn, Options, ToolDefinition } from '@llmbench/model'
import { injectedContent } from './context/injection.ts'
import { artifact, readProtocol } from './context/protocol.ts'
import type {
  AgentHistory,
  ContextSnapshot,
  HarnessCaseRun,
  HarnessRunRecord,
  JsSandboxExecutor,
  ManualDecision,
  ManualView,
  ResolvedContext,
  TaskContent,
} from './types.ts'

export interface HarnessRunHost {
  /** Hosts with durable submission storage can grade after the final case write. */
  deferGrading?: boolean
  mode: HarnessRunRecord['mode']
  systemPrompt?: string
  chat?: { history: AgentHistory[]; summary?: string }
  onTextDelta?: (text: string) => void
  onDelta?: (text: string) => void
  manual?: (view: ManualView, signal: AbortSignal) => Promise<ManualDecision>
  /** Only generation and transport are required. Older hosts may include scheduling and pricing. */
  options: ModelConfig & Partial<Options>
  baseUrl?: string
  apiKey?: string
  sandbox: JsSandboxExecutor
  signal: AbortSignal
  send?: typeof fetch
  /** Reserve a transport slot per live model turn. Release after reading the full response. */
  acquireRequest?: (signal: AbortSignal) => Promise<() => void>
  clock?: { now: () => number }
  supportsImages?: boolean
  supportsTools?: boolean
  onCaseUpdate?: (caseRun: HarnessCaseRun) => void | Promise<void>
}

export function resolveContext(c: HarnessCaseRun, snapshot: ContextSnapshot): ResolvedContext {
  const chat = snapshot.chat?.refs.map((ref) => artifact<ChatExchange>(c, ref))
  const content = snapshot.materialRefs.map((ref) => artifact<TaskContent>(c, ref))
  const tools = snapshot.toolRefs.map((ref) => artifact<ToolDefinition>(c, ref))
  const memory = snapshot.memoryRef ? artifact(c, snapshot.memoryRef) : undefined
  const history: ModelTurn[] = snapshot.includedTurns.map((index) => {
    const turn = c.turns.find((t) => t.index === index)
    ensure(turn, '运行记录缺少上下文历史')
    return {
      content: turn.content,
      reasoning: turn.reasoning,
      calls: turn.toolCalls.map(({ id, name, arguments: args, output }) => ({
        call: { id, name, arguments: args },
        result: output,
      })),
    }
  })
  const protocol = snapshot.protocolRef
    ? readProtocol(
        c,
        snapshot.protocolRef,
        [...content, ...injectedContent(memory, snapshot.summary)],
        chat,
      )
    : undefined
  return { snapshot, content, tools, memory, history, protocol, ...(chat ? { chat } : {}) }
}
