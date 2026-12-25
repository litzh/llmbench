import type { HarnessRunRecord, HarnessTier } from './types.ts'
export interface HarnessRunSummary {
  id: string
  chat: boolean
  name: string
  created: number
  updated: number
  mode: HarnessRunRecord['mode']
  scenarioId: string
  scenarioTitle: string
  scenarioHash: string
  model: string
  api: string
  effort: string
  tier: HarnessTier | 'custom'
  maxToolCallsPerTurn: number
  harnessFingerprint: string
  state: HarnessRunRecord['state']
  score: number
  maxScore: number
  passedCases: number
  totalCases: number
  turns: number
  toolCalls: number
  mergedFrom?: string[]
}

export function summarizeRunRow(r: HarnessRunRecord): HarnessRunSummary {
  const turns = r.cases.reduce((acc, c) => acc + c.usage.turns, 0)
  const toolCalls = r.cases.reduce((acc, c) => acc + c.usage.toolCalls, 0)
  return {
    id: r.id,
    chat: 'chat' in r && !!r.chat,
    name: r.name,
    created: r.created,
    updated: r.updated,
    mode: r.mode,
    scenarioId: r.scenarioId,
    scenarioTitle: r.scenarioTitle,
    scenarioHash: r.scenarioHash,
    model: r.model,
    api: r.api,
    effort: r.effort,
    tier: r.manifest.tier,
    maxToolCallsPerTurn: r.budgets.maxToolCallsPerTurn,
    harnessFingerprint: r.harnessFingerprint,
    state: r.state,
    score: r.score,
    maxScore: r.maxScore,
    passedCases: r.passedCases,
    totalCases: r.cases.length,
    turns,
    toolCalls,
    ...(r.mergedFrom?.length ? { mergedFrom: r.mergedFrom } : {}),
  }
}
