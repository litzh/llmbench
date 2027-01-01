import { z } from 'zod'
import { ensure } from '@llmbench/common'
import { catalog } from 'poker-rogue-engine/browser'
import {
  presetForTier,
  runHarnessCase,
  type DemoScriptStep,
  type DomainToolSpec,
  type HarnessGrade,
  type HarnessRunHost,
  type HarnessTask,
  type TaskPhase,
  type HarnessCaseRun,
} from 'web-harness'
import { challengePrompt } from './catalog.ts'
import { PokerChallenge, scoreChallenge } from './game.ts'

const index = z.int().nonnegative()
const cards = z.array(index).min(1).max(5)
const action = z.enum([
  'SELECT_BLIND',
  'SKIP_BLIND',
  'REROLL_BOSS',
  'PLAY_HAND',
  'DISCARD',
  'SORT_HAND',
  'MOVE_HAND',
  'CASH_OUT',
  'BUY_SHOP_CARD',
  'BUY_SHOP_PACK',
  'BUY_VOUCHER',
  'REROLL_SHOP',
  'NEXT_ROUND',
  'PICK_PACK_CHOICE',
  'SKIP_PACK',
  'USE_CONSUMABLE',
  'SELL_CONSUMABLE',
  'MOVE_JOKER',
  'SELL_JOKER',
])

function tools(game: PokerChallenge): DomainToolSpec[] {
  return [
    {
      name: 'poker_start',
      description:
        '开新局，次数加一。random 必须省略 seed。practice 必须指定 1 至 8 位字母或数字种子，练习胜利不计成绩。',
      parameters: z.object({
        kind: z.enum(['random', 'practice']),
        seed: z
          .string()
          .regex(/^[a-zA-Z0-9]{1,8}$/)
          .optional(),
      }),
      execute: ({ kind, seed }) => ({
        output: game.start(kind as 'random' | 'practice', seed as string | undefined),
      }),
    },
    {
      name: 'poker_act',
      description:
        '执行一个合法动作，仅传对应字段。如 {"type":"PLAY_HAND","indices":[0,2]} 或 {"type":"BUY_SHOP_CARD","index":0}。多次调用将依次执行。',
      parameters: z.object({
        type: action,
        indices: cards.optional(),
        index: index.optional(),
        from: index.optional(),
        to: index.optional(),
        targets: cards.optional(),
        mode: z.enum(['rank', 'suit']).optional(),
      }),
      execute: (args) => ({ output: game.act(args) }),
    },
    {
      name: 'poker_legal',
      description: '按动作类型或偏移量查看合法动作，每页 40 项。出牌和弃牌给出选牌条件。',
      parameters: z.object({ type: action.optional(), offset: index.optional() }),
      execute: ({ type, offset }) => ({
        output: game.legal(type as string | undefined, offset as number | undefined),
      }),
    },
    {
      name: 'poker_preview',
      description: '预览手牌组合的牌型和基础分值，不执行出牌，不能查看暗牌。',
      parameters: z.object({ indices: cards }),
      execute: ({ indices }) => ({ output: game.preview(indices as number[]) }),
    },
    {
      name: 'poker_abandon',
      description: '放弃当前牌局，已计的次数保留。结束后可开新局。',
      parameters: z.object({}),
      execute: () => ({ output: game.abandon() }),
    },
    {
      name: 'poker_guide',
      description:
        '查阅牌、盲注或牌型的公开效果。传入牌桌上的 id，例如 jokers 的 j_egg 或 poker_hands 的 Flush。',
      parameters: z.object({
        category: z.enum([
          'poker_hands',
          'jokers',
          'blinds',
          'consumables',
          'vouchers',
          'tags',
          'booster_packs',
          'modifiers',
        ]),
        id: z.string().min(1).max(80),
      }),
      execute: ({ category, id }) => ({ output: catalog({ category, id }).items![0] }),
    },
    {
      name: 'poker_review',
      description:
        '按开局序号 number（从 1 起）查看已结束的牌局种子、结果和操作。offset 为起始步骤下标，每页 30 步。可传 step（从 1 起）复盘某一步的手牌、决定和得分。',
      parameters: z.object({
        number: z.int().positive(),
        offset: index.optional(),
        step: z.int().positive().optional(),
      }),
      execute: ({ number, offset, step }) => ({
        output: game.review(
          number as number,
          offset as number | undefined,
          step as number | undefined,
        ),
      }),
    },
    {
      name: 'poker_note',
      description: '覆盖保存这道挑战的策略笔记（最多 2000 字），下一局和续跑时仍可读取。',
      parameters: z.object({ text: z.string().max(2000) }),
      execute: ({ text }) => {
        game.progress.note = text as string
        return { output: { saved: true } }
      },
    },
  ]
}

function grade(game: PokerChallenge): HarnessGrade {
  const { passed, count, practice } = scoreChallenge(game.progress)
  return {
    passed,
    score: passed ? 1 : 0,
    maxScore: 1,
    summary: (passed ? '已通关' : '未通关') + ' · 共 ' + count + ' 次，含练习 ' + practice + ' 次',
    checks: [{ name: '随机局击败底注 8 首领', passed }],
  }
}

