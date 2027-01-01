import { ensure } from '@llmbench/common'
import { GameEnvironment, type GameEvent, type ChallengeId } from 'poker-rogue-engine/browser'
import { createReplay } from 'poker-rogue-engine/replay'
import type { Legal, Observation } from 'poker-rogue-engine/runner/browser'
import { findChallenge, type Challenge } from './catalog.ts'

export type AttemptKind = 'random' | 'practice'
export interface PokerAttempt {
  kind: AttemptKind
  seed: string
  actions: Record<string, unknown>[]
  status: 'playing' | 'loss' | 'win' | 'abandoned' | 'limit'
  ante: number
  round: number
}
export interface PokerProgress {
  challenge: ChallengeId
  attempts: PokerAttempt[]
  note: string
  summary: string
}
export function scoreChallenge({ attempts }: PokerProgress) {
  const first = attempts.findIndex((a) => a.kind === 'random' && a.status === 'win')
  const count = first === -1 ? attempts.length : first + 1
  const practice = attempts.slice(0, count).filter((a) => a.kind === 'practice').length
  return { passed: first !== -1, count, practice, random: count - practice }
}

// A ranked seed must be available to the host for crash recovery, but cannot
// be supplied by the model. Avoid previously seen practice and ranked seeds.
function newSeed(attempts: PokerAttempt[]) {
  const alphabet = '123456789ABCDEFGHIJKLMNPQRSTUVWXYZ'
  let seed: string
  do {
    seed = ''
    while (seed.length < 8) {
      for (const byte of crypto.getRandomValues(new Uint8Array(8))) {
        if (byte < 256 - (256 % alphabet.length)) seed += alphabet[byte % alphabet.length]
        if (seed.length === 8) break
      }
    }
  } while (attempts.some((a) => a.seed === seed))
  return seed
}

function open(env: GameEnvironment, challenge: ChallengeId, seed: string) {
  return env.request('reset', {
    challenge,
    seed,
    deck: 'b_red',
    stake: 'stake_white',
    observation: 'player',
    unlocks: 'all',
    allowCheats: false,
    allowSimulation: false,
    endless: false,
  }) as Observation
}

function result(o: Observation): PokerAttempt['status'] {
  if (!o.terminal) return 'playing'
  if (o.won && o.terminationReason === 'WON') return 'win'
  return o.terminationReason === 'MAX_STEPS' ? 'limit' : 'loss'
}

function publicAttempt(a: PokerAttempt, number: number) {
  const { kind, status, ante, round, actions } = a
  return {
    number,
    kind,
    status,
    ante,
    round,
    steps: actions.length,
    ...(status !== 'playing' || kind === 'practice' ? { seed: a.seed } : {}),
  }
}

export class PokerChallenge {
  readonly challenge: Challenge
  // The host owns this log. Only publicState() and tool results go to the model.
  readonly progress: PokerProgress
  private readonly env = new GameEnvironment()
  private observation?: Observation

  constructor(id: string, saved?: PokerProgress) {
    this.challenge = findChallenge(id)
    this.progress = { challenge: this.challenge.id, attempts: [], note: '', summary: '' }
    if (!saved) return
    ensure(saved.challenge === id, '记录与挑战不匹配')
    this.progress.note = saved.note
    this.progress.summary = saved.summary
    // Rebuild through the player API. Never restore a client-provided engine
    // snapshot or accept a reported win in place of the terminal transition.
    for (const attempt of saved.attempts) {
      const { kind, seed, status, ante, round } = attempt
      ensure(kind === 'random' || kind === 'practice', '未知的开局方式')
      ensure(/^[A-Z1-9]{1,8}$/.test(seed), '无效的种子')
      if (kind === 'random') {
        ensure(/^[A-NP-Z1-9]{8}$/.test(seed), '无效的随机种子')
        ensure(!this.progress.attempts.some((a) => a.seed === seed), '随机局不能使用已有种子')
      }
      this.begin(kind, seed)
      for (const action of attempt.actions) this.act(action)
      if (status === 'abandoned') this.abandon()
      const actual = this.current!
      ensure(
        status === actual.status && ante === actual.ante && round === actual.round,
        '挑战记录与引擎复盘不一致',
      )
    }
  }

  get current() {
    return this.progress.attempts.at(-1)
  }
  get playing() {
    return this.current?.status === 'playing'
  }
  get table() {
    return this.playing ? structuredClone(this.observation) : undefined
  }
  get passed() {
    return this.current?.kind === 'random' && this.current.status === 'win'
  }

  start(kind: AttemptKind, seed?: string) {
    ensure(kind === 'random' || kind === 'practice', '请选择 random 或 practice')
    if (kind === 'random') {
      ensure(seed === undefined, '随机局由系统生成种子，指定种子请使用 practice')
      return this.begin(kind)
    }
    ensure(
      typeof seed === 'string' && /^[a-z0-9]{1,8}$/i.test(seed),
      '练习局须指定 1 至 8 位字母或数字种子',
    )
    return this.begin(kind, seed.toUpperCase().replaceAll('0', 'O'))
  }

  private begin(kind: AttemptKind, savedSeed?: string) {
    ensure(!this.passed, '已经通关，成绩已锁定')
    ensure(!this.playing, '请先完成或放弃现在的牌局')
    const seed = savedSeed ?? newSeed(this.progress.attempts)
    const state = open(this.env, this.challenge.id, seed)
    this.observation = state
    const attempt: PokerAttempt = {
      kind,
      seed,
      actions: [],
      status: 'playing',
      ante: state.ante,
      round: state.round,
    }
    this.progress.attempts.push(attempt)
    return publicAttempt(attempt, this.progress.attempts.length)
  }

