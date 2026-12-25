import {
  buildHarnessRequest,
  requestHarnessTurn,
  RequestError,
  type HarnessTurn,
  type RawToolCall,
  type ToolDefinition,
} from '../chat.ts'
import { canonical, endpoint, ensure, sha, type Attempt, type Options } from '../types.ts'
import { MemoryStore } from './memory.ts'
import { scenarioContentKey } from './scenarios.ts'
import {
  HARNESS_ENGINE_VERSION,
  defaultBudgets,
  type CapabilityManifest,
  type DemoScriptStep,
  type DomainToolSpec,
  type HarnessBudgets,
  type HarnessCaseRun,
  type HarnessFact,
  type HarnessRunRecord,
  type HarnessScenario,
  type HarnessScenarioCase,
  type JsSandboxExecutor,
  type MemoryDelta,
  type ToolCallTrace,
  type TurnTrace,
  type VfsDelta,
} from './types.ts'
import { VirtualFS } from './vfs.ts'

export async function computeScenarioHash(scenario: HarnessScenario): Promise<string> {
  return (await sha(scenarioContentKey(scenario))).slice(0, 16)
}

export async function computeHarnessFingerprint(
  scenarioHash: string,
  manifest: CapabilityManifest,
  budgets: HarnessBudgets,
): Promise<string> {
  return (
    await sha(
      canonical({
        engine: HARNESS_ENGINE_VERSION,
        scenarioHash,
        manifest,
        budgets,
      }),
    )
  ).slice(0, 16)
}

export async function computeCaseHash(c: HarnessCaseRun): Promise<string> {
  return (
    await sha(
      canonical({
        caseId: c.caseId,
        state: c.state,
        turns: c.turns.length,
        facts: c.facts,
        memory: c.memory,
        vfs: c.vfs,
        submission: c.submission ?? null,
        finalText: c.finalText ?? null,
        grade: c.grade ?? null,
      }),
    )
  ).slice(0, 16)
}

export function summarizeHarnessRun(run: HarnessRunRecord): HarnessRunRecord {
  let score = 0
  let maxScore = 0
  let passedCases = 0
  for (const c of run.cases) {
    if (c.grade) {
      score += c.grade.score
      maxScore += c.grade.maxScore
      if (c.grade.passed) passedCases++
    }
  }
  return { ...run, score, maxScore, passedCases }
}

function buildSystemPrompt(
  manifest: CapabilityManifest,
  budgets: HarnessBudgets,
  domainTools: DomainToolSpec[],
): string {
  const lines: string[] = [
    '你正在 LLMBench Web Harness 标准化受限评测环境中解题。',
    `当前能力档位：${manifest.tier}（每轮最多并发调用 ${budgets.maxToolCallsPerTurn} 个工具，最多 ${budgets.maxTurns} 轮，总时限 ${budgets.timeoutSeconds} 秒）。`,
  ]
  if (manifest.control) {
    lines.push(
      'L1 控制工具：可随时调用 harness_status 查看剩余预算；调用 checkpoint 暂存候选答案（超时时作为兜底）；完成后请调用 submit(answer) 正式提交结构化最终答案。',
    )
  } else {
    lines.push('当前为 L0 裸考模式，禁止调用任何工具，请直接输出最终结果。')
  }
  if (manifest.memory) {
    lines.push(
      `L2 结构化记忆（KV）：提供 memo_set / memo_get / memo_delete / memo_list（上限 ${budgets.memoryMaxKeys} 键、${budgets.memoryMaxBytes} 字节），以及只读事实账本 facts_list。请用结构化键值精确记录中间结果与假设。`,
    )
  }
  if (manifest.sandbox) {
    lines.push(
      `L3 精确计算沙箱：提供无状态 QuickJS 沙箱 run_js（最多 ${budgets.sandboxMaxCalls} 次，单次上限 ${budgets.sandboxTimeoutMs} ms）。脚本内可直接读取只读 FACTS${manifest.workspace ? ' 与 FILES' : ''}${manifest.memory ? '，并通过 memo.get/set/delete/keys/all 读写 L2 结构化记忆实现跨轮持久化状态' : ''}。`,
    )
  }
  if (manifest.workspace) {
    lines.push(
      `L4 虚拟文件系统：提供 fs_list / fs_read / fs_write / fs_patch / fs_delete（上限 ${budgets.vfsMaxFiles} 文件、${Math.round(budgets.vfsMaxBytes / 1024)} KiB）。只读素材文件不可修改。`,
    )
  }
  if (domainTools.length && manifest.control) {
    lines.push(
      '领域工具：' + domainTools.map((t) => t.definition.name).join('、') + '。请严格按参数 schema 调用。',
    )
  }
  return lines.join('\n')
}

