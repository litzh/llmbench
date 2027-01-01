import { useMemo } from 'react'
import { getGameData } from 'poker-rogue-engine/browser'
import { handView, jokerEffects } from 'poker-rogue-engine/replay'
import { HandCards, JokerCards } from 'poker-rogue-engine/ui'
import { PokerChallenge, type PokerProgress } from '@llmbench/poker/challenge'

const { jokersById, consumablesById, blindsById } = getGameData()
const effects = jokerEffects()
const phases = {
  BLIND_SELECT: '选择盲注',
  PLAYING_BLIND: '出牌',
  SHOP: '商店',
  CASH_OUT: '结算',
  BOOSTER_PACK: '开包',
  WIN_PROMPT: '通关',
  GAME_OVER: '结束',
}
const item = (id: string) => jokersById[id]?.name_zh ?? consumablesById[id]?.name_zh ?? id

// A paused tab has no in-memory environment. Rebuild just the open hand and
// use the same player-only card renderer as the full replay.
export default function PlayerTable({
  table,
  progress,
}: {
  table?: PokerChallenge['table']
  progress: PokerProgress
}) {
  const state = useMemo(() => {
    if (table) return table
    const last = progress.attempts.at(-1)
    if (last?.status !== 'playing') return
    try {
      return new PokerChallenge(progress.challenge, { ...progress, attempts: [last] }).table
    } catch {
      return null
    }
  }, [table, progress])
  if (state === null) return <p role="alert">无法恢复牌桌，请检查挑战记录。</p>
  if (!state) return null
  const {
    phase,
    ante,
    money,
    roundScore,
    handsLeft,
    discardsLeft,
    jokers,
    hand,
    shop,
    boosterPack,
  } = state
  const blind = state.activeBlind ?? state.blinds.find((b) => b.status === 'Current')
  const inventory = jokers.map((j) => ('id' in j ? item(j.id) : '?'))
  const offers = shop?.cards.filter((c) => !c.sold) ?? boosterPack?.choices.filter((c) => !c.picked)
  return (
    <section className="panel pc-log pc-table" aria-label="当前牌桌">
      <div className="row">
        <h3>
          底注 {ante} · {phases[phase]}
        </h3>
        <strong>$ {money}</strong>
      </div>
      {blind && (
        <p>
          {blindsById[blind.id]?.name_zh ?? blind.name} · {roundScore.toLocaleString()} /{' '}
          {blind.targetScore.toLocaleString()}
          {state.activeBlind && ' · 剩余出牌 ' + handsLeft + ' 次 · 弃牌 ' + discardsLeft + ' 次'}
        </p>
      )}
      {hand.length > 0 && (
        <div className="pr-table">
          <HandCards frame={handView(state)} />
        </div>
      )}
      {inventory.length > 0 && (
        <div className="pr-effects">
          <JokerCards frame={{ jokers: inventory }} effects={effects} />
        </div>
      )}
      {!!offers?.length && (
        <p>
          {shop ? '待售' : '可选'} ·{' '}
          {offers.map((c) => item(c.itemId) + ('price' in c ? ' $' + c.price : '')).join('、')}
        </p>
      )}
    </section>
  )
}
