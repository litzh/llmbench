import { z } from 'zod'
import type { ApiProtocol, Attempt } from '../types.ts'
import type { ToolDefinition } from '../chat.ts'

export const HARNESS_ENGINE_VERSION = 1

export const harnessTiers = ['L0', 'L1', 'L2', 'L3', 'L4'] as const
export type HarnessTier = (typeof harnessTiers)[number]

export interface CapabilityManifest {
  tier: HarnessTier | 'custom'
  /** L1: status/budget feedback, checkpoint, explicit submit & phase lock */
  control: boolean
  /** L2: structured KV memory store + readonly fact ledger */
  memory: boolean
  /** L3: stateless QuickJS sandbox with L2 KV bridge */
  sandbox: boolean
  /** L4: in-memory virtual filesystem (readonly + writable zones) */
  workspace: boolean
}

export interface HarnessBudgets {
  timeoutSeconds: number
  maxTurns: number
  /** Max tool calls allowed in a single assistant turn (1 = strict single call, >1 = concurrent batch) */
  maxToolCallsPerTurn: number
  memoryMaxKeys: number
  memoryMaxBytes: number
  sandboxMaxCalls: number
  sandboxTimeoutMs: number
  sandboxMemoryBytes: number
  sandboxMaxOutputBytes: number
  vfsMaxFiles: number
  vfsMaxBytes: number
  maxConsecutiveErrors: number
  toolLimits?: Record<string, number>
}

export const capabilityManifestSchema = z.object({
  tier: z.enum(['L0', 'L1', 'L2', 'L3', 'L4', 'custom']),
  control: z.boolean(),
  memory: z.boolean(),
  sandbox: z.boolean(),
  workspace: z.boolean(),
})

export const harnessBudgetsSchema = z.object({
  timeoutSeconds: z.number().int().min(10).max(3600).default(180),
  maxTurns: z.number().int().min(1).max(120).default(24),
  maxToolCallsPerTurn: z.number().int().min(1).max(16).default(4),
  memoryMaxKeys: z.number().int().min(1).max(256).default(32),
  memoryMaxBytes: z.number().int().min(512).max(262144).default(16384),
  sandboxMaxCalls: z.number().int().min(1).max(100).default(12),
  sandboxTimeoutMs: z.number().int().min(50).max(5000).default(800),
  sandboxMemoryBytes: z.number().int().min(1024 * 1024).max(64 * 1024 * 1024).default(8 * 1024 * 1024),
  sandboxMaxOutputBytes: z.number().int().min(256).max(65536).default(4096),
  vfsMaxFiles: z.number().int().min(1).max(200).default(40),
  vfsMaxBytes: z.number().int().min(1024).max(4 * 1024 * 1024).default(512 * 1024),
  maxConsecutiveErrors: z.number().int().min(1).max(20).default(4),
  toolLimits: z.record(z.string(), z.number().int().min(1).max(500)).optional(),
})

export function manifestForTier(tier: HarnessTier): CapabilityManifest {
  return {
    tier,
    control: tier !== 'L0',
    memory: tier === 'L2' || tier === 'L3' || tier === 'L4',
    sandbox: tier === 'L3' || tier === 'L4',
    workspace: tier === 'L4',
  }
}

export function inferTier(m: Omit<CapabilityManifest, 'tier'>): HarnessTier | 'custom' {
  if (!m.control && !m.memory && !m.sandbox && !m.workspace) return 'L0'
  if (m.control && !m.memory && !m.sandbox && !m.workspace) return 'L1'
  if (m.control && m.memory && !m.sandbox && !m.workspace) return 'L2'
  if (m.control && m.memory && m.sandbox && !m.workspace) return 'L3'
  if (m.control && m.memory && m.sandbox && m.workspace) return 'L4'
  return 'custom'
}

export function defaultBudgets(overrides: Partial<HarnessBudgets> = {}): HarnessBudgets {
  return harnessBudgetsSchema.parse(overrides)
}

export const tierInfo: Record<
  HarnessTier,
  { label: string; short: string; description: string }
> = {
  L0: {
    label: 'L0 · 裸考',
    short: '无工具',
    description: '单轮直出，不提供任何工具、记忆或计算环境。',
  },
  L1: {
    label: 'L1 · 基础控制',
    short: '控制 + 领域工具',
    description: '提供计时/配额状态、暂存、显式提交与评测最小领域交互工具。',
  },
  L2: {
    label: 'L2 · 结构化记忆',
    short: '+ KV 记忆',
    description: '在 L1 基础上增加精确键值记忆（KV）与只读事实账本，支持长程状态追踪。',
  },
  L3: {
    label: 'L3 · 精确计算',
    short: '+ QuickJS 沙箱',
    description: '在 L2 基础上增加无状态受限 QuickJS 沙箱，支持脚本内读写 L2 键值与只读读取事实。',
  },
  L4: {
    label: 'L4 · 虚拟工作区',
    short: '+ 虚拟文件系统',
    description: '在 L3 基础上增加内存虚拟文件系统（只读素材区 + 可写工作区），支持多文件开发与交付。',
  },
}

export interface HarnessFact {
  id: number
  turn: number
  tool: string
  input: unknown
  output: unknown
  atMs: number
}

