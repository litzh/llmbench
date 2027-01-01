import { defaults } from 'web-harness/ui/connections'
import { ensure, sha } from '@llmbench/common'
import {
  PokerChallenge,
  playChallenge,
  type Challenge,
  type PlayLimit,
} from '@llmbench/poker/challenge'
import { createBrowserSandbox } from 'web-harness/browser'
import type { HarnessCaseRun } from 'web-harness'
import type { Library } from '../../lib/local'
import { challengeKey, challengeRecordSchema, type ChallengeRecord } from '../../lib/pokerChallenge'
import type { PokerConnection } from './ChallengeConnection'

// The same model configuration always picks up its previous attempts.
// The request allowance is intentionally independent of the scoring identity.
export async function preparePlay(
  lib: Library,
  hash: string,
  c: Challenge,
  conn: PokerConnection,
  resume?: ChallengeRecord,
) {
  const game = new PokerChallenge(c.id)
  const base: ChallengeRecord = {
    kind: 'poker-challenge',
    version: 1,
    id: '',
    name: conn.options.model + ' · ' + c.title,
    benchmark: 'poker-challenge',
    hash,
    created: Date.now(),
    config: conn.options,
    endpointHash: await sha(conn.url),
    turns: 0,
    input: 0,
    output: 0,
    progress: game.progress,
  }
  base.id = await challengeKey(base)
  if (resume)
    ensure((await challengeKey(resume)) === base.id, '续跑需要与原实验相同的服务地址和模型参数')
  const raw = await lib.find(resume?.id ?? base.id)
  ensure(!resume || raw, '这份记录已被删除，请刷新页面')
  if (!raw) return { base, game }
  const saved = challengeRecordSchema.parse(raw)
  ensure((await challengeKey(saved)) === base.id, '存档与当前配置不匹配')
  const restored = new PokerChallenge(c.id, saved.progress)
  ensure(!restored.passed, '这个模型配置已通关，成绩已锁定。请查看通关排名或更换配置。')
  return { base: saved, previous: saved, game: restored }
}

export type PlayView = Pick<ChallengeRecord, 'progress' | 'turns' | 'input' | 'output'> & {
  table?: PokerChallenge['table']
  lastCall?: string
  model?: string
}

const labels: Record<string, string> = {
  poker_start: '开局',
  poker_legal: '查看合法动作',
  poker_preview: '预览牌型',
  poker_guide: '查阅图鉴',
  poker_review: '复盘',
  poker_note: '更新笔记',
  poker_abandon: '放弃本局',
  SELECT_BLIND: '选择盲注',
  SKIP_BLIND: '跳过盲注',
  REROLL_BOSS: '更换首领',
  PLAY_HAND: '出牌',
  DISCARD: '弃牌',
  SORT_HAND: '整理手牌',
  MOVE_HAND: '移动手牌',
  MOVE_JOKER: '调整小丑牌',
  CASH_OUT: '结算',
  BUY_SHOP_CARD: '购买卡牌',
  BUY_SHOP_PACK: '购买补充包',
  BUY_VOUCHER: '购买优惠券',
  REROLL_SHOP: '刷新商店',
  NEXT_ROUND: '前往下一关',
  SELL_JOKER: '出售小丑牌',
  SELL_CONSUMABLE: '出售消耗牌',
  USE_CONSUMABLE: '使用消耗牌',
  PICK_PACK_CHOICE: '选择卡牌',
  SKIP_PACK: '跳过补充包',
}

function activity(trace: HarnessCaseRun) {
  return trace.turns
    .at(-1)
    ?.toolCalls.map((call) => {
      if (!call.ok) return '无效操作'
      const action =
        call.name === 'poker_act' ? (call.parsedArgs as { type: string }).type : call.name
      return labels[action] ?? call.name
    })
    .join(' · ')
}

export async function runPlay(
  game: PokerChallenge,
  signal: AbortSignal,
  update: (view: PlayView) => void,
  live?: {
    lib: Library
    conn: PokerConnection
    limit: PlayLimit
    base: ChallengeRecord
    previous?: ChallengeRecord
  },
) {
  const { base, conn, limit = 120, lib } = live ?? {}
  let previous = live?.previous
  let input = base?.input ?? 0,
    output = base?.output ?? 0
  const play = () =>
    playChallenge(
      game,
      {
        signal,
        mode: conn ? 'live' : 'demo',
        sandbox: createBrowserSandbox(),
        options: conn?.options ?? defaults,
        baseUrl: conn?.base,
        apiKey: conn?.key,
      },
      limit,
      async (trace, prior) => {
        const snapshot = {
          progress: structuredClone(game.progress),
          turns: (base?.turns ?? 0) + prior + trace.usage.turns,
          input: input + (trace.usage.input ?? 0),
          output: output + (trace.usage.output ?? 0),
        }
        if (base && lib) {
          const next = { ...base, ...snapshot }
          previous = await lib.saveProgress(next, previous)
          if (trace.finishedAt) {
            input = next.input
            output = next.output
          }
        }
        update({
          ...snapshot,
          table: game.table,
          lastCall: activity(trace),
          model: conn?.options.model,
        })
      },
    )
  // Avoid charging two tabs for the same decision. The storage transaction
  // still protects the journal in browsers without Web Locks.
  if (!base || !navigator.locks) return play()
  return navigator.locks.request('llmbench-' + base.id, { ifAvailable: true }, async (lock) => {
    ensure(lock, '其他页面正在运行这项挑战，请先暂停原页面的测试。')
    return play()
  })
}