function buildBuiltinToolDefs(manifest: CapabilityManifest): ToolDefinition[] {
  const defs: ToolDefinition[] = []
  if (manifest.control) {
    defs.push(
      {
        name: 'harness_status',
        description: '查询当前剩余时间、剩余轮次、工具配额以及 L2 记忆/L4 文件概况。',
        parameters: { type: 'object', properties: {}, additionalProperties: false },
      },
      {
        name: 'checkpoint',
        description: '暂存当前最佳候选答案（JSON 或字符串），超时未交卷时将作为兜底评分。',
        parameters: {
          type: 'object',
          properties: {
            answer: { description: '当前最佳候选答案（任意 JSON 值或字符串）' },
          },
          required: ['answer'],
          additionalProperties: false,
        },
      },
      {
        name: 'submit',
        description: '提交最终结构化答案并结束当前题目评分。',
        parameters: {
          type: 'object',
          properties: {
            answer: { description: '最终提交的答案（按题面要求提供 JSON 对象或字符串）' },
          },
          required: ['answer'],
          additionalProperties: false,
        },
      },
    )
  }
  if (manifest.memory) {
    defs.push(
      {
        name: 'memo_set',
        description: '向 L2 结构化键值记忆写入或更新一个条目（值须为 JSON 可序列化数据）。',
        parameters: {
          type: 'object',
          properties: {
            key: { type: 'string', description: '键名（1~64 位字母数字及 _ . : / -）' },
            value: { description: '任意可 JSON 序列化的值' },
          },
          required: ['key', 'value'],
          additionalProperties: false,
        },
      },
      {
        name: 'memo_get',
        description: '按键名读取 L2 结构化记忆中的值。',
        parameters: {
          type: 'object',
          properties: { key: { type: 'string' } },
          required: ['key'],
          additionalProperties: false,
        },
      },
      {
        name: 'memo_delete',
        description: '删除 L2 结构化记忆中的指定键。',
        parameters: {
          type: 'object',
          properties: { key: { type: 'string' } },
          required: ['key'],
          additionalProperties: false,
        },
      },
      {
        name: 'memo_list',
        description: '列出 L2 结构化记忆中的所有键名、体积与预览。',
        parameters: { type: 'object', properties: {}, additionalProperties: false },
      },
      {
        name: 'facts_list',
        description: '读取系统自动精确记录的只读事实账本（历史查询/实验输入输出）。',
        parameters: {
          type: 'object',
          properties: {
            fromId: { type: 'integer', minimum: 1, description: '可选：起始事实编号' },
          },
          additionalProperties: false,
        },
      },
    )
  }
  if (manifest.sandbox) {
    defs.push({
      name: 'run_js',
      description:
        '在无状态受限 QuickJS 沙箱中执行一段同步 JavaScript 代码（自动注入只读 FACTS、FILES 与可读写 L2 的 memo 接口）。',
      parameters: {
        type: 'object',
        properties: {
          code: { type: 'string', description: '待执行的同步 JS 表达式或函数体（可用 return 返回值）' },
        },
        required: ['code'],
        additionalProperties: false,
      },
    })
  }
  if (manifest.workspace) {
    defs.push(
      {
        name: 'fs_list',
        description: '列出 L4 虚拟文件系统中的文件（含只读标记、字节数与行数）。',
        parameters: {
          type: 'object',
          properties: {
            prefix: { type: 'string', description: '可选目录前缀过滤' },
          },
          additionalProperties: false,
        },
      },
      {
        name: 'fs_read',
        description: '读取虚拟文件系统中的指定文件内容（支持行号切片）。',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string' },
            startLine: { type: 'integer', minimum: 1 },
            endLine: { type: 'integer', minimum: 1 },
          },
          required: ['path'],
          additionalProperties: false,
        },
      },
      {
        name: 'fs_write',
        description: '在可写工作区创建或覆盖文件（只读文件不可修改）。',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string' },
            content: { type: 'string' },
          },
          required: ['path', 'content'],
          additionalProperties: false,
        },
      },
      {
        name: 'fs_patch',
        description: '对可写文件执行唯一匹配的局部文本替换。',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string' },
            oldText: { type: 'string' },
            newText: { type: 'string' },
          },
          required: ['path', 'oldText', 'newText'],
          additionalProperties: false,
        },
      },
      {
        name: 'fs_delete',
        description: '删除可写工作区中的文件（只读文件不可删除）。',
        parameters: {
          type: 'object',
          properties: { path: { type: 'string' } },
          required: ['path'],
          additionalProperties: false,
        },
      },
    )
  }
  return defs
}

