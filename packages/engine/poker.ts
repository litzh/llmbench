import { z } from 'zod'
import { ensure } from '@llmbench/common'

// Versioned public benchmark. No engine modules are needed to validate or score a file.
// Instructions and development quota can change independently of the public seed set.
export const POKER_TASK_VERSION = 1
export const POKER_SUITE = 'paired-1000-v1'
export const POKER_ENGINE = '0.1.0'
export const POKER_COUNT = 1000
const alphabet = '123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'
export function pokerSeeds(development = false) {
  const digits = [...(development ? 'DEMO296' : 'TEST1234')].map((c) => alphabet.indexOf(c))
  return Array.from({ length: POKER_COUNT }, () => {
    const seed = digits.map((i) => alphabet[i]).join('')
    for (let i = digits.length - 1; i >= 0; i--) {
      digits[i] = (digits[i] + 1) % alphabet.length
      if (digits[i]) break
    }
    return seed
  })
}
const expected = pokerSeeds()
const count = z.int().nonnegative()
export const pokerGame = z
  .strictObject({
    seed: z.string().regex(/^[A-Z1-9]{1,8}$/),
    status: z.enum([
      'win',
      'loss',
      'timeout',
      'invalid_action',
      'step_limit',
      'agent_error',
      'engine_error',
      'protocol_error',
      'client_error',
    ]),
    peakAnte: z.int().min(1).max(8),
    round: count,
    steps: count.max(10000),
    bestHandScore: z.number().nonnegative(),
    bossesDefeated: count,
    invalidActions: count,
  })
  .refine(
    (g) => g.bossesDefeated <= g.round && g.round <= g.steps && g.peakAnte <= g.bossesDefeated + 1,
    '底注、轮次或步数不一致',
  )
  .refine((g) => g.status !== 'win' || (g.peakAnte === 8 && g.bossesDefeated >= 8), '通关需要通过第 8 底注')
const results = z.strictObject({
  version: z.literal(1),
  suite: z.literal(POKER_SUITE),
  strategy: z.string().trim().min(1).max(100),
  engine: z.literal(POKER_ENGINE),
  games: z.array(pokerGame).length(POKER_COUNT),
})

export type PokerResults = z.infer<typeof results>
export type PokerGame = z.infer<typeof pokerGame>

export function parsePoker(raw: unknown) {
  const check = results.safeParse(raw)
  ensure(check.success, '请使用 ' + POKER_SUITE + ' 的完整逐局 JSON，检查引擎版本、局数及字段')
  const data = check.data
  ensure(
    data.games.every((g, i) => g.seed === expected[i]),
    '种子与公开对照组不一致，请检查顺序、重复或缺失',
  )
  return data
}

export function summarizePoker({ games }: PokerResults) {
  const completed = games.filter((g) => g.status === 'win' || g.status === 'loss')
  const wins = games.filter((g) => g.status === 'win').length
  const mean = (key: 'peakAnte' | 'round') =>
    completed.length ? completed.reduce((n, g) => n + g[key], 0) / completed.length : null
  const reached = Array.from({ length: 8 }, (_, i) => games.filter((g) => g.peakAnte >= i + 1).length)
  return {
    count: games.length,
    wins,
    completed: completed.length,
    meanAnte: mean('peakAnte'),
    meanRound: mean('round'),
    peak: Math.max(...games.map((g) => g.peakAnte)),
    bestHand: Math.max(...games.map((g) => g.bestHandScore)),
    invalidActions: games.reduce((n, g) => n + g.invalidActions, 0),
    timeouts: games.filter((g) => g.status === 'timeout').length,
    reached: [...reached, wins],
  }
}
export type PokerSummary = ReturnType<typeof summarizePoker>

const enhancement = z.enum(['Bonus', 'Mult', 'Wild', 'Glass', 'Steel', 'Stone', 'Gold', 'Lucky'])
const seal = z.enum(['Gold', 'Red', 'Blue', 'Purple'])
export const pokerModifiers = z.strictObject({
  enhancement: enhancement.optional(),
  edition: z.enum(['Foil', 'Holographic', 'Polychrome']).optional(),
  seal: seal.optional(),
  permaChips: z.int().positive().optional(),
  debuffed: z.literal(true).optional(),
})
export const pokerApplied = z.union([z.strictObject({ enhancement }), z.strictObject({ seal })])
export type PokerModifiers = z.infer<typeof pokerModifiers>

export type PokerFrame = {
  ante: number
  round: number
  phase: string // engine phase before the action
  blind: string // current blind name or empty
  score: number // round score BEFORE action
  target: number
  money: number
  handsLeft: number
  discardsLeft: number
  hand: string[] // AC, 10H, QS, 9D, ? for hidden
  handModifiers: (PokerModifiers | null)[] // same order as hand, before the action
  jokers: string[] // visible names only
  jokerHints?: (string | null)[]
  consumables: string[] // inventory before the action, excluding pack choices
  used?: {
    name: string
    kind: '塔罗牌' | '星球牌' | '幻灵牌'
    source: '库存' | '卡包'
    effect: string
    applied?: z.infer<typeof pokerApplied> // granted to the selected cards during this step
  }
  action: string // action type
  selected: number[] // card indices
  detail: string // human-readable action summary
  handScore?: number
  chips?: number
  mult?: number
  moneyAfter: number
}
export type PokerTrace = {
  strategy: string
  game: PokerGame
  frames: PokerFrame[]
}
export type PokerReplayData = {
  seed: string
  jokerEffects: Record<string, { trigger: string; effect: string }>
  traces: PokerTrace[]
}
