import { buildHarnessRequest, type HarnessReply } from '../chat.ts'
import { endpoint, ensure, sha } from '../types.ts'
import { Budget, Stop } from './budget.ts'
import {
  computeHarnessFingerprint,
  configFromManifest,
  harnessConfigSchema,
  taskConfigErrors,
} from './config.ts'
import type { HarnessRunHost } from './context.ts'
import { buildContext, taskContent } from './context/builder.ts'
import { Conversation } from './context/history.ts'
import { createTraceStore } from './trace/index.ts'
import { checkStep, demoReply, prepareStep } from './drivers/demo.ts'
import { manualReply } from './drivers/manual.ts'
import { liveReply } from './drivers/live.ts'
import { gradingSandbox, initialStores, snapshot } from './environment.ts'
import { executeBatch, errorMessage } from './executor.ts'
import {
  computeCaseHash,
  computeScenarioHash,
  modelFingerprint,
  summarizeHarnessRun,
} from './records.ts'
import { Submissions, submissionMode } from './submission.ts'
import { activeTools, advance, buildRegistry, permissions, type Runtime } from './tools.ts'
import {
  HARNESS_ENGINE_VERSION,
  type CapabilityManifest,
  type HarnessBudgets,
  type HarnessCaseRun,
  type HarnessConfig,
  type HarnessRunRecord,
  type HarnessScenario,
  type HarnessTask,
  type TaskContent,
  type TaskEnvironment,
  type TaskSession,
  type TurnTrace,
} from './types.ts'

export * from './records.ts'
export type { HarnessRunHost } from './context.ts'

function prepare(task: HarnessTask, config: HarnessConfig, host: HarnessRunHost) {
  ensure(!host.chat, '测试项目不能载入普通对话历史')
  const errors = taskConfigErrors(config, task)
  ensure(!errors.length, errors.join('，'))
  const session = task.createSession({ ...config.capabilities })
  const content = taskContent(session, host)
  submissionMode(task, session, config)
  if (host.mode === 'live') {
    // Check provider-specific input encoding before starting any case in a batch.
    buildHarnessRequest(host.options, undefined, content, undefined, [], [], false)
  } else if (host.mode === 'manual') ensure(host.manual, '手动调试需要输入回调')
  else ensure(task.demoScript, '该题没有演示脚本')
  const prepared = prepareSession({ kind: 'task', task, session }, config, host)
  if (host.mode === 'live' && host.supportsTools === false) {
    ensure(!activeTools(prepared.rt, prepared.registry).size, '当前配置需要支持工具调用的模型')
  }
  return prepared
}

interface ChatTurn {
  caseId: string
  title: string
  content: TaskContent[]
  previous: Pick<TaskEnvironment, 'memory' | 'vfs'>
  onHistory: (retained: string[], summary?: string) => void
}

type Source =
  | { kind: 'task'; task: HarnessTask; session: TaskSession }
  | { kind: 'chat'; input: ChatTurn; session: Pick<TaskSession, 'input' | 'phase'> }

function prepareSession(source: Source, config: HarnessConfig, host: HarnessRunHost) {
  const { session } = source
  const stores =
    source.kind === 'chat'
      ? initialStores(config, {}, source.input.previous)
      : initialStores(config, source.session)
  const assets = session.input.assets ?? []
  ensure(new Set(assets.map((a) => a.name)).size === assets.length, '附件名重复')
  const jsAssets = assets.filter((a) => a.javascript)
  const assetsByName = jsAssets.length
    ? Object.fromEntries(jsAssets.map((a) => [a.name, a.content]))
    : undefined
  const budget = new Budget(config.limits, host.signal, host.clock, source.kind)
  const result: HarnessCaseRun = {
    caseId: source.kind === 'task' ? source.task.id : source.input.caseId,
    title: source.kind === 'task' ? source.task.title : source.input.title,
    state: 'running',
    startedAt: 0,
    elapsedSeconds: 0,
    phase: session.phase.id,
    turns: [],
    facts: [],
    memory: {},
    vfs: {},
    ...(source.kind === 'task' ? { checkpoints: [] } : {}),
    usage: budget.usage,
    ...(host.mode === 'demo' ? { selfTest: { passed: true, checks: [] } } : {}),
  }
  const base = {
    result,
    stores,
    config,
    assets: assetsByName,
    budget,
    facts: [],
    sandbox: host.sandbox,
    trace: createTraceStore(result, stores.vfs.snapshot()),
    conversation: new Conversation(),
  }
  const rt: Runtime =
    source.kind === 'task'
      ? { ...base, ...source, submissions: new Submissions(source.session, budget, result) }
      : { ...base, kind: 'chat', session: source.session }
  return { rt, registry: buildRegistry(rt) }
}