export interface MemoryDelta {
  op: 'set' | 'delete'
  key: string
  before?: unknown
  after?: unknown
  source: 'tool' | 'js'
}

export interface VfsFile {
  content: string
  readonly: boolean
}

export interface VfsDelta {
  op: 'write' | 'patch' | 'delete'
  path: string
  beforeSize?: number
  afterSize?: number
}

export interface ToolCallTrace {
  id: string
  name: string
  arguments: string
  parsedArgs?: unknown
  ok: boolean
  output: unknown
  error?: string
  durationMs: number
  memoryDeltas?: MemoryDelta[]
  vfsDeltas?: VfsDelta[]
}

export interface TurnTrace {
  index: number
  startedAt: number
  durationMs: number
  attempt: Attempt
  reasoning: string
  content: string
  status: 'tool_calls' | 'final' | 'error'
  toolCalls: ToolCallTrace[]
  memorySnapshot: Record<string, unknown>
  vfsPaths: string[]
  error?: string
}

export interface HarnessGrade {
  passed: boolean
  score: number
  maxScore: number
  summary: string
  checks: Array<{ name: string; passed: boolean; detail?: string }>
}

export interface HarnessUsageTotals {
  input: number | null
  output: number | null
  turns: number
  toolCalls: number
  jsCalls: number
  memoryOps: number
  vfsOps: number
}

export interface HarnessCaseRun {
  caseId: string
  title: string
  state: 'running' | 'completed' | 'failed' | 'timeout' | 'aborted'
  startedAt: number
  finishedAt?: number
  elapsedSeconds: number
  phase: string
  turns: TurnTrace[]
  facts: HarnessFact[]
  memory: Record<string, unknown>
  vfs: Record<string, VfsFile>
  checkpoint?: string
  submission?: unknown
  finalText?: string
  grade?: HarnessGrade
  usage: HarnessUsageTotals
  error?: string
  contentHash?: string
  mergedFrom?: string
}

export interface HarnessRunRecord {
  version: number
  id: string
  kind: 'harness'
  name: string
  created: number
  updated: number
  mode: 'live' | 'demo'
  scenarioId: string
  scenarioTitle: string
  scenarioHash: string
  model: string
  api: ApiProtocol
  effort: string
  endpointHash: string
  manifest: CapabilityManifest
  budgets: HarnessBudgets
  harnessFingerprint: string
  state: 'running' | 'completed' | 'paused' | 'failed' | 'aborted'
  cases: HarnessCaseRun[]
  score: number
  maxScore: number
  passedCases: number
  mergedFrom?: string[]
}

export interface JsExecRequest {
  code: string
  facts: HarnessFact[]
  memory: Record<string, unknown>
  memoryLimits: { maxKeys: number; maxBytes: number }
  allowMemoryWrite: boolean
  files?: Record<string, VfsFile>
  timeoutMs: number
  memoryBytes: number
  maxOutputBytes: number
}

export interface JsExecResult {
  ok: boolean
  value?: unknown
  logs: string[]
  error?: string
  durationMs: number
  memoryDeltas: MemoryDelta[]
  nextMemory: Record<string, unknown>
}

export type JsSandboxExecutor = (
  req: JsExecRequest,
  signal: AbortSignal,
) => Promise<JsExecResult>

export interface DomainToolContext {
  turn: number
  manifest: CapabilityManifest
  facts: readonly HarnessFact[]
  memorySnapshot: () => Record<string, unknown>
  vfsSnapshot: () => Record<string, VfsFile>
  runJs?: (code: string) => Promise<JsExecResult>
}

export interface DomainToolResult {
  output: unknown
  recordFact?: boolean
  factInput?: unknown
  factOutput?: unknown
  lockDomainProbing?: boolean
}

export interface DomainToolSpec {
  definition: ToolDefinition
  /** If true, this tool is closed when phase becomes 'exam' / locked */
  probing?: boolean
  /** Default per-case call limit (can be overridden by budgets.toolLimits) */
  defaultLimit?: number
  execute: (args: Record<string, unknown>, ctx: DomainToolContext) => Promise<DomainToolResult> | DomainToolResult
}

export interface DomainSession {
  phase: string
  prompt: string
  initialFiles?: Record<string, VfsFile>
  tools: () => DomainToolSpec[]
  grade: (input: {
    submission?: unknown
    finalText?: string
    checkpoint?: string
    vfs: Record<string, VfsFile>
    memory: Record<string, unknown>
    facts: readonly HarnessFact[]
    runJs?: (code: string) => Promise<JsExecResult>
  }) => Promise<HarnessGrade> | HarnessGrade
}

export interface DemoScriptStep {
  reasoning: string
  content?: string
  calls?: Array<{ name: string; arguments: Record<string, unknown> }>
  finalResponse?: string
}

export interface HarnessScenarioCase {
  id: string
  title: string
  summary: string
  createSession: (manifest: CapabilityManifest) => DomainSession
  /** Optional offline scripted demo that exercises the real tools, QuickJS sandbox, L2 KV, and L4 VFS */
  demoScript?: (manifest: CapabilityManifest, maxToolCallsPerTurn: number) => DemoScriptStep[]
}

export interface HarnessScenario {
  id: string
  title: string
  tagline: string
  description: string
  recommendedTier: HarnessTier
  tags: string[]
  cases: HarnessScenarioCase[]
}