export interface HarnessRunHost {
  mode: 'live' | 'demo'
  options: Options
  baseUrl?: string
  apiKey?: string
  sandbox: JsSandboxExecutor
  signal: AbortSignal
  send?: typeof fetch
  onCaseUpdate?: (caseRun: HarnessCaseRun) => void | Promise<void>
}

function addToken(a: number | null, b: number | null): number | null {
  if (a == null && b == null) return null
  return (a ?? 0) + (b ?? 0)
}

export async function runHarnessCase(
  scenarioCase: HarnessScenarioCase,
  manifest: CapabilityManifest,
  rawBudgets: Partial<HarnessBudgets>,
  host: HarnessRunHost,
): Promise<HarnessCaseRun> {
  const budgets = defaultBudgets(rawBudgets)
  const session = scenarioCase.createSession(manifest)
  const memory = new MemoryStore({
    maxKeys: budgets.memoryMaxKeys,
    maxBytes: budgets.memoryMaxBytes,
  })
  const vfs = new VirtualFS(
    { maxFiles: budgets.vfsMaxFiles, maxBytes: budgets.vfsMaxBytes },
    session.initialFiles ?? {},
  )
  const facts: HarnessFact[] = []
  const startedAt = Date.now()
  const origin = performance.now()
  const elapsedSec = () => (performance.now() - origin) / 1000
  const deadlineMs = budgets.timeoutSeconds * 1000

  let domainProbingLocked = false
  let submitted = false
  let jsCalls = 0
  const domainCallCounts = new Map<string, number>()

  const caseRun: HarnessCaseRun = {
    caseId: scenarioCase.id,
    title: scenarioCase.title,
    state: 'running',
    startedAt,
    elapsedSeconds: 0,
    phase: session.phase,
    turns: [],
    facts: [],
    memory: memory.snapshot(),
    vfs: vfs.snapshot(),
    usage: {
      input: null,
      output: null,
      turns: 0,
      toolCalls: 0,
      jsCalls: 0,
      memoryOps: 0,
      vfsOps: 0,
    },
  }

  const runJsInternal = async (code: string) => {
    const res = await host.sandbox(
      {
        code,
        facts: [...facts],
        memory: memory.snapshot(),
        memoryLimits: memory.limits,
        allowMemoryWrite: manifest.memory,
        ...(manifest.workspace ? { files: vfs.snapshot() } : {}),
        timeoutMs: budgets.sandboxTimeoutMs,
        memoryBytes: budgets.sandboxMemoryBytes,
        maxOutputBytes: budgets.sandboxMaxOutputBytes,
      },
      host.signal,
    )
    if (res.ok && res.memoryDeltas.length && manifest.memory) {
      for (const delta of res.memoryDeltas) {
        if (delta.op === 'set') memory.set(delta.key, delta.after, 'js')
        else memory.delete(delta.key, 'js')
      }
    }
    return res
  }

  const domainToolSpecs = session.tools()
  const domainMap = new Map(domainToolSpecs.map((t) => [t.definition.name, t]))
  const builtinDefs = buildBuiltinToolDefs(manifest)
  const systemPrompt = buildSystemPrompt(manifest, budgets, domainToolSpecs)
  const history: HarnessTurn[] = []

  const demoSteps: DemoScriptStep[] =
    host.mode === 'demo'
      ? scenarioCase.demoScript?.(manifest, budgets.maxToolCallsPerTurn) ?? [
          {
            reasoning: '该场景未提供离线脚本。',
            finalResponse: '{}',
          },
        ]
      : []
  let demoCursor = 0

  function activeTools(): ToolDefinition[] {
    if (!manifest.control) return []
    const activeDomain = domainToolSpecs
      .filter((t) => !(domainProbingLocked && t.probing))
      .map((t) => t.definition)
    return [...builtinDefs, ...activeDomain]
  }

  function statusSummary() {
    const remainingSec = Math.max(0, Math.round(budgets.timeoutSeconds - elapsedSec()))
    const domainRemaining: Record<string, number> = {}
    for (const spec of domainToolSpecs) {
      const lim = budgets.toolLimits?.[spec.definition.name] ?? spec.defaultLimit
      if (lim != null) {
        const used = domainCallCounts.get(spec.definition.name) ?? 0
        domainRemaining[spec.definition.name] = domainProbingLocked && spec.probing ? 0 : Math.max(0, lim - used)
      }
    }
    return {
      phase: caseRun.phase,
      remainingSeconds: remainingSec,
      remainingTurns: Math.max(0, budgets.maxTurns - caseRun.turns.length),
      maxToolCallsPerTurn: budgets.maxToolCallsPerTurn,
      ...(manifest.sandbox ? { remainingJsCalls: Math.max(0, budgets.sandboxMaxCalls - jsCalls) } : {}),
      ...(Object.keys(domainRemaining).length ? { domainRemaining } : {}),
      ...(manifest.memory ? { memory: memory.stats(), memoryKeys: memory.keys() } : {}),
      ...(manifest.workspace ? { workspace: vfs.stats() } : {}),
    }
  }

  async function executeToolCall(
    turnIndex: number,
    rawCall: RawToolCall,
  ): Promise<{ trace: ToolCallTrace; wireResult: unknown }> {
    const started = performance.now()
    let parsedArgs: Record<string, unknown> = {}
    try {
      const parsed = JSON.parse(rawCall.arguments || '{}')
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('工具参数必须为 JSON 对象')
      }
      parsedArgs = parsed as Record<string, unknown>
    } catch (e) {
      const err = e instanceof Error ? e.message : '参数解析失败'
      return {
        trace: {
          id: rawCall.id,
          name: rawCall.name,
          arguments: rawCall.arguments,
          ok: false,
          output: null,
          error: err,
          durationMs: Math.round(performance.now() - started),
        },
        wireResult: { ok: false, error: err },
      }
    }

    const memoryDeltas: MemoryDelta[] = []
    const vfsDeltas: VfsDelta[] = []

    try {
      let output: unknown
      switch (rawCall.name) {
        case 'harness_status':
          output = statusSummary()
          break
        case 'checkpoint': {
          const val = parsedArgs.answer
          caseRun.checkpoint = typeof val === 'string' ? val : JSON.stringify(val)
          output = { saved: true, ...statusSummary() }
          break
        }
        case 'submit': {
          caseRun.submission = parsedArgs.answer
          submitted = true
          caseRun.phase = 'submitted'
          output = { submitted: true }
          break
        }
        case 'memo_set': {
          ensure(manifest.memory, '未启用 L2 结构化记忆')
          const d = memory.set(String(parsedArgs.key ?? ''), parsedArgs.value, 'tool')
          memoryDeltas.push(d)
          output = { ok: true, key: d.key, stats: memory.stats() }
          break
        }
        case 'memo_get': {
          ensure(manifest.memory, '未启用 L2 结构化记忆')
          output = memory.get(String(parsedArgs.key ?? ''))
          break
        }
        case 'memo_delete': {
          ensure(manifest.memory, '未启用 L2 结构化记忆')
          const d = memory.delete(String(parsedArgs.key ?? ''), 'tool')
          if (d) memoryDeltas.push(d)
          output = { deleted: Boolean(d), stats: memory.stats() }
          break
        }
        case 'memo_list': {
          ensure(manifest.memory, '未启用 L2 结构化记忆')
          output = { entries: memory.summary(), stats: memory.stats() }
          break
        }
        case 'facts_list': {
          ensure(manifest.memory, '未启用 L2 只读事实账本')
          const fromId = typeof parsedArgs.fromId === 'number' ? parsedArgs.fromId : 1
          output = { facts: facts.filter((f) => f.id >= fromId), total: facts.length }
          break
        }
        case 'run_js': {
          ensure(manifest.sandbox, '未启用 L3 受限 JS 沙箱')
          ensure(jsCalls < budgets.sandboxMaxCalls, `JS 沙箱调用已达上限（${budgets.sandboxMaxCalls} 次）`)
          const code = parsedArgs.code
          ensure(typeof code === 'string' && code.trim().length > 0, 'code 不能为空')
          jsCalls++
          const res = await runJsInternal(code)
          memoryDeltas.push(...res.memoryDeltas)
          if (!res.ok) {
            return {
              trace: {
                id: rawCall.id,
                name: rawCall.name,
                arguments: rawCall.arguments,
                parsedArgs,
                ok: false,
                output: { logs: res.logs },
                error: res.error || '脚本执行失败',
                durationMs: res.durationMs,
              },
              wireResult: {
                ok: false,
                error: res.error,
                logs: res.logs,
                remainingJsCalls: budgets.sandboxMaxCalls - jsCalls,
              },
            }
          }
          output = {
            value: res.value,
            logs: res.logs,
            memoryChanged: res.memoryDeltas.map((d) => `${d.op}:${d.key}`),
            remainingJsCalls: budgets.sandboxMaxCalls - jsCalls,
          }
          break
        }
        case 'fs_list': {
          ensure(manifest.workspace, '未启用 L4 虚拟文件系统')
          output = {
            files: vfs.list(typeof parsedArgs.prefix === 'string' ? parsedArgs.prefix : undefined),
            stats: vfs.stats(),
          }
          break
        }
        case 'fs_read': {
          ensure(manifest.workspace, '未启用 L4 虚拟文件系统')
          output = vfs.read(
            String(parsedArgs.path ?? ''),
            typeof parsedArgs.startLine === 'number' ? parsedArgs.startLine : undefined,
            typeof parsedArgs.endLine === 'number' ? parsedArgs.endLine : undefined,
          )
          break
        }
        case 'fs_write': {
          ensure(manifest.workspace, '未启用 L4 虚拟文件系统')
          const d = vfs.write(String(parsedArgs.path ?? ''), String(parsedArgs.content ?? ''))
          vfsDeltas.push(d)
          output = { written: d.path, bytes: d.afterSize, stats: vfs.stats() }
          break
        }
        case 'fs_patch': {
          ensure(manifest.workspace, '未启用 L4 虚拟文件系统')
          const d = vfs.patch(
            String(parsedArgs.path ?? ''),
            String(parsedArgs.oldText ?? ''),
            String(parsedArgs.newText ?? ''),
          )
          vfsDeltas.push(d)
          output = { patched: d.path, bytes: d.afterSize, stats: vfs.stats() }
          break
        }
        case 'fs_delete': {
          ensure(manifest.workspace, '未启用 L4 虚拟文件系统')
          const d = vfs.delete(String(parsedArgs.path ?? ''))
          vfsDeltas.push(d)
          output = { deleted: d.path, stats: vfs.stats() }
          break
        }
        default: {
          const spec = domainMap.get(rawCall.name)
          if (!spec) throw new Error(`未知工具：${rawCall.name}`)
          if (domainProbingLocked && spec.probing) {
            throw new Error(`当前阶段已关闭探索工具 ${rawCall.name}`)
          }
          const limit = budgets.toolLimits?.[rawCall.name] ?? spec.defaultLimit
          const used = domainCallCounts.get(rawCall.name) ?? 0
          if (limit != null && used >= limit) {
            throw new Error(`工具 ${rawCall.name} 调用次数已达上限（${limit} 次）`)
          }
          domainCallCounts.set(rawCall.name, used + 1)
          const res = await spec.execute(parsedArgs, {
            turn: turnIndex,
            manifest,
            facts,
            memorySnapshot: () => memory.snapshot(),
            vfsSnapshot: () => vfs.snapshot(),
            runJs: manifest.sandbox ? runJsInternal : undefined,
          })
          if (res.recordFact) {
            facts.push({
              id: facts.length + 1,
              turn: turnIndex,
              tool: rawCall.name,
              input: res.factInput ?? parsedArgs,
              output: res.factOutput ?? res.output,
              atMs: Math.round(performance.now() - origin),
            })
          }
          if (res.lockDomainProbing) {
            domainProbingLocked = true
            caseRun.phase = 'exam'
          }
          output = res.output
        }
      }
      return {
        trace: {
          id: rawCall.id,
          name: rawCall.name,
          arguments: rawCall.arguments,
          parsedArgs,
          ok: true,
          output,
          durationMs: Math.round(performance.now() - started),
          ...(memoryDeltas.length ? { memoryDeltas } : {}),
          ...(vfsDeltas.length ? { vfsDeltas } : {}),
        },
        wireResult: { ok: true, result: output },
      }
    } catch (e) {
      const err = e instanceof Error ? e.message : '工具执行失败'
      return {
        trace: {
          id: rawCall.id,
          name: rawCall.name,
          arguments: rawCall.arguments,
          parsedArgs,
          ok: false,
          output: null,
          error: err,
          durationMs: Math.round(performance.now() - started),
        },
        wireResult: { ok: false, error: err },
      }
    }
  }

  let consecutiveErrors = 0

  async function syncAndEmit() {
    caseRun.elapsedSeconds = Math.round(elapsedSec() * 100) / 100
    caseRun.facts = structuredClone(facts)
    caseRun.memory = memory.snapshot()
    caseRun.vfs = vfs.snapshot()
    caseRun.usage.turns = caseRun.turns.length
    caseRun.usage.jsCalls = jsCalls
    caseRun.usage.memoryOps = memory.operations
    caseRun.usage.vfsOps = vfs.operations
    await host.onCaseUpdate?.(structuredClone(caseRun))
  }

  await syncAndEmit()

  const apiUrl =
    host.mode === 'live'
      ? endpoint(host.baseUrl || '', host.options.api, host.options.model)
      : ''

  try {
    while (caseRun.turns.length < budgets.maxTurns) {
      host.signal.throwIfAborted()
      if (performance.now() - origin >= deadlineMs) {
        caseRun.state = 'timeout'
        caseRun.error = `单题超时（上限 ${budgets.timeoutSeconds} 秒）`
        break
      }

      const turnIndex = caseRun.turns.length + 1
      const turnStartedAt = Date.now()
      const turnOrigin = performance.now()
      const tools = activeTools()
      const allowedNames = tools.map((t) => t.name)
      const attempt: Attempt = { input: null, output: null }

      let replyStatus: 'tool_calls' | 'final' | 'error' = 'final'
      let reasoning = ''
      let content = ''
      let calls: RawToolCall[] = []
      let rawTurnData: unknown = undefined
      let finalResponse = ''
      let turnError: string | undefined

      if (host.mode === 'demo') {
        // Short realistic pause so live UI progress is visible without slowing tests
        await new Promise((r) => setTimeout(r, 15))
        const step = demoSteps[demoCursor++]
        if (!step) {
          replyStatus = 'final'
          finalResponse = caseRun.checkpoint || '{}'
        } else if (step.calls?.length && allowedNames.length) {
          replyStatus = 'tool_calls'
          reasoning = step.reasoning
          content = step.content || ''
          calls = step.calls.slice(0, budgets.maxToolCallsPerTurn).map((c, idx) => ({
            id: `demo_${turnIndex}_${idx + 1}`,
            name: c.name,
            arguments: JSON.stringify(c.arguments),
          }))
          attempt.input = 320 + turnIndex * 110
          attempt.output = 95 + calls.length * 45
        } else {
          replyStatus = 'final'
          reasoning = step.reasoning
          finalResponse = step.finalResponse ?? step.content ?? '{}'
          content = finalResponse
          attempt.input = 400 + turnIndex * 90
          attempt.output = 120
        }
      } else {
        const prepared = buildHarnessRequest(
          host.options,
          systemPrompt,
          session.prompt,
          undefined,
          history,
          tools,
          allowedNames.length > 0,
        )
        const remainingMs = Math.max(1000, deadlineMs - (performance.now() - origin))
        const timer = new AbortController()
        const alarm = setTimeout(() => timer.abort(), remainingMs)
        try {
          const reply = await requestHarnessTurn(
            apiUrl,
            host.apiKey || '',
            prepared,
            allowedNames,
            budgets.maxToolCallsPerTurn,
            AbortSignal.any([host.signal, timer.signal]),
            attempt,
            () => {},
            host.send ?? fetch,
          )
          if (reply.status === 'tool_calls') {
            replyStatus = 'tool_calls'
            reasoning = reply.reasoning
            content = reply.content
            calls = reply.calls
            rawTurnData = reply.raw
          } else if (reply.status === 'ok') {
            replyStatus = 'final'
            reasoning = reply.reasoning ?? ''
            finalResponse = reply.response
            content = reply.response
          } else {
            replyStatus = 'error'
            reasoning = reply.reasoning ?? ''
            content = reply.response
            turnError =
              reply.status === 'tool_call'
                ? `工具调用违规（每轮最多 ${budgets.maxToolCallsPerTurn} 次且须在允许列表内）`
                : reply.status === 'truncated'
                  ? '输出达到长度上限被截断'
                  : reply.status === 'empty_response'
                    ? '模型返回空内容'
                    : '响应格式无效'
          }
        } catch (e) {
          if (host.signal.aborted) throw e
          if (timer.signal.aborted) {
            caseRun.state = 'timeout'
            caseRun.error = `单题超时（上限 ${budgets.timeoutSeconds} 秒）`
            break
          }
          replyStatus = 'error'
          turnError =
            e instanceof RequestError
              ? `HTTP ${e.code}`
              : e instanceof Error
                ? e.message
                : '请求失败'
        } finally {
          clearTimeout(alarm)
        }
      }

      caseRun.usage.input = addToken(caseRun.usage.input, attempt.input)
      caseRun.usage.output = addToken(caseRun.usage.output, attempt.output)

      if (replyStatus === 'error') {
        consecutiveErrors++
        const trace: TurnTrace = {
          index: turnIndex,
          startedAt: turnStartedAt,
          durationMs: Math.round(performance.now() - turnOrigin),
          attempt,
          reasoning,
          content,
          status: 'error',
          toolCalls: [],
          memorySnapshot: memory.snapshot(),
          vfsPaths: vfs.paths(),
          error: turnError,
        }
        caseRun.turns.push(trace)
        await syncAndEmit()
        caseRun.state = 'failed'
        caseRun.error = turnError
        break
      }

      if (replyStatus === 'final') {
        caseRun.finalText = finalResponse
        const trace: TurnTrace = {
          index: turnIndex,
          startedAt: turnStartedAt,
          durationMs: Math.round(performance.now() - turnOrigin),
          attempt,
          reasoning,
          content: finalResponse,
          status: 'final',
          toolCalls: [],
          memorySnapshot: memory.snapshot(),
          vfsPaths: vfs.paths(),
        }
        caseRun.turns.push(trace)
        caseRun.state = 'completed'
        await syncAndEmit()
        break
      }

      // Execute tool calls deterministically in call order (while allowing concurrent batching in one LLM turn)
      const callTraces: ToolCallTrace[] = []
      const turnCalls: HarnessTurn['calls'] = []
      let anyCallSucceeded = false
      for (const c of calls) {
        host.signal.throwIfAborted()
        const { trace, wireResult } = await executeToolCall(turnIndex, c)
        callTraces.push(trace)
        caseRun.usage.toolCalls++
        if (trace.ok) anyCallSucceeded = true
        turnCalls.push({
          call: c,
          result: {
            ...(wireResult as Record<string, unknown>),
            budget: {
              remainingTurns: Math.max(0, budgets.maxTurns - turnIndex),
              remainingSeconds: Math.max(0, Math.round(budgets.timeoutSeconds - elapsedSec())),
            },
          },
        })
      }

      if (anyCallSucceeded) consecutiveErrors = 0
      else consecutiveErrors++

      history.push({
        calls: turnCalls,
        reasoning,
        content,
        raw: rawTurnData,
      })

      caseRun.turns.push({
        index: turnIndex,
        startedAt: turnStartedAt,
        durationMs: Math.round(performance.now() - turnOrigin),
        attempt,
        reasoning,
        content,
        status: 'tool_calls',
        toolCalls: callTraces,
        memorySnapshot: memory.snapshot(),
        vfsPaths: vfs.paths(),
      })

      await syncAndEmit()

      if (submitted) {
        caseRun.state = 'completed'
        break
      }
      if (consecutiveErrors >= budgets.maxConsecutiveErrors) {
        caseRun.state = 'failed'
        caseRun.error = `连续 ${consecutiveErrors} 轮工具执行失败，触发熔断停止`
        break
      }
    }

    if (caseRun.state === 'running') {
      caseRun.state = 'completed'
      if (!submitted && !caseRun.finalText) {
        caseRun.error = `已达到最大轮次上限（${budgets.maxTurns} 轮）`
      }
    }
  } catch (e) {
    if (host.signal.aborted) {
      caseRun.state = 'aborted'
      caseRun.error = '用户已中止测试'
    } else {
      caseRun.state = 'failed'
      caseRun.error = e instanceof Error ? e.message : '运行器异常'
    }
  }

  // Always grade completed or timeout runs (using checkpoint fallback when timed out)
  if (caseRun.state === 'completed' || caseRun.state === 'timeout') {
    try {
      caseRun.grade = await session.grade({
        submission: caseRun.submission,
        finalText: caseRun.finalText,
        checkpoint: caseRun.checkpoint,
        vfs: vfs.snapshot(),
        memory: memory.snapshot(),
        facts,
        runJs: manifest.sandbox ? runJsInternal : undefined,
      })
    } catch (e) {
      caseRun.grade = {
        passed: false,
        score: 0,
        maxScore: 100,
        summary: e instanceof Error ? e.message : '评分器异常',
        checks: [],
      }
    }
  }

  caseRun.finishedAt = Date.now()
  caseRun.elapsedSeconds = Math.round(elapsedSec() * 100) / 100
  caseRun.facts = structuredClone(facts)
  caseRun.memory = memory.snapshot()
  caseRun.vfs = vfs.snapshot()
  caseRun.contentHash = await computeCaseHash(caseRun)
  await syncAndEmit()
  return caseRun
}

