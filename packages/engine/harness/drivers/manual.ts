import { z } from 'zod'
import type { HarnessReply } from '../../chat.ts'
import { Stop } from '../budget.ts'
import { resolveContext, type HarnessRunHost } from '../context.ts'
import { snapshot } from '../environment.ts'
import { permissions, type Runtime } from '../tools.ts'
import type { ManualView, TurnTrace } from '../types.ts'

export const manualDecisionSchema = z.union([
  z.strictObject({ text: z.string().refine((text) => text.trim().length > 0) }),
  z.strictObject({
    calls: z
      .array(
        z.strictObject({
          name: z.string().min(1),
          arguments: z.record(z.string(), z.unknown()),
        }),
      )
      .min(1),
  }),
])

export async function manualReply(
  rt: Runtime,
  host: HarnessRunHost,
  turn: TurnTrace,
): Promise<HarnessReply> {
  const { budget, result, session } = rt
  const view: ManualView = {
    caseId: result.caseId,
    title: result.title,
    turn: turn.index,
    phase: session.phase.id,
    mode: permissions(rt).mode,
    maxCalls: budget.limits.maxToolCallsPerTurn,
    budget: budget.snapshot(),
    context: structuredClone(resolveContext(result, turn.context!)),
    environment: snapshot(rt.stores, rt.facts),
  }
  const raw = await budget.waitForInput(
    () => host.manual!(view, budget.signal),
    (ms) => {
      turn.manualWaitMs = ms
    },
  )
  const parsed = manualDecisionSchema.safeParse(raw)
  if (!parsed.success) throw new Stop('protocol_error', '请填写最终文本或一个有序调用批次')
  if ('text' in parsed.data) return { status: 'ok', response: parsed.data.text }
  return {
    status: 'tool_calls',
    content: '',
    reasoning: '',
    calls: parsed.data.calls.map((call, i) => ({
      id: `manual-${turn.index}-${i}`,
      name: call.name,
      arguments: JSON.stringify(call.arguments),
    })),
  }
}
