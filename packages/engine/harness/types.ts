import { z } from 'zod'
import type { ChatExchange, HarnessTurn, ToolDefinition } from '../chat.ts'
import type { ApiProtocol, Attempt, Options } from '../types.ts'

export const HARNESS_ENGINE_VERSION = 4

export type TaskContent =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string }
  | { type: 'json'; value: unknown }

export interface HarnessConfig {
  capabilities: {
    contextControl: boolean
    status: boolean
    checkpoint: boolean
    memory: boolean
    facts: boolean
    javascript: boolean
    workspace: boolean
  }
  submission: { mode: 'auto' | 'text' | 'tool'; recoverOnTimeout: boolean }
  context: {
    strategy: 'full' | 'window' | 'budget' | 'stateless'
    keepLastTurns: number
    /** Text and tool definitions in UTF-8. Zero disables the hard limit. */
    maxInputBytes: number
    memoryInjection: 'manual' | 'index' | 'pinned' | 'full'
    pinnedKeys: string[]
    budgetFeedback: 'automatic' | 'onDemand' | 'hidden'
  }
  limits: HarnessBudgets
}
export type Capability = keyof HarnessConfig['capabilities']

export const harnessTiers = ['L0', 'L1', 'L2', 'L3', 'L4'] as const
export type HarnessTier = (typeof harnessTiers)[number]

export interface CapabilityManifest {
  tier: HarnessTier | 'custom'
  facts?: boolean
  /** Legacy projection. Does not control task permissions. */
  control: boolean
  /** L2: structured KV memory store */
  memory: boolean
  /** L3: stateless QuickJS sandbox with L2 KV bridge */
  sandbox: boolean
  /** L4: in-memory virtual filesystem (readonly + writable zones) */
  workspace: boolean
}

export interface HarnessBudgets {
  timeoutSeconds: number
  maxTurns: number
  /** Max tool calls allowed in a single assistant turn (1 = strict single call, >1 = ordered batch) */
  maxToolCallsPerTurn: number
  maxToolCalls: number
  maxTurnOutputBytes: number
  maxSummaryBytes: number
  maxToolOutputBytes: number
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
  facts: z.boolean().optional(),
  control: z.boolean(),
  memory: z.boolean(),
  sandbox: z.boolean(),
  workspace: z.boolean(),
})