  act(action: Record<string, unknown>) {
    const attempt = this.current
    ensure(attempt?.status === 'playing', '当前没有进行中的牌局')
    const { observation, events } = this.env.request('step', { action }) as {
      observation: Observation
      events: GameEvent[]
    }
    this.observation = observation
    attempt.actions.push(structuredClone(action))
    attempt.ante = Math.min(8, observation.ante)
    attempt.round = observation.round
    attempt.status = result(observation)
    return {
      ...publicAttempt(attempt, this.progress.attempts.length),
      phase: observation.phase,
      events: events.filter((e) =>
        [
          'HAND_EVALUATED',
          'HAND_SCORED',
          'ROUND_WON',
          'GAME_OVER',
          'RUN_WON',
          'BOSS_TRIGGERED',
          'ITEM_BOUGHT',
          'CONSUMABLE_USED',
        ].includes(e.type),
      ),
    }
  }

  abandon() {
    const attempt = this.current
    ensure(attempt?.status === 'playing', '当前没有进行中的牌局')
    attempt.status = 'abandoned'
    return publicAttempt(attempt, this.progress.attempts.length)
  }

  review(number: number, offset = 0, step?: number) {
    const a = this.progress.attempts[number - 1]
    ensure(a && a.status !== 'playing', '只能回看已结束的牌局')
    if (step !== undefined)
      ensure(Number.isSafeInteger(step) && step > 0 && step <= a.actions.length, '该局没有这一步')
    const frame =
      step === undefined
        ? undefined
        : createReplay({
            challenge: this.challenge.id,
            seed: a.seed,
            actions: a.actions.slice(0, step),
          }).traces[0].frames.at(-1)
    return {
      ...publicAttempt(a, number),
      ...(frame && { step, frame }),
      offset,
      actions: structuredClone(a.actions.slice(offset, offset + 30)),
    }
  }

  preview(indices: number[]) {
    ensure(this.playing, '当前没有进行中的牌局')
    return this.env.request('preview', { indices })
  }

  legal(type?: string, offset = 0, limit = 40) {
    ensure(this.playing, '当前没有进行中的牌局')
    return this.env.request('legal_actions', { type, offset, limit }) as {
      actions: Legal[]
      nextOffset: number | null
    }
  }

  // Carry the current player view independently of the recent chat window.
  publicState() {
    const { attempts, note, summary } = this.progress
    const recent = attempts
      .slice(-4)
      .map((a, i, rows) => publicAttempt(a, attempts.length - rows.length + i + 1))
    const info = { ...scoreChallenge(this.progress), note, summary, recent }
    const o = this.observation
    if (!this.playing || !o) return info
    const {
      phase,
      ante,
      round,
      money,
      blinds,
      activeBlind,
      roundScore,
      handsLeft,
      discardsLeft,
      playedHands,
      handSize,
      drawCount,
      discardCount,
      deckSize,
      remainingDeck,
      jokerSlots,
      consumableSlots,
      debtLimit,
      consumables,
      vouchers,
      pendingTags,
      cashOut,
      lastTarotOrPlanetId,
      rotating,
      shop,
      boosterPack,
    } = o
    const hand = o.hand.map((card, index) => {
      if (card.faceDown || !('rank' in card))
        return { index, faceDown: true, forceSelected: card.forceSelected }
      return {
        index,
        ...Object.fromEntries(
          Object.entries(card).filter(([k, v]) => k !== 'uid' && v && v !== 'Base'),
        ),
      }
    })
    const jokers = o.jokers.map((j, index) =>
      j.faceDown
        ? { index, faceDown: true }
        : {
            index,
            ...Object.fromEntries(
              Object.entries(j).filter(([k, v]) => k !== 'uid' && v && v !== 'Base'),
            ),
          },
    )
    const handLevels = Object.fromEntries(
      Object.entries(o.handLevels).filter(([, v]) => v.level !== 1 || v.playedCount),
    )
    // Moves and consumable target combinations can occupy several pages. Group
    // them so that even a full hand does not crowd inventory actions out of view.
    const available = this.legal(undefined, 0, 1000)
    const actions: Legal[] = []
    const moves = new Set<string>()
    const targeted = new Set<string>()
    for (const a of available.actions) {
      if (a.type === 'MOVE_HAND' || a.type === 'MOVE_JOKER') moves.add(a.type)
      else if ('targets' in a && a.targets) {
        const key = a.type + ':' + a.index
        if (!targeted.has(key)) actions.push(a)
        targeted.add(key)
      } else actions.push(a)
    }
    return {
      ...info,
      table: {
        phase,
        ante,
        round,
        money,
        blinds,
        activeBlind,
        roundScore,
        handsLeft,
        discardsLeft,
        playedHands,
        hand,
        handSize,
        drawCount,
        discardCount,
        deckSize,
        remainingDeck,
        handLevels,
        jokerSlots,
        consumableSlots,
        debtLimit,
        jokers,
        consumables,
        vouchers,
        pendingTags,
        cashOut,
        lastTarotOrPlanetId,
        rotating,
        shop,
        boosterPack: boosterPack && { ...boosterPack, tempHand: undefined },
      },
      actions,
      moves: [...moves],
      nextOffset: available.nextOffset,
    }
  }
}