export async function createHarnessRun(opts: {
  scenario: HarnessScenario
  manifest: CapabilityManifest
  budgets: Partial<HarnessBudgets>
  mode: 'live' | 'demo'
  model: string
  api: Options['api']
  effort?: string
  baseUrl?: string
  name?: string
}): Promise<HarnessRunRecord> {
  const budgets = defaultBudgets(opts.budgets)
  const scenarioHash = await computeScenarioHash(opts.scenario)
  const harnessFingerprint = await computeHarnessFingerprint(scenarioHash, opts.manifest, budgets)
  const endpointHash =
    opts.mode === 'live' && opts.baseUrl
      ? await sha(endpoint(opts.baseUrl, opts.api, opts.model))
      : await sha('demo:' + opts.scenario.id)
  const now = Date.now()
  return {
    version: HARNESS_ENGINE_VERSION,
    id: crypto.randomUUID(),
    kind: 'harness',
    name:
      opts.name?.trim() ||
      `${opts.mode === 'demo' ? '离线演示' : opts.model} · ${opts.manifest.tier} · ${opts.scenario.title}`,
    created: now,
    updated: now,
    mode: opts.mode,
    scenarioId: opts.scenario.id,
    scenarioTitle: opts.scenario.title,
    scenarioHash,
    model: opts.mode === 'demo' ? 'demo-scripted-agent' : opts.model,
    api: opts.api,
    effort: opts.effort || '',
    endpointHash,
    manifest: opts.manifest,
    budgets,
    harnessFingerprint,
    state: 'running',
    cases: [],
    score: 0,
    maxScore: 0,
    passedCases: 0,
  }
}