/** Run one user message through the same loop, without a task, submission or grader. */
export function runAgentTurn(input: ChatTurn, config: HarnessConfig, host: HarnessRunHost) {
  ensure(host.mode === 'live' && host.chat, '普通对话需要模型连接')
  const prepared = prepareSession(
    {
      kind: 'chat',
      input,
      session: { input: { content: input.content }, phase: { id: 'chat' } },
    },
    config,
    host,
  )
  const { conversation } = prepared.rt
  return runPrepared(prepared, {
    ...host,
    onCaseUpdate(c) {
      const ids = conversation.retainedChatIds
      if (ids) input.onHistory(ids, conversation.summary)
      return host.onCaseUpdate?.(c)
    },
  })
}

async function drive(
  rt: Runtime,
  registry: ReturnType<typeof buildRegistry>,
  host: HarnessRunHost,
  emit: () => Promise<void>,
) {
  const { budget, submissions, config, task, result } = rt
  const seen = new Set<string>()
  const script =
    host.mode === 'demo'
      ? task?.demoScript?.({ ...config.capabilities }, config.limits.maxToolCallsPerTurn)
      : undefined
  let failures = 0
  while (!submissions?.accepted) {
    budget.guard()
    if (budget.usage.turns >= config.limits.maxTurns) throw new Stop('turn_limit', '轮次已用尽')
    budget.usage.turns++
    advance(rt)
    const available = activeTools(rt, registry)
    const finalOpportunity = budget.finalTurn
    const { mode, phase } = permissions(rt)
    if (mode === 'none' && !available.size) {
      budget.usage.turns--
      throw new Stop('stage_incomplete', '必要阶段尚未完成，已无可用的交互工具')
    }
    const turn: TurnTrace = {
      index: budget.usage.turns,
      startedAt: Date.now(),
      durationMs: 0,
      phase: phase.id,
      availableTools: [...available.keys()],
      budgetBefore: budget.snapshot(),
      attempt: { input: null, output: null },
      reasoning: '',
      content: '',
      status: 'error',
      toolCalls: [],
      memorySnapshot: {},
      vfsPaths: [],
    }
    const started = budget.elapsedMs
    let step
    try {
      const { snapshot: input, request } = buildContext(
        rt,
        host,
        [...available.values()].map((t) => t.definition),
      )
      turn.context = input
      budget.guard()
      if (!request)
        throw new Stop(
          'context_overflow',
          '上下文超出限制（' +
            input.inputBytes +
            ' / ' +
            input.maxInputBytes +
            ' 字节），请查看各部分用量',
        )
      let reply: HarnessReply
      if (host.mode === 'demo') {
        step = prepareStep(rt, script?.[turn.index - 1])
        reply = demoReply(rt, step)
      } else if (host.mode === 'manual') {
        reply = await manualReply(rt, host, turn)
      } else {
        reply = await liveReply(budget, host, request, [...available.keys()], turn)
      }
      budget.guard()
      turn.reasoning = reply.reasoning ?? ''
      turn.content = reply.status === 'tool_calls' ? reply.content : reply.response
      if (reply.status === 'tool_calls') {
        turn.status = 'tool_calls'
        await executeBatch(rt, registry, turn, reply.calls, seen)
        rt.conversation.complete(turn.index, {
          content: reply.content,
          reasoning: reply.reasoning,
          raw: reply.raw,
          calls: reply.calls.map((call, i) => ({ call, result: turn.toolCalls[i].output })),
        })
        failures = turn.toolCalls.some((t) => t.ok) ? 0 : failures + 1
        if (finalOpportunity && !submissions?.accepted) {
          if (budget.usage.turns >= config.limits.maxTurns)
            throw new Stop('turn_limit', '最后一轮未成功交卷')
          throw new Stop('tool_limit', '工具总额度用尽，最终作答未成功交卷')
        }
        if (failures >= config.limits.maxConsecutiveErrors)
          throw new Stop('consecutive_errors', '连续多轮工具调用均失败')
      } else if (reply.status === 'ok') {
        turn.status = 'final'
        if (!submissions) {
          result.finalText = reply.response
          return
        }
        if (mode === 'none') throw new Stop('stage_incomplete', '当前阶段不允许交卷')
        if (mode === 'tool') throw new Stop('missing_submission', '本题需要通过 submit 交卷')
        try {
          submissions.text(reply.response, snapshot(rt.stores, rt.facts))
        } catch (e) {
          budget.guard()
          throw new Stop('invalid_answer', errorMessage(e))
        }
      } else if (reply.status === 'truncated') {
        throw new Stop('truncated', '模型回复被截断，整轮未执行')
      } else {
        throw new Stop('protocol_error', `模型未返回完整、合法的决策（${reply.status}）`)
      }
    } catch (e) {
      turn.error = errorMessage(e)
      turn.status = 'error'
      throw e
    } finally {
      turn.durationMs = budget.elapsedMs - started
      turn.memorySnapshot = rt.stores.memory.snapshot()
      turn.vfsPaths = rt.stores.vfs.paths()
      turn.budgetAfter = budget.snapshot()
      turn.phaseAfter = submissions?.accepted ? 'submitted' : rt.session.phase.id
      turn.factCount = rt.facts.length
      result.turns.push(turn)
      if (result.selfTest) checkStep(rt, step, turn)
      const { input, output } = turn.attempt
      if (input !== null) budget.usage.input = (budget.usage.input ?? 0) + input
      if (output !== null) budget.usage.output = (budget.usage.output ?? 0) + output
      if (input !== null && output !== null) budget.usage.meteredTurns++
    }
    if (!submissions?.accepted) await emit()
  }
}

