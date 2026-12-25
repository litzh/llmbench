import type { HarnessTurn, ToolDefinition } from '../chat.ts'
import { ensure, type Options } from '../types.ts'
import { injectedContent } from './context/injection.ts'
import { artifact, readProtocol } from './context/protocol.ts'
import type {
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
  mode: HarnessRunRecord['mode']
  manual?: (view: ManualView, signal: AbortSignal) => Promise<ManualDecision>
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

export function resolveContext(c: HarnessCaseRun, snapshot: ContextSnapshot): ResolvedContext {
  const content = snapshot.materialRefs.map((ref) => artifact<TaskContent>(c, ref))
  const tools = snapshot.toolRefs.map((ref) => artifact<ToolDefinition>(c, ref))
  const memory = snapshot.memoryRef ? artifact(c, snapshot.memoryRef) : undefined
  const history: HarnessTurn[] = snapshot.includedTurns.map((index) => {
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
    ? readProtocol(c, snapshot.protocolRef, [
        ...content,
        ...injectedContent(memory, snapshot.summary),
      ])
    : undefined
  return { snapshot, content, tools, memory, history, protocol }
}
