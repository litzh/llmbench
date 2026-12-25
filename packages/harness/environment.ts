import { ensure } from '@llmbench/common'
import { Budget } from './budget.ts'
import { MemoryStore } from './memory.ts'
import {
  defaultBudgets,
  type HarnessConfig,
  type HarnessFact,
  type JsExecResult,
  type JsSandboxExecutor,
  type MemoryDelta,
  type TaskEnvironment,
  type TaskSession,
  type VfsDelta,
} from './types.ts'
import { VirtualFS, normalizeVfsPath } from './vfs.ts'

const protectedPaths = ['assets']

export function initialStores(
  config: HarnessConfig,
  session: Pick<TaskSession, 'initialFiles'>,
  previous?: Pick<TaskEnvironment, 'memory' | 'vfs'>,
) {
  const limits = config.limits
  const memory = new MemoryStore(
    { maxKeys: limits.memoryMaxKeys, maxBytes: limits.memoryMaxBytes },
    previous?.memory,
  )
  const vfs = new VirtualFS(
    { maxFiles: limits.vfsMaxFiles, maxBytes: limits.vfsMaxBytes },
    previous?.vfs ?? (config.capabilities.workspace ? session.initialFiles : undefined),
    0,
    protectedPaths,
  )
  return { memory, vfs }
}

export function snapshot(
  stores: ReturnType<typeof initialStores>,
  facts: HarnessFact[],
): TaskEnvironment {
  return {
    memory: stores.memory.snapshot(),
    vfs: stores.vfs.snapshot(),
    facts: structuredClone(facts),
  }
}

export interface Environment {
  stores: ReturnType<typeof initialStores>
  facts: HarnessFact[]
  assets?: Record<string, string>
  sandbox: JsSandboxExecutor
  budget: Budget
}

// Writes are staged per action, so failed task tools cannot leak nested JS changes.
export class Transaction {
  memory: MemoryStore
  vfs: VirtualFS
  readonly memoryDeltas: MemoryDelta[] = []
  readonly vfsDeltas: VfsDelta[] = []
  private readonly env: Environment
  private readonly caps: HarnessConfig['capabilities']

  constructor(env: Environment, caps: HarnessConfig['capabilities']) {
    this.env = env
    this.caps = caps
    const { memory, vfs } = env.stores
    this.memory = new MemoryStore(memory.limits, memory.snapshot(), memory.operations)
    this.vfs = new VirtualFS(vfs.limits, vfs.snapshot(), vfs.operations, protectedPaths)
  }

  async runJs(code: string): Promise<JsExecResult> {
    const { budget, sandbox, facts, assets } = this.env
    const { memory, workspace } = this.caps
    const { limits } = budget
    ensure(this.caps.javascript, '当前阶段禁止 JavaScript')
    const files = workspace ? this.vfs.snapshot() : undefined
    const input = {
      code,
      allowMemory: memory,
      allowMemoryWrite: memory,
      allowFacts: this.caps.facts,
      facts: this.caps.facts ? structuredClone(facts) : [],
      memory: memory ? this.memory.snapshot() : {},
      memoryLimits: this.memory.limits,
      assets: structuredClone(assets),
      files: structuredClone(files),
      vfsLimits: this.vfs.limits,
      readonlyPrefixes: protectedPaths,
      memoryBytes: limits.sandboxMemoryBytes,
      maxOutputBytes: limits.sandboxMaxOutputBytes,
      timeoutMs: Math.min(limits.sandboxTimeoutMs, budget.remainingMs),
    }
    budget.startJs()
    const started = budget.elapsedMs
    const signal = AbortSignal.any([budget.signal, AbortSignal.timeout(input.timeoutMs)])
    let result: JsExecResult
    try {
      result = await budget.wait(sandbox(input, signal), signal)
    } catch (e) {
      budget.guard()
      if (signal.aborted) throw new Error('脚本执行超时')
      throw e
    }
    if (!result.ok) return result
    // Validate both returned snapshots before publishing either one.
    if (files) {
      ensure(result.nextFiles, '沙箱未返回工作区快照')
      for (const [path, file] of Object.entries(files)) {
        if (file.readonly)
          ensure(
            result.nextFiles[path]?.readonly && result.nextFiles[path].content === file.content,
            '脚本尝试修改只读文件',
          )
      }
      for (const [path, file] of Object.entries(result.nextFiles)) {
        ensure(normalizeVfsPath(path) === path, '工作区路径未规范化')
        ensure(
          typeof file.content === 'string' && typeof file.readonly === 'boolean',
          '工作区结果无效',
        )
        if (!files[path]?.readonly)
          ensure(
            !file.readonly && path !== 'assets' && !path.startsWith('assets/'),
            '脚本尝试修改只读路径',
          )
      }
    }
    const nextMemory = memory
      ? new MemoryStore(
          this.memory.limits,
          result.nextMemory,
          this.memory.operations + result.memoryDeltas.length,
        )
      : this.memory
    const nextVfs = files
      ? new VirtualFS(
          this.vfs.limits,
          result.nextFiles,
          this.vfs.operations + (result.vfsDeltas?.length ?? 0),
          protectedPaths,
        )
      : this.vfs
    budget.guard()
    ensure(budget.elapsedMs - started < input.timeoutMs, '脚本执行超时')
    this.memory = nextMemory
    this.vfs = nextVfs
    if (memory) this.memoryDeltas.push(...result.memoryDeltas)
    if (workspace) this.vfsDeltas.push(...(result.vfsDeltas ?? []))
    return result
  }

  commit() {
    this.env.budget.guard()
    this.env.stores = { memory: this.memory, vfs: this.vfs }
  }
}

// A grader gets a fresh, non-committing sandbox. Student limits and time no longer apply.
export function gradingSandbox(
  frozen: TaskEnvironment,
  sandbox: JsSandboxExecutor,
  signal: AbortSignal,
) {
  const limits = defaultBudgets()
  let calls = 0
  return async (code: string) => {
    ensure(++calls <= limits.sandboxMaxCalls, '评分脚本调用次数已用尽')
    return sandbox(
      {
        code,
        facts: structuredClone([...frozen.facts]),
        allowFacts: true,
        memory: structuredClone(frozen.memory),
        allowMemory: true,
        allowMemoryWrite: false,
        memoryLimits: { maxKeys: 256, maxBytes: 262144 },
        files: structuredClone(frozen.vfs),
        vfsLimits: { maxFiles: 200, maxBytes: 4 * 1024 * 1024 },
        readonlyPrefixes: protectedPaths,
        timeoutMs: limits.sandboxTimeoutMs,
        memoryBytes: limits.sandboxMemoryBytes,
        maxOutputBytes: limits.sandboxMaxOutputBytes,
      },
      signal,
    )
  }
}