async function runPrepared(prepared: ReturnType<typeof prepare>, host: HarnessRunHost) {
  const { rt, registry } = prepared
  const { budget, submissions, config, result } = rt
  result.startedAt = Date.now()
  budget.start()
  let saving = false
  function sync() {
    result.elapsedSeconds = budget.elapsedMs / 1000
    result.memory = rt.stores.memory.snapshot()
    result.vfs = rt.stores.vfs.snapshot()
    result.facts = structuredClone(rt.facts)
    result.usage.memoryOps = rt.stores.memory.operations
    result.usage.vfsOps = rt.stores.vfs.operations
  }
  async function emit() {
    sync()
    saving = true
    await host.onCaseUpdate?.(structuredClone(result))
    saving = false
  }
  try {
    await emit()
    await drive(rt, registry, host, emit)
    result.state = 'completed'
    result.termination =
      !submissions || submissions.accepted?.source === 'text' ? 'text' : 'submitted'
    if (submissions) result.phase = 'submitted'
  } catch (e) {
    if (saving) throw e
    const reason = e instanceof Stop ? e.reason : 'task_error'
    if (result.selfTest) result.selfTest.passed = false
    result.termination = reason
    result.error = errorMessage(e)
    result.state = reason === 'timeout' ? 'timeout' : reason === 'aborted' ? 'aborted' : 'failed'
    if (reason === 'timeout' && config.submission.recoverOnTimeout) submissions?.recover()
  } finally {
    budget.close()
  }

  sync()
  result.finishedAt = Date.now()
  const answer = submissions?.accepted
  if (rt.kind === 'task' && rt.session.evidence)
    result.evidence = structuredClone(rt.session.evidence())
  if (answer && rt.kind === 'task') {
    if (answer.source === 'checkpoint') result.recoveredEnvironment = answer.environment
    result.answerSource = answer.source
    result.submission = answer.value
    if (!host.deferGrading) {
      try {
        result.grade = await rt.session.grade({
          submission: structuredClone(answer.value),
          sandbox: host.sandbox,
          ...structuredClone(answer.environment),
          runJs: gradingSandbox(answer.environment, host.sandbox, host.signal),
        })
      } catch (e) {
        result.gradingError = errorMessage(e)
        result.state = 'failed'
      }
    }
  }
  result.contentHash = await computeCaseHash(result)
  await host.onCaseUpdate?.(structuredClone(result))
  return result
}

