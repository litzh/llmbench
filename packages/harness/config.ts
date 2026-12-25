import { z } from 'zod'
import { canonical, sha } from '@llmbench/common'
import {
  defaultBudgets,
  HARNESS_ENGINE_VERSION,
  harnessBudgetsSchema,
  harnessTiers,
  manifestForTier,
  type CapabilityManifest,
  type HarnessBudgets,
  type HarnessConfig,
  type HarnessScenario,
  type HarnessTask,
  type HarnessTier,
} from './types.ts'

export const harnessConfigSchema = z
  .strictObject({
    capabilities: z.strictObject({
      contextControl: z.boolean().default(false),
      status: z.boolean(),
      checkpoint: z.boolean(),
      memory: z.boolean(),
      facts: z.boolean(),
      javascript: z.boolean(),
      workspace: z.boolean(),
    }),
    submission: z.strictObject({
      mode: z.enum(['auto', 'text', 'tool']),
      recoverOnTimeout: z.boolean(),
    }),
    context: z.strictObject({
      strategy: z.enum(['full', 'window', 'stateless', 'budget']),
      keepLastTurns: z.int().min(1).max(120).default(4),
      maxInputBytes: z.int().min(0).max(16777216).default(0),
      memoryInjection: z.enum(['manual', 'index', 'pinned', 'full']).default('manual'),
      pinnedKeys: z
        .array(z.string().regex(/^[a-zA-Z0-9_.:/-]{1,64}$/))
        .max(256)
        .default([]),
      budgetFeedback: z.enum(['automatic', 'onDemand', 'hidden']),
    }),
    limits: harnessBudgetsSchema,
  })
  .superRefine((c, ctx) => {
    const { strategy, maxInputBytes, memoryInjection, pinnedKeys } = c.context
    if (strategy === 'budget' && !maxInputBytes)
      ctx.addIssue({
        code: 'custom',
        message: '容量策略需要指定输入上限',
        path: ['context', 'maxInputBytes'],
      })
    if (!c.capabilities.memory && (memoryInjection === 'pinned' || memoryInjection === 'full'))
      ctx.addIssue({
        code: 'custom',
        message: '注入记忆内容需要开启键值记忆',
        path: ['context', 'memoryInjection'],
      })
    if (
      memoryInjection === 'pinned' &&
      (!pinnedKeys.length || new Set(pinnedKeys).size !== pinnedKeys.length)
    )
      ctx.addIssue({
        code: 'custom',
        message: '请指定至少一个不重复的记忆键',
        path: ['context', 'pinnedKeys'],
      })
    if (!c.capabilities.checkpoint && c.submission.recoverOnTimeout)
      ctx.addIssue({
        code: 'custom',
        message: '超时恢复需要开启暂存答案',
        path: ['submission', 'recoverOnTimeout'],
      })
    if (c.context.budgetFeedback === 'onDemand' && !c.capabilities.status)
      ctx.addIssue({
        code: 'custom',
        message: '按需反馈需要开启状态查询',
        path: ['capabilities', 'status'],
      })
    if (c.context.budgetFeedback === 'hidden' && c.capabilities.status)
      ctx.addIssue({
        code: 'custom',
        message: '隐藏预算时请关闭状态查询',
        path: ['capabilities', 'status'],
      })
    if (c.limits.toolLimits?.submit !== undefined)
      ctx.addIssue({
        code: 'custom',
        message: '交卷不计入工具额度',
        path: ['limits', 'toolLimits', 'submit'],
      })
  })
  .transform((config) => {
    // A preset can be edited by turning off memory alone. Suppress its default index too.
    if (!config.capabilities.memory) config.context.memoryInjection = 'manual'
    return config
  })

// Boundary for callers of the original prototype. No permission checks use the tier label.
export function configFromManifest(
  m: CapabilityManifest,
  limits: Partial<HarnessBudgets> = {},
): HarnessConfig {
  return {
    capabilities: {
      contextControl: false,
      status: m.control,
      checkpoint: m.control,
      memory: m.memory,
      facts: m.facts ?? m.memory,
      javascript: m.sandbox,
      workspace: m.workspace,
    },
    submission: { mode: m.control ? 'auto' : 'text', recoverOnTimeout: m.control },
    context: {
      strategy: 'full',
      keepLastTurns: 4,
      maxInputBytes: 0,
      memoryInjection: 'manual',
      pinnedKeys: [],
      budgetFeedback: m.control ? 'automatic' : 'hidden',
    },
    limits: defaultBudgets(limits),
  }
}

