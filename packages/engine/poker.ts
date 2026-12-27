import { pokerGame } from 'poker-rogue-engine/replay/schema'
import { z } from 'zod'
import { ensure } from '@llmbench/common'
import { POKER_COUNT, POKER_ENGINE, POKER_SUITE, pokerSeeds } from './poker-suite.ts'

export * from './poker-suite.ts'
export {
  pokerGame,
  pokerModifiers,
  pokerApplied,
  type PokerFrame,
  type PokerTrace,
  type PokerReplayData,
  type PokerModifiers,
} from 'poker-rogue-engine/replay/schema'

// Scoring uses only the shared schemas. It never instantiates the game.
const expected = pokerSeeds()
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
  const reached = Array.from(
    { length: 8 },
    (_, i) => games.filter((g) => g.peakAnte >= i + 1).length,
  )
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
