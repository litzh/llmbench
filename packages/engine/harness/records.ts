import { canonical, endpoint, ensure, sha, type Options } from '../types.ts'
import {
  configFromManifest,
  computeHarnessFingerprint,
  harnessConfigSchema,
  manifestForConfig,
  validateHarnessConfig,
} from './config.ts'
import {
  HARNESS_ENGINE_VERSION,
  type CapabilityManifest,
  type HarnessBudgets,
  type HarnessCaseRun,
  type HarnessConfig,
  type HarnessRunRecord,
  type HarnessScenario,
} from './types.ts'

export async function computeScenarioHash(
  scenario: HarnessScenario,
  toolLimits?: HarnessBudgets['toolLimits'],
) {
  return (
    await sha(canonical({ scenario: scenarioContentKey(scenario), toolLimits: toolLimits ?? {} }))
  ).slice(0, 16)
}

export async function computeCaseHash(c: HarnessCaseRun) {
  const { contentHash, mergedFrom, ...content } = c
  return (await sha(canonical(content))).slice(0, 16)
}

export function summarizeHarnessRun(run: HarnessRunRecord): HarnessRunRecord {
  let score = 0,
    maxScore = 0,
    passedCases = 0
  for (const { grade, selfTest } of run.cases) {
    if (grade) {
      score += grade.score
      maxScore += grade.maxScore
      if (grade.passed && selfTest?.passed !== false) passedCases++
    }
  }
  return { ...run, score, maxScore, passedCases }
}

export async function modelFingerprint(endpointHash: string, o: Options) {
  const {
    api,
    model,
    effort,
    thinking,
    stream,
    streamUsage,
    maxTokens,
    tokenField,
    temperature,
    timeout,
  } = o
  return (
    await sha(
      canonical({
        endpointHash,
        api,
        model,
        effort,
        thinking,
        stream,
        streamUsage,
        maxTokens,
        tokenField,
        temperature,
        timeout,
      }),
    )
  ).slice(0, 16)
}

export async function createHarnessRun(
  opts: {
    scenario: HarnessScenario
    mode: HarnessRunRecord['mode']
    model: string
    api: Options['api']
    options?: Options
    effort?: string
    baseUrl?: string
    name?: string
    systemPrompt?: string
  } & (
    { config: HarnessConfig } | { manifest: CapabilityManifest; budgets?: Partial<HarnessBudgets> }
  ),
): Promise<HarnessRunRecord> {
  const config = harnessConfigSchema.parse(
    'config' in opts ? opts.config : configFromManifest(opts.manifest, opts.budgets),
  )
  const errors = validateHarnessConfig(config, opts.scenario)
  ensure(!errors.length, errors.join('，'))
  const manifest = manifestForConfig(config)
  const scenarioHash = await computeScenarioHash(opts.scenario, config.limits.toolLimits)
  const harnessFingerprint = await computeHarnessFingerprint(config)
  const offline = opts.mode !== 'live'
  const demo = opts.mode === 'demo'
  const endpointHash = await sha(
    offline ? opts.mode : endpoint(opts.baseUrl ?? '', opts.api, opts.model),
  )
  const now = Date.now()
  return {
    version: HARNESS_ENGINE_VERSION,
    id: crypto.randomUUID(),
    kind: 'harness',
    name:
      opts.name?.trim() ||
      `${demo ? '离线演示' : offline ? '手动调试' : opts.model} · ${manifest.tier} · ${opts.scenario.title}`,
    created: now,
    updated: now,
    mode: opts.mode,
    systemPrompt: opts.systemPrompt?.trim() || undefined,
    scenarioId: opts.scenario.id,
    scenarioTitle: opts.scenario.title,
    scenarioHash,
    model: demo ? 'demo-scripted-agent' : offline ? 'manual' : opts.model,
    api: opts.api,
    effort: opts.effort ?? opts.options?.effort ?? '',
    endpointHash,
    modelFingerprint:
      !offline && opts.options ? await modelFingerprint(endpointHash, opts.options) : undefined,
    manifest,
    budgets: config.limits,
    config,
    harnessFingerprint,
    state: 'running',
    cases: [],
    score: 0,
    maxScore: 0,
    passedCases: 0,
  }
}

export function scenarioContentKey(scenario: HarnessScenario) {
  return canonical({
    id: scenario.id,
    title: scenario.title,
    cases: scenario.cases.map((c) => ({
      id: c.id,
      version: c.version ?? '1',
      title: c.title,
      summary: c.summary,
      requirements: c.requirements,
    })),
  })
}