export const harnessBudgetsSchema = z.strictObject({
  timeoutSeconds: z.number().int().min(10).max(3600).default(180),
  maxTurns: z.number().int().min(1).max(120).default(24),
  maxToolCallsPerTurn: z.number().int().min(1).max(16).default(4),
  maxToolCalls: z.number().int().min(0).max(2000).default(64),
  maxTurnOutputBytes: z.int().min(4096).max(4194304).default(24576),
  maxSummaryBytes: z.int().min(128).max(65536).default(4096),
  maxToolOutputBytes: z.number().int().min(256).max(1048576).default(8192),
  memoryMaxKeys: z.number().int().min(1).max(256).default(64),
  memoryMaxBytes: z.number().int().min(512).max(262144).default(32768),
  sandboxMaxCalls: z.number().int().min(1).max(100).default(16),
  sandboxTimeoutMs: z.number().int().min(50).max(5000).default(1000),
  sandboxMemoryBytes: z
    .number()
    .int()
    .min(1024 * 1024)
    .max(64 * 1024 * 1024)
    .default(16 * 1024 * 1024),
  sandboxMaxOutputBytes: z.number().int().min(256).max(65536).default(8192),
  vfsMaxFiles: z.number().int().min(1).max(200).default(40),
  vfsMaxBytes: z
    .number()
    .int()
    .min(1024)
    .max(4 * 1024 * 1024)
    .default(1024 * 1024),
  maxConsecutiveErrors: z.number().int().min(1).max(20).default(4),
  toolLimits: z
    .record(z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/), z.number().int().min(1).max(500))
    .optional(),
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

export const tierInfo: Record<HarnessTier, { label: string; short: string; description: string }> =
  {
    L0: {
      label: 'L0 · 无辅助',
      short: '仅题目接口',
      description: '保留题目要求的交互与作答方式，关闭所有辅助能力。',
    },
    L1: {
      label: 'L1 · 基础控制',
      short: '状态与暂存',
      description: '增加状态查询、预算反馈和超时可恢复的暂存答案。',
    },
    L2: {
      label: 'L2 · 结构化记忆',
      short: '+ 记忆与事实',
      description: '在 L1 基础上增加精确键值记忆（KV）与只读事实账本，支持长程状态追踪。',
    },
    L3: {
      label: 'L3 · 精确计算',
      short: '+ QuickJS 沙箱',
      description:
        '在 L2 基础上增加无状态受限 QuickJS 沙箱，支持脚本内读写 L2 键值与只读读取事实。',
    },
    L4: {
      label: 'L4 · 虚拟工作区',
      short: '+ 虚拟文件系统',
      description:
        '在 L3 基础上增加内存虚拟文件系统（只读素材区 + 可写工作区），支持多文件开发与交付。',
    },
  }

export interface HarnessFact {
  id: number
  turn: number
  callId?: string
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
  beforeRef?: string
  afterRef?: string
  /** Transient on the worker boundary. Replaced by artifact references before persistence. */
  before?: VfsFile
  after?: VfsFile
  beforeSize?: number
  afterSize?: number
}

export interface ToolCallTrace {
  id: string
  name: string
  arguments: string
  skipped?: boolean
  errorCode?: string
  parsedArgs?: unknown
  ok: boolean
  output: unknown
  error?: string
  durationMs: number
  memoryDeltas?: MemoryDelta[]
  vfsDeltas?: VfsDelta[]
}

export interface BudgetSnapshot {
  remainingMs: number
  remainingTurns: number
  remainingCalls: number
  remainingJsCalls: number
  toolLimits: Record<string, number>
}
export interface ContextSnapshot {
  chat?: { included: string[]; excluded: string[]; refs: string[] }
  strategy: HarnessConfig['context']['strategy']
  source: HarnessRunRecord['mode']
  systemPrompt: string
  materialRefs: string[]
  toolRefs: string[]
  includedTurns: number[]
  excludedTurns: number[]
  exclusions: { turn: number; reason: 'reset' | 'compact' | 'window' | 'budget' | 'stateless' }[]
  memoryRef?: string
  summary?: string
  inputBytes: number
  imageCount: number
  imageBytes: number
  requestBytes: number
  maxInputBytes: number
  sections: { name: string; bytes: number }[]
  protocolRef?: string
  paperId?: string
}
export interface ResolvedContext {
  chat?: ChatExchange[]
  snapshot: ContextSnapshot
  content: TaskContent[]
  tools: ToolDefinition[]
  memory?: unknown
  history: HarnessTurn[]
  protocol?: unknown
}
export type ManualDecision =
  { calls: Array<{ name: string; arguments: Record<string, unknown> }> } | { text: string }
export interface ManualView {
  caseId: string
  title: string
  turn: number
  phase: string
  mode: 'text' | 'tool' | 'auto' | 'none'
  maxCalls: number
  budget: BudgetSnapshot
  context: ResolvedContext
  environment: TaskEnvironment
}
export interface TurnTrace {
  context?: ContextSnapshot
  budgetBefore?: BudgetSnapshot
  budgetAfter?: BudgetSnapshot
  phaseAfter?: string
  factCount?: number
  manualWaitMs?: number
  /** First-turn queueing is outside the task deadline. Later throttling consumes task time. */
  requestWaitMs?: number
  index: number
  startedAt: number
  durationMs: number
  attempt: Attempt
  reasoning: string
  content: string
  phase?: string
  availableTools?: string[]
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
  chargedToolCalls?: number
  proposedCalls?: number
  rejectedCalls?: number
  skippedCalls?: number
  meteredTurns?: number
  jsCalls: number
  memoryOps: number
  vfsOps: number
}

export interface Checkpoint {
  turn: number
  atMs: number
  answer: unknown
  valid: boolean
  phase: string
  paperId?: string
  error?: string
}

export interface HarnessCaseRun {
  /** Serializable observations from the task, independent of the mutable environment. */
  evidence?: unknown
  artifacts?: Record<string, unknown>
  initialFiles?: Record<string, string>
  selfTest?: { passed: boolean; checks: SelfTestAssertion[] }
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
  termination?: Termination
  answerSource?: 'text' | 'submit' | 'checkpoint'
  gradingError?: string
  recoveredEnvironment?: TaskEnvironment
  checkpoints?: Checkpoint[]
  checkpoint?: string
  submission?: unknown
  finalText?: string
  grade?: HarnessGrade
  usage: HarnessUsageTotals
  error?: string
  contentHash?: string
  mergedFrom?: string
}

export interface AgentHistory {
  content: TaskContent[]
  caseRun: HarnessCaseRun
}

export interface AgentMessage {
  caseId: string
  content: TaskContent[]
  options: Options
  config: HarnessConfig
  systemPrompt: string
  endpointHash: string
}

export interface AgentState {
  systemPrompt: string
  messages: AgentMessage[]
  /** Completed user/assistant pairs still eligible for the next request. */
  retained: string[]
  summary?: string
  initialFiles?: Record<string, VfsFile>
}

export interface AgentSession extends HarnessRunRecord {
  chat: AgentState
  config: HarnessConfig
  mode: 'live'
}

export interface HarnessRunRecord {
  chat?: AgentState
  /** Additional instructions shared by all cases in a test project. */
  systemPrompt?: string
  version: number
  id: string
  kind: 'harness'
  name: string
  created: number
  updated: number
  mode: 'live' | 'demo' | 'manual'
  scenarioId: string
  scenarioTitle: string
  scenarioHash: string
  model: string
  api: ApiProtocol
  effort: string
  endpointHash: string
  manifest: CapabilityManifest
  budgets: HarnessBudgets
  config?: HarnessConfig
  modelFingerprint?: string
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
  allowMemory?: boolean
  allowFacts?: boolean
  assets?: Record<string, string>
  vfsLimits?: { maxFiles: number; maxBytes: number }
  readonlyPrefixes?: string[]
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
  nextFiles?: Record<string, VfsFile>
  vfsDeltas?: VfsDelta[]
  nextMemory: Record<string, unknown>
}

export type JsSandboxExecutor = (req: JsExecRequest, signal: AbortSignal) => Promise<JsExecResult>

export interface DomainToolContext {
  turn: number
  capabilities: HarnessConfig['capabilities']
  signal: AbortSignal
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
}

export interface DomainToolSpec {
  name: string
  description: string
  parameters: z.ZodObject
  defaultLimit?: number
  usesJs?: boolean
  execute: (
    args: Record<string, unknown>,
    ctx: DomainToolContext,
  ) => Promise<DomainToolResult> | DomainToolResult
}

export type Termination =
  | 'submitted'
  | 'text'
  | 'timeout'
  | 'aborted'
  | 'request_timeout'
  | 'request_error'
  | 'protocol_error'
  | 'truncated'
  | 'invalid_answer'
  | 'missing_submission'
  | 'stage_incomplete'
  | 'turn_limit'
  | 'tool_limit'
  | 'consecutive_errors'
  | 'demo_exhausted'
  | 'task_error'
  | 'context_overflow'

export interface TaskInput {
  content: TaskContent[]
  /** Only explicitly authorised assets are exposed to scripts via ASSETS. */
  assets?: Array<{ name: string; content: string; model: boolean; javascript: boolean }>
}
export interface TaskPhase {
  id: string
  /** Unspecified lists inherit all enabled capabilities or task tools. */
  capabilities?: Capability[]
  tools?: string[]
  submission?: 'none' | 'text' | 'tool' | 'auto'
  paperId?: string
  /** Public material that must remain visible throughout this phase. */
  material?: TaskContent[]
}
export interface TaskEnvironment {
  vfs: Record<string, VfsFile>
  memory: Record<string, unknown>
  facts: readonly HarnessFact[]
}
export interface TaskSession {
  input: TaskInput
  evidence?: () => unknown
  readonly phase: TaskPhase
  initialFiles?: Record<string, VfsFile>
  tools?: DomainToolSpec[]
  /** Called before each request and after each processed action. */
  advance?: (budget: { finalTurn: boolean; remaining: (name: string) => number }) => void
  answerSchema: z.ZodType
  parseText?: (text: string) => unknown
  /** Check delivery format and file presence without revealing correctness. */
  validateSubmission?: (answer: unknown, env: TaskEnvironment) => string | undefined
  grade: (
    input: TaskEnvironment & {
      submission: unknown
      sandbox?: JsSandboxExecutor
      runJs: (code: string) => Promise<JsExecResult>
    },
  ) => Promise<HarnessGrade> | HarnessGrade
}

export interface SelfTestAssertion {
  name: string
  passed: boolean
  detail?: string
  turn?: number
}
export interface DemoView extends TaskEnvironment {
  turns: TurnTrace[]
  facts: HarnessFact[]
  phase: TaskPhase
}
export interface DemoScriptStep {
  decide?: (view: DemoView) => Partial<DemoScriptStep>
  check?: (view: DemoView) => SelfTestAssertion[]
  answer?: unknown
  reasoning: string
  content?: string
  calls?: Array<{ name: string; arguments: Record<string, unknown> }>
  finalResponse?: string
}

export interface TaskRequirements {
  tools?: string[]
  capabilities?: Capability[]
  description?: string
  minTurns?: number
  submission?: 'text' | 'tool'
}
export interface HarnessTask {
  version?: string
  id: string
  title: string
  summary?: string
  requirements?: TaskRequirements
  createSession: (capabilities: HarnessConfig['capabilities']) => TaskSession
  /** Optional offline scripted demo that exercises the real tools, QuickJS sandbox, L2 KV, and L4 VFS */
  demoScript?: (
    capabilities: HarnessConfig['capabilities'],
    maxToolCallsPerTurn: number,
  ) => DemoScriptStep[]
}

export type HarnessScenarioCase = HarnessTask

export interface HarnessScenario {
  id: string
  title: string
  tagline: string
  description: string
  recommendedTier: HarnessTier
  tags: string[]
  cases: HarnessScenarioCase[]
}