// Exercise a real loss followed by a same-seed practice run, without an API key.
function demoStep(game: PokerChallenge): DemoScriptStep {
  return {
    reasoning: '离线演示只演示开局、出牌、结算和同种子练习。',
    decide({ phase }) {
      if (phase.submission === 'text')
        return { finalResponse: '已完成演示。练习只计次数，演示不参与排名。' }
      const call = (name: string, args: Record<string, unknown>) => ({
        calls: [{ name, arguments: args }],
      })
      if (!game.playing) {
        if (!game.current) return call('poker_start', { kind: 'random' })
        return call('poker_start', { kind: 'practice', seed: game.current.seed })
      }
      const legal = game.legal().actions
      const play = legal.find((a) => a.type === 'PLAY_HAND')
      if (play && 'requiredIndices' in play)
        return call('poker_act', {
          type: 'PLAY_HAND',
          indices: play.requiredIndices.length ? play.requiredIndices : [play.availableIndices[0]],
        })
      const next = legal.find((a) =>
        ['SELECT_BLIND', 'CASH_OUT', 'NEXT_ROUND', 'SKIP_PACK'].includes(a.type),
      )
      ensure(next, '演示没有可用动作')
      return call('poker_act', { type: next.type })
    },
  }
}

export function pokerTask(game: PokerChallenge, demo = false): HarnessTask {
  return {
    id: game.challenge.id,
    title: game.challenge.title,
    version: '1',
    requirements: { tools: ['poker_start', 'poker_act'], minTurns: 2 },
    ...(demo && { demoScript: () => Array.from({ length: 120 }, () => demoStep(game)) }),
    createSession() {
      const phase: TaskPhase = { id: 'start' }
      const refresh = ({ finalTurn }: { finalTurn: boolean }) => {
        const complete =
          game.passed || (demo && !game.playing && game.progress.attempts.length >= 2)
        const recap = complete || finalTurn
        phase.id = game.passed ? 'won' : recap ? 'recap' : game.playing ? 'playing' : 'start'
        phase.submission = recap ? 'text' : 'none'
        phase.tools = recap
          ? []
          : [
              ...(game.playing
                ? ['poker_act', 'poker_legal', 'poker_preview', 'poker_abandon']
                : ['poker_start']),
              'poker_guide',
              'poker_review',
              'poker_note',
            ]
        phase.material = [{ type: 'json', value: game.publicState() }]
        if (recap)
          phase.material.push({
            type: 'text',
            text: complete
              ? '本次挑战已结束。用一句话总结，不再开局。'
              : '本阶段结束，牌局与笔记已保存。用简短文字为自己留下下一阶段计划，不要调用工具。',
          })
      }
      refresh({ finalTurn: false })
      return {
        input: { content: [{ type: 'text', text: challengePrompt(game.challenge) }] },
        phase,
        tools: tools(game),
        advance: refresh,
        answerSchema: z.string(),
        evidence: () => scoreChallenge(game.progress),
        grade: () => grade(game),
      }
    },
  }
}

export type PlayLimit = number | 'until-win'
type PokerHost = Pick<
  HarnessRunHost,
  'mode' | 'options' | 'apiKey' | 'baseUrl' | 'signal' | 'sandbox' | 'send' | 'manual'
>

// A case can end before a game does. Keep each case bounded and retain only
// player state, notes and a short handoff, never the previous raw model wire.
export async function playChallenge(
  game: PokerChallenge,
  host: PokerHost,
  limit: PlayLimit,
  save?: (trace: HarnessCaseRun, previousTurns: number) => Promise<void>,
) {
  ensure(!game.passed, '已经通关，成绩已锁定')
  ensure(
    limit === 'until-win' || (Number.isSafeInteger(limit) && limit >= 2),
    '至少需要两轮模型请求',
  )
  const turns = limit === 'until-win' ? Infinity : limit
  const demo = host.mode === 'demo'
  let used = 0
  while (used < turns && !game.passed && !host.signal.aborted) {
    const config = presetForTier('L0')
    // Leave room for both an action and a recap in the final segment.
    const size = turns - used === 121 ? 119 : Math.min(120, turns - used)
    Object.assign(config.limits, { maxTurns: size, timeoutSeconds: 3600, maxToolCalls: 4 * size })
    config.context.strategy = 'window'
    config.context.keepLastTurns = 5
    const run = await runHarnessCase(pokerTask(game, demo), config, {
      ...host,
      async onCaseUpdate(trace) {
        if (trace.finalText) game.progress.summary = trace.finalText.slice(0, 2000)
        if (trace.turns.length) await save?.(trace, used)
      },
    })
    used += run.usage.turns
    if (game.passed || host.signal.aborted) break
    ensure(run.state === 'completed', run.error || run.gradingError || '挑战运行中断')
    if (demo) break
  }
  return { ...scoreChallenge(game.progress), turns: used }
}
