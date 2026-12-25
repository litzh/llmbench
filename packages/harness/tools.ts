import { z } from 'zod'
import type { ToolDefinition } from '@llmbench/model'
import { ensure } from '@llmbench/common'
import type { Conversation } from './context/history.ts'
import { textBytes } from './context/measure.ts'
import type { TraceStore } from './trace/index.ts'
import { snapshot, type Environment, type Transaction } from './environment.ts'
import { submissionMode, type Submissions } from './submission.ts'
import type {
  Capability,
  DomainToolResult,
  HarnessCaseRun,
  HarnessConfig,
  HarnessTask,
  TaskSession,
} from './types.ts'

interface CommonRuntime extends Environment {
  result: HarnessCaseRun
  config: HarnessConfig
  trace: TraceStore
  conversation: Conversation
}

export type Runtime = CommonRuntime &
  (
    | { kind: 'task'; task: HarnessTask; session: TaskSession; submissions: Submissions }
    | {
        kind: 'chat'
        task?: never
        submissions?: never
        session: Pick<TaskSession, 'input' | 'phase' | 'advance' | 'tools'>
      }
  )

export function permissions(rt: Runtime) {
  const { session, config, budget } = rt
  const phase = session.phase
  const caps = { ...config.capabilities }
  for (const key of Object.keys(caps) as Capability[]) {
    if (phase.capabilities && !phase.capabilities.includes(key)) caps[key] = false
  }
  const mode = rt.kind === 'chat' ? 'text' : submissionMode(rt.task, rt.session, config)
  if (rt.kind === 'chat') caps.facts = false
  if (rt.kind === 'chat' || mode === 'none') caps.checkpoint = false
  if (!budget.jsLeft) caps.javascript = false
  return { caps, mode, phase }
}

interface Tool {
  definition: ToolDefinition
  capability?: Capability
  domain?: boolean
  usesJs?: boolean
  validate: (input: unknown) => Record<string, unknown>
  execute: (
    args: Record<string, unknown>,
    tx: Transaction,
  ) => DomainToolResult | Promise<DomainToolResult>
}

function definition(name: string, description: string, schema: z.ZodObject) {
  const { $schema, ...parameters } = z.toJSONSchema(schema, { target: 'draft-7', io: 'input' })
  return { name, description, parameters }
}