export function presetForTier(tier: HarnessTier): HarnessConfig {
  const config = configFromManifest(manifestForTier(tier))
  if (config.capabilities.memory) config.context.memoryInjection = 'index'
  return config
}

export function inferPreset(config: HarnessConfig): HarnessTier | 'custom' {
  const shape = ({ capabilities, submission, context }: HarnessConfig) =>
    canonical({ capabilities, submission, context })
  return harnessTiers.find((tier) => shape(presetForTier(tier)) === shape(config)) ?? 'custom'
}

export function manifestForConfig(config: HarnessConfig): CapabilityManifest {
  const c = config.capabilities
  return {
    tier: inferPreset(config),
    control: c.status || c.checkpoint,
    memory: c.memory,
    facts: c.facts,
    sandbox: c.javascript,
    workspace: c.workspace,
  }
}

export function taskConfigErrors(
  config: HarnessConfig,
  task: Pick<HarnessTask, 'title' | 'requirements'>,
) {
  const errors: string[] = []
  const req = task.requirements
  for (const name of req?.capabilities ?? []) {
    if (!config.capabilities[name]) errors.push(`${task.title} 需要开启 ${name}`)
  }
  if (
    req?.submission &&
    config.submission.mode !== 'auto' &&
    req.submission !== config.submission.mode
  )
    errors.push(`${task.title} 需要 ${req.submission} 交卷`)
  if (req?.minTurns && req.minTurns > config.limits.maxTurns)
    errors.push(`${task.title} 至少需要 ${req.minTurns} 轮`)
  return errors
}

export function validateHarnessConfig(config: HarnessConfig, scenario?: HarnessScenario): string[] {
  const result = harnessConfigSchema.safeParse(config)
  if (!result.success)
    return result.error.issues.map((issue) => `${issue.path.join('.')} ${issue.message}`)
  return scenario?.cases.flatMap((task) => taskConfigErrors(result.data, task)) ?? []
}

export async function computeHarnessFingerprint(config: HarnessConfig): Promise<string>
export async function computeHarnessFingerprint(
  scenarioHash: string,
  manifest: CapabilityManifest,
  budgets: HarnessBudgets,
): Promise<string>
export async function computeHarnessFingerprint(
  input: string | HarnessConfig,
  legacy?: CapabilityManifest,
  budgets?: HarnessBudgets,
) {
  const config = harnessConfigSchema.parse(
    typeof input === 'string' ? configFromManifest(legacy!, budgets) : input,
  )
  return (
    await sha(canonical({ engine: HARNESS_ENGINE_VERSION, ...effectiveHarnessConfig(config) }))
  ).slice(0, 16)
}

export function effectiveHarnessConfig(config: HarnessConfig) {
  const { capabilities: c, limits } = config
  const effective = Object.fromEntries(
    Object.entries(limits).filter(([key]) => {
      if (key.startsWith('memory')) return c.memory
      if (key.startsWith('sandbox')) return c.javascript
      if (key.startsWith('vfs')) return c.workspace
      if (key === 'maxSummaryBytes') return c.contextControl
      return key !== 'toolLimits'
    }),
  )
  const { keepLastTurns, pinnedKeys, ...context } = config.context
  const contextKey = {
    ...context,
    ...(context.strategy === 'window' ? { keepLastTurns } : {}),
    ...(context.memoryInjection === 'pinned' ? { pinnedKeys: pinnedKeys.toSorted() } : {}),
  }
  return { ...config, context: contextKey, limits: effective }
}

function experiment(
  id: string,
  name: string,
  tier: HarnessTier,
  strategy: HarnessConfig['context']['strategy'],
) {
  const config = presetForTier(tier)
  config.context.strategy = strategy
  if (strategy === 'window') config.context.keepLastTurns = 3
  if (strategy === 'budget') {
    config.context.maxInputBytes = 128 * 1024
    config.capabilities.contextControl = true
  }
  if (id === 'memory') config.capabilities.facts = false
  return { id, name, config }
}

export const experimentPresets = [
  experiment('baseline', '完整历史基线', 'L1', 'full'),
  experiment('short', '短期记忆', 'L1', 'window'),
  experiment('memory', '外部记忆', 'L2', 'window'),
  experiment('compute', '外部记忆与计算', 'L3', 'window'),
  experiment('managed', '自主管理', 'L3', 'budget'),
  experiment('minimal', '极短上下文', 'L3', 'stateless'),
]
