import { z } from 'zod'
import type { RawToolCall } from '@llmbench/model'
import { Stop } from './budget.ts'
import { Transaction } from './environment.ts'
import { byteLength } from './memory.ts'
import { activeTools, advance, buildRegistry, permissions, type Runtime } from './tools.ts'
import type { ToolCallTrace, TurnTrace } from './types.ts'

type Registry = ReturnType<typeof buildRegistry>

export function errorMessage(e: unknown) {
  if (e instanceof z.ZodError) {
    const issue = e.issues[0]
    return `参数错误 ${issue.path.join('.')} ${issue.message}`
  }
  return e instanceof Error ? e.message : '执行失败'
}

function bounded(value: unknown, limit: number) {
  const size = byteLength(value)
  if (size <= limit) return value
  const preview = Array.from(JSON.stringify(value).slice(0, limit + 1))
  let low = 0,
    high = Math.min(preview.length, limit)
  const part = (n: number) => ({
    truncated: true,
    bytes: size,
    preview: preview.slice(0, n).join(''),
  })
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (byteLength(part(mid)) <= limit) low = mid
    else high = mid - 1
  }
  return part(low)
}

function skip(call: RawToolCall, reason: string): ToolCallTrace {
  return { ...call, ok: false, skipped: true, durationMs: 0, error: reason, output: null }
}

async function execute(
  rt: Runtime,
  registry: Registry,
  call: RawToolCall,
  trace: ToolCallTrace,
  outputLimit: number,
) {
  const { budget } = rt
  budget.guard()
  const tool = activeTools(rt, registry).get(call.name)
  budget.charge(call.name)
  let code = 'not_available'
  const started = budget.elapsedMs
  try {
    if (!tool) throw new Error('当前阶段禁止此工具或调用额度已耗尽')
    code = 'invalid_arguments'
    try {
      trace.parsedArgs = JSON.parse(call.arguments)
    } catch {
      throw new Error('工具参数不是有效的 JSON')
    }
    const args = tool.validate(trace.parsedArgs)
    const { caps } = permissions(rt)
    const tx = new Transaction(rt, caps)
    budget.guard()
    budget.execute(call.name)
    code =
      call.name === 'submit' || call.name === 'checkpoint' ? 'invalid_answer' : 'execution_error'
    const action = tool.execute(args, tx)
    const res = action instanceof Promise ? await budget.wait(action) : action
    if (rt.submissions?.accepted) {
      trace.output = { ok: true, result: res.output }
      trace.ok = true
      return
    }
    const fact =
      res.recordFact && caps.facts
        ? structuredClone({
            id: rt.facts.length + 1,
            turn: budget.usage.turns,
            callId: call.id,
            tool: call.name,
            atMs: budget.elapsedMs,
            input: res.factInput ?? args,
            output: res.factOutput ?? res.output,
          })
        : undefined
    trace.output = { ok: true, result: bounded(res.output, outputLimit - 24) }
    tx.commit()
    if (fact) rt.facts.push(fact)
    trace.ok = true
    if (tx.memoryDeltas.length) trace.memoryDeltas = tx.memoryDeltas
    if (tx.vfsDeltas.length) trace.vfsDeltas = tx.vfsDeltas
  } catch (e) {
    if (code === 'invalid_arguments' || code === 'not_available') budget.usage.rejectedCalls++
    if (e instanceof Stop) code = e.reason
    trace.error = errorMessage(e)
    trace.errorCode = code
    trace.output = {
      ok: false,
      code,
      retryable: !(e instanceof Stop),
      error: bounded(trace.error, outputLimit - 100),
    }
    if (e instanceof Stop) throw e
  } finally {
    trace.durationMs = budget.elapsedMs - started
  }
  budget.guard()
  advance(rt)
}

export async function executeBatch(
  rt: Runtime,
  registry: Registry,
  turn: TurnTrace,
  calls: RawToolCall[],
  seen: Set<string>,
) {
  const { budget } = rt
  budget.usage.proposedCalls += calls.length
  // A broken batch never runs a prefix, including offline drivers.
  if (
    !calls.length ||
    calls.length > budget.limits.maxToolCallsPerTurn ||
    calls.some((c) => !c.id || seen.has(c.id) || !turn.availableTools?.includes(c.name)) ||
    new Set(calls.map((c) => c.id)).size !== calls.length
  ) {
    throw new Stop('protocol_error', '调用批次超限、工具不可用或调用 ID 重复')
  }
  for (const call of calls) seen.add(call.id)
  let reason = '本题已交卷'
  try {
    let remaining = budget.limits.maxTurnOutputBytes
    for (const call of calls) {
      if (rt.submissions?.accepted) break
      const trace: ToolCallTrace = { ...call, ok: false, output: null, durationMs: 0 }
      turn.toolCalls.push(trace)
      // Reserve at least one valid result envelope for every later call.
      const reserve = 256 * (calls.length - turn.toolCalls.length)
      try {
        await execute(
          rt,
          registry,
          call,
          trace,
          Math.min(budget.limits.maxToolOutputBytes, remaining - reserve),
        )
      } finally {
        rt.trace.recordFiles(trace)
      }
      remaining -= byteLength(trace.output)
    }
  } catch (e) {
    reason = errorMessage(e)
    throw e
  } finally {
    for (const call of calls.slice(turn.toolCalls.length)) {
      turn.toolCalls.push(skip(call, reason))
      budget.usage.skippedCalls++
    }
  }
}