export function buildRegistry(rt: Runtime) {
  const { budget, session, facts } = rt
  const registry = new Map<string, Tool>()
  function add(name: string, tool: Tool) {
    ensure(/^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/.test(name), `无效工具名 ${name}`)
    ensure(!registry.has(name), `工具名冲突 ${name}`)
    registry.set(name, tool)
  }
  function builtin<T extends z.ZodRawShape>(
    name: string,
    capability: Capability,
    description: string,
    shape: T,
    invoke: (args: z.output<z.ZodObject<T>>, tx: Transaction) => unknown,
  ) {
    const schema = z.strictObject(shape)
    add(name, {
      capability,
      definition: definition(name, description, schema),
      validate: (args) => schema.parse(args),
      async execute(args, tx) {
        return { output: await invoke(args as z.output<z.ZodObject<T>>, tx) }
      },
    })
  }

  if (rt.kind === 'task') {
    for (const name of ['submit', 'checkpoint']) {
      const save = name === 'checkpoint'
      const schema = z.strictObject({ answer: rt.session.answerSchema })
      const description = save
        ? '暂存候选答案，仅验证格式，不判分。'
        : '正式交卷。有效提交立即结束本题。'
      add(name, {
        capability: save ? 'checkpoint' : undefined,
        definition: definition(name, description, schema),
        // Validate the answer inside Submissions so invalid candidates remain diagnosable.
        validate: (input) => z.record(z.string(), z.unknown()).parse(input),
        execute(args) {
          rt.submissions.tool(save, args, snapshot(rt.stores, facts))
          return { output: save ? { saved: true } : { submitted: true } }
        },
      })
    }
  }

  builtin('harness_status', 'status', '查看当前阶段、剩余预算和用量。', {}, () => {
    const { phase, caps } = permissions(rt)
    return {
      phase: phase.id,
      ...budget.feedback(),
      ...(caps.javascript ? { remainingJsCalls: budget.jsLeft } : {}),
      ...(caps.memory ? { memory: rt.stores.memory.stats() } : {}),
      ...(caps.workspace ? { workspace: rt.stores.vfs.stats() } : {}),
    }
  })
  builtin(
    'context_reset',
    'contextControl',
    rt.kind === 'chat'
      ? '本批结束后清除旧对话和摘要，保留当前用户消息、本轮完整交互和环境。'
      : '本批结束后清除旧对话和摘要，保留本轮完整交互、题面、试卷和环境。',
    {},
    () => {
      rt.conversation.schedule({ kind: 'reset' })
      return { scheduled: true, keepLastTurns: 1 }
    },
  )
  builtin(
    'context_compact',
    'contextControl',
    `提供摘要（最多 ${budget.limits.maxSummaryBytes} UTF-8 字节），本批结束后替换旧摘要并保留最近 N 轮，包含本轮，默认为 1。`,
    {
      summary: z.string().trim().min(1),
      keepLastTurns: z.int().min(1).max(budget.limits.maxTurns).optional(),
    },
    ({ summary, keepLastTurns = 1 }) => {
      ensure(textBytes(summary) <= budget.limits.maxSummaryBytes, '摘要字节数超出上限')
      rt.conversation.schedule({ kind: 'compact', summary, keepLastTurns })
      return { scheduled: true, keepLastTurns }
    },
  )
  const key = z.string().min(1)
  builtin(
    'memo_set',
    'memory',
    '写入或覆盖 JSON 记忆。',
    { key, value: z.unknown() },
    ({ key, value }, tx) => {
      tx.memoryDeltas.push(tx.memory.set(key, value))
      return { key, stats: tx.memory.stats() }
    },
  )
  builtin('memo_get', 'memory', '读取记忆，found 标记键是否存在。', { key }, ({ key }, tx) =>
    tx.memory.get(key),
  )
  builtin('memo_delete', 'memory', '删除记忆。', { key }, ({ key }, tx) => {
    const d = tx.memory.delete(key)
    if (d) tx.memoryDeltas.push(d)
    return { deleted: !!d }
  })
  const prefix = z.string().optional()
  builtin(
    'memo_list',
    'memory',
    '按前缀列出记忆键、大小和摘要。',
    { prefix },
    ({ prefix }, tx) => ({ entries: tx.memory.summary(120, prefix), stats: tx.memory.stats() }),
  )

  const positive = z.int().positive()
  builtin(
    'facts_list',
    'facts',
    '按 ID 升序读取事实，可按工具筛选。',
    {
      fromId: positive.optional(),
      limit: positive.max(100).optional(),
      tool: z.string().optional(),
    },
    ({ fromId = 1, limit = 20, tool }) => {
      const all = facts.filter((f) => f.id >= fromId && (!tool || f.tool === tool))
      return { facts: all.slice(0, limit), nextId: all[limit]?.id, total: facts.length }
    },
  )
  builtin(
    'facts_get',
    'facts',
    '按指定 ID 顺序读取事实。',
    { ids: z.array(positive).min(1).max(100) },
    ({ ids }) => ({ facts: ids.map((id) => facts[id - 1] ?? null) }),
  )

  const path = z.string().min(1)
  builtin(
    'run_js',
    'javascript',
    '执行同步 QuickJS 函数体，用 return 返回结果。code 与工作区 path 只能提供一项。',
    { code: z.string().min(1).optional(), path: path.optional() },
    async ({ code, path }, tx) => {
      ensure((code === undefined) !== (path === undefined), '请提供 code 或 path 其中一项')
      if (path !== undefined) ensure(permissions(rt).caps.workspace, '当前阶段不能执行工作区脚本')
      const res = await tx.runJs(code ?? tx.vfs.read(path!).content)
      ensure(res.ok, res.error || '脚本执行失败')
      return {
        value: res.value,
        logs: res.logs,
        memoryChanged: tx.memoryDeltas.map((d) => d.key),
        filesChanged: tx.vfsDeltas.map((d) => d.path),
      }
    },
  )
  builtin(
    'fs_list',
    'workspace',
    '列出目录中的文件、行数、大小与只读标记。',
    { prefix },
    ({ prefix }, tx) => tx.vfs.list(prefix),
  )
  builtin(
    'fs_read',
    'workspace',
    '按行号范围读取文本，行号从 1 开始。',
    { path, startLine: positive.optional(), endLine: positive.optional() },
    ({ path, startLine, endLine }, tx) => tx.vfs.read(path, startLine, endLine),
  )
  builtin(
    'fs_write',
    'workspace',
    '创建或覆盖可写文件。',
    { path, content: z.string() },
    ({ path, content }, tx) => {
      const d = tx.vfs.write(path, content)
      tx.vfsDeltas.push(d)
      return { op: d.op, path: d.path, beforeSize: d.beforeSize, afterSize: d.afterSize }
    },
  )
  builtin(
    'fs_patch',
    'workspace',
    '替换可写文件中唯一匹配的文本。',
    { path, oldText: z.string().min(1), newText: z.string() },
    ({ path, oldText, newText }, tx) => {
      const d = tx.vfs.patch(path, oldText, newText)
      tx.vfsDeltas.push(d)
      return { op: d.op, path: d.path, beforeSize: d.beforeSize, afterSize: d.afterSize }
    },
  )
  builtin('fs_delete', 'workspace', '删除可写文件。', { path }, ({ path }, tx) => {
    const d = tx.vfs.delete(path)
    if (d) tx.vfsDeltas.push(d)
    return { deleted: !!d }
  })

  for (const spec of session.tools ?? []) {
    const schema = spec.parameters.strict()
    add(spec.name, {
      domain: true,
      usesJs: spec.usesJs,
      definition: definition(spec.name, spec.description, schema),
      validate: (args) => schema.parse(args),
      execute(args, tx) {
        const { caps } = permissions(rt)
        return spec.execute(args, {
          turn: budget.usage.turns,
          signal: budget.signal,
          capabilities: caps,
          facts: caps.facts ? structuredClone(facts) : [],
          memorySnapshot: () => (caps.memory ? tx.memory.snapshot() : {}),
          vfsSnapshot: () => (caps.workspace ? tx.vfs.snapshot() : {}),
          runJs: spec.usesJs && caps.javascript ? (code) => tx.runJs(code) : undefined,
        })
      },
    })
    if (spec.defaultLimit !== undefined) budget.restrict(spec.name, spec.defaultLimit)
  }
  for (const name of rt.task?.requirements?.tools ?? []) {
    ensure(registry.get(name)?.domain, `题目缺少必要工具 ${name}`)
  }
  return registry
}

export function activeTools(rt: Runtime, registry: Map<string, Tool>) {
  const { caps, phase, mode } = permissions(rt)
  const allowed = new Map<string, Tool>()
  for (const [name, tool] of registry) {
    if (name === 'submit') {
      if (mode === 'tool' || mode === 'auto') allowed.set(name, tool)
      continue
    }
    if (rt.budget.finalTurn || !rt.budget.remaining(name)) continue
    if (tool.capability && !caps[tool.capability]) continue
    if (tool.domain && phase.tools && !phase.tools.includes(name)) continue
    if (tool.usesJs && !caps.javascript) continue
    if (name === 'run_js' && !caps.workspace) {
      const codeOnly = z.strictObject({ code: z.string().min(1) })
      allowed.set(name, {
        ...tool,
        definition: definition(name, '执行同步 QuickJS 函数体，用 return 返回结果。', codeOnly),
        validate: (input) => codeOnly.parse(input),
      })
    } else allowed.set(name, tool)
  }
  return allowed
}

export function advance(rt: Runtime) {
  const { session, budget } = rt
  session.advance?.({ finalTurn: budget.finalTurn, remaining: budget.remaining })
  rt.result.phase = session.phase.id
}