/** Preflight without starting a timer, sending requests or retaining task state. */
export function preflightCase(task: HarnessTask, config: HarnessConfig, host: HarnessRunHost) {
  prepare(task, config, host)
}

export function runHarnessCase(
  task: HarnessTask,
  config: HarnessConfig,
  host: HarnessRunHost,
): Promise<HarnessCaseRun>
export function runHarnessCase(
  task: HarnessTask,
  manifest: CapabilityManifest,
  budgets: Partial<HarnessBudgets>,
  host: HarnessRunHost,
): Promise<HarnessCaseRun>
export async function runHarnessCase(
  task: HarnessTask,
  input: HarnessConfig | CapabilityManifest,
  options: HarnessRunHost | Partial<HarnessBudgets>,
  legacyHost?: HarnessRunHost,
) {
  const config = harnessConfigSchema.parse(
    'capabilities' in input ? input : configFromManifest(input, options as Partial<HarnessBudgets>),
  )
  const host = legacyHost ?? (options as HarnessRunHost)
  return runPrepared(prepare(task, config, host), host)
}

export async function runHarnessScenario(
  run: HarnessRunRecord,
  scenario: HarnessScenario,
  host: HarnessRunHost & { onRunUpdate?: (run: HarnessRunRecord) => void | Promise<void> },
  caseIds?: string[],
): Promise<HarnessRunRecord> {
  const current = structuredClone(run)
  ensure(!current.chat, '普通对话不能作为测试项目运行')
  const prompt = (host.systemPrompt ?? current.systemPrompt ?? '').trim()
  const safePrompt = host.apiKey ? prompt.replaceAll(host.apiKey, '[REDACTED]') : prompt
  if (current.cases.length) {
    ensure(safePrompt === (current.systemPrompt ?? ''), '系统提示词已变更，请重新创建运行')
  }
  current.systemPrompt = safePrompt || undefined
  const projectHost = { ...host, systemPrompt: current.systemPrompt }
  ensure(
    current.version === HARNESS_ENGINE_VERSION && current.config,
    '旧版记录仅供查看，请重新创建运行',
  )
  const config = harnessConfigSchema.parse(current.config)
  ensure(
    current.mode === host.mode &&
      current.scenarioHash === (await computeScenarioHash(scenario, config.limits.toolLimits)),
    '运行模式或题目版本与记录不符',
  )
  ensure(
    current.harnessFingerprint === (await computeHarnessFingerprint(config)),
    '运行配置已变更，请重新创建运行',
  )
  if (host.mode === 'live') {
    const { api, model, effort } = host.options
    const hash = await sha(endpoint(host.baseUrl ?? '', api, model))
    const identity = await modelFingerprint(hash, host.options)
    ensure(
      current.endpointHash === hash &&
        current.model === model &&
        current.api === api &&
        current.effort === effort &&
        (!current.modelFingerprint || current.modelFingerprint === identity),
      '模型或连接配置已变更，请重新创建运行',
    )
    current.modelFingerprint = identity
  }
  const tasks = scenario.cases.filter((t) => !caseIds?.length || caseIds.includes(t.id))
  ensure(
    tasks.length && new Set(tasks.map((t) => t.id)).size === tasks.length,
    '题目列表为空或存在重复编号',
  )
  const prepared = tasks.map((task) => prepare(task, config, projectHost))
  current.state = 'running'
  for (const item of prepared) {
    if (host.signal.aborted) break
    await runPrepared(item, {
      ...projectHost,
      async onCaseUpdate(c) {
        const i = current.cases.findIndex((prev) => prev.caseId === c.caseId)
        if (i < 0) current.cases.push(c)
        else current.cases[i] = c
        current.updated = Date.now()
        await host.onCaseUpdate?.(structuredClone(c))
        await host.onRunUpdate?.(structuredClone(summarizeHarnessRun(current)))
      },
    })
  }
  current.state = host.signal.aborted
    ? 'aborted'
    : current.cases.some((c) => c.state === 'failed')
      ? 'failed'
      : 'completed'
  current.updated = Date.now()
  const final = summarizeHarnessRun(current)
  await host.onRunUpdate?.(structuredClone(final))
  return final
}
