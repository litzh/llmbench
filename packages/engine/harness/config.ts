import { z } from 'zod'
import { canonical, sha } from '../types.ts'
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
      strategy: z.literal('full'),
      budgetFeedback: z.enum(['automatic', 'onDemand', 'hidden']),
    }),
    limits: harnessBudgetsSchema,
  })
  .superRefine((c, ctx) => {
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

// Boundary for callers of the original prototype. No permission checks use the tier label.
export function configFromManifest(
  m: CapabilityManifest,
  limits: Partial<HarnessBudgets> = {},
): HarnessConfig {
  return {
    capabilities: {
      status: m.control,
      checkpoint: m.control,
      memory: m.memory,
      facts: m.facts ?? m.memory,
      javascript: m.sandbox,
      workspace: m.workspace,
    },
    submission: { mode: m.control ? 'auto' : 'text', recoverOnTimeout: m.control },
    context: { strategy: 'full', budgetFeedback: m.control ? 'automatic' : 'hidden' },
    limits: defaultBudgets(limits),
  }
}

export function presetForTier(tier: HarnessTier): HarnessConfig {
  return configFromManifest(manifestForTier(tier))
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

export function taskConfigErrors(config: HarnessConfig, task: HarnessTask) {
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
  const { capabilities: c, limits } = config
  const effective = Object.fromEntries(
    Object.entries(limits).filter(([key]) => {
      if (key.startsWith('memory')) return c.memory
      if (key.startsWith('sandbox')) return c.javascript
      if (key.startsWith('vfs')) return c.workspace
      return key !== 'toolLimits'
    }),
  )
  return (
    await sha(canonical({ engine: HARNESS_ENGINE_VERSION, ...config, limits: effective }))
  ).slice(0, 16)
}
