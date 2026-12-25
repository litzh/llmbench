import type { HarnessReply } from '../../chat.ts'
import { Stop } from '../budget.ts'
import { permissions, type Runtime } from '../tools.ts'
import type { DemoScriptStep, DemoView, SelfTestAssertion, TurnTrace } from '../types.ts'

function view(rt: Runtime): DemoView {
  return {
    turns: structuredClone(rt.submissions.result.turns),
    memory: rt.stores.memory.snapshot(),
    vfs: rt.stores.vfs.snapshot(),
    facts: structuredClone(rt.facts),
    phase: structuredClone(rt.session.phase),
  }
}

export function prepareStep(rt: Runtime, step: DemoScriptStep | undefined) {
  if (!step) throw new Stop('demo_exhausted', '演示步骤已耗尽，尚未交卷')
  return step.decide ? { ...step, ...step.decide(view(rt)) } : step
}

export function checkStep(rt: Runtime, step: DemoScriptStep | undefined, turn: TurnTrace) {
  const test = rt.submissions.result.selfTest!
  const checks: SelfTestAssertion[] = turn.toolCalls
    .filter((call) => !call.skipped)
    .map((call) => ({
      name: call.name,
      passed: call.ok,
      detail: call.error,
    }))
  if (turn.error) checks.push({ name: '完成本轮决策', passed: false, detail: turn.error })
  if (step?.check && !turn.error) {
    try {
      checks.push(...step.check(view(rt)))
    } catch (e) {
      checks.push({
        name: '执行自测断言',
        passed: false,
        detail: e instanceof Error ? e.message : '断言异常',
      })
    }
  }
  test.checks.push(...checks.map((check) => ({ ...check, turn: turn.index })))
  if (checks.some((c) => !c.passed)) test.passed = false
}

export function demoReply(rt: Runtime, step: DemoScriptStep): HarnessReply {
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