export async function runHarnessScenario(
  run: HarnessRunRecord,
  scenario: HarnessScenario,
  host: HarnessRunHost & { onRunUpdate?: (run: HarnessRunRecord) => void | Promise<void> },
  caseIds?: string[],
): Promise<HarnessRunRecord> {
  const targetCases = caseIds?.length
    ? scenario.cases.filter((c) => caseIds.includes(c.id))
    : scenario.cases
  const current: HarnessRunRecord = structuredClone(run)
  current.state = 'running'

  for (const sc of targetCases) {
    if (host.signal.aborted) break
    const existingIdx = current.cases.findIndex((c) => c.caseId === sc.id)
    const updateRun = async (caseState: HarnessCaseRun) => {
      if (existingIdx >= 0) current.cases[existingIdx] = caseState
      else {
        const idx = current.cases.findIndex((c) => c.caseId === sc.id)
        if (idx >= 0) current.cases[idx] = caseState
        else current.cases.push(caseState)
      }
      current.updated = Date.now()
      const summarized = summarizeHarnessRun(current)
      Object.assign(current, summarized)
      await host.onRunUpdate?.(structuredClone(current))
    }

    await runHarnessCase(sc, current.manifest, current.budgets, {
      ...host,
      onCaseUpdate: updateRun,
    })
  }

  current.state = host.signal.aborted
    ? 'aborted'
    : current.cases.some((c) => c.state === 'failed')
      ? 'failed'
      : 'completed'
  current.updated = Date.now()
  const finalRun = summarizeHarnessRun(current)
  await host.onRunUpdate?.(structuredClone(finalRun))
  return finalRun
}
