import { getEffectiveConsumableSlots, getEffectiveJokerSlots } from "../core/consumables.ts";
import { getEffectiveHandSize } from "../core/engine.ts";
import { getDebtLimit } from "../core/pricing.ts";
import { getCurrentRerollCost } from "../core/shop.ts";
import type { GameEvent, PlayingCard, RunState } from "../core/types.ts";
import type { Visibility } from "./config.ts";

export interface Outcome {
  steps: number;
  terminal: boolean;
  won: boolean;
  terminationReason: "WON" | "BLIND_FAILED" | "MAX_STEPS" | "ENDED" | null;
}

// No instance identifiers: the original deck assigns UIDs in rank/suit order.
function visibleCard(card: PlayingCard, player: boolean) {
  if (player && card.faceDown) return { faceDown: true, forceSelected: card.forceSelected };
  const { uid, ...visible } = card;
  return player ? visible : card;
}

// Combine unknown hand and discarded cards with the draw pile. A difference
// between two successive histograms must not identify a face-down draw.
function remaining(state: RunState) {
  const rs = state.roundState;
  const unknown = rs
    ? [...rs.drawPile, ...rs.hand.filter(c => c.faceDown), ...rs.discardPile.filter(c => c.faceDown)]
    : state.fullDeck;
  const counts: Record<string, number> = {};
  for (const card of unknown) {
    const key = card.enhancement === "Stone" ? "Stone" : card.rank + card.suit[0];
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return Object.fromEntries(Object.keys(counts).sort().map(key => [key, counts[key]]));
}

export function observe(state: RunState, mode: Visibility, outcome: Outcome) {
  const player = mode === "player";
  const rs = state.roundState;
  const pack = state.boosterPack;
  const mapCard = (card: PlayingCard) => visibleCard(card, player);
  const hiddenJokers = player && state.jokers.some(j => j.faceDown);
  const has = (id: string) => !player || state.jokers.some(j => !j.faceDown && j.id === id);
  const t = state.rotating;
  // Project an explicit allowlist rather than spreading the private RunState.
  return structuredClone({
    phase: state.phase, ...outcome, observation: mode,
    deck: state.config.deckId, stake: state.config.stakeId, challenge: state.config.challengeId,
    ante: state.ante, round: state.round, money: state.money, endless: state.endless,
    blinds: state.blindsInAnte, activeBlind: rs?.blind ?? null,
    roundScore: rs?.roundScore ?? 0, handsLeft: rs?.handsLeft ?? 0, discardsLeft: rs?.discardsLeft ?? 0,
    playedHands: rs?.playedHandTypesThisRound ?? [],
    hand: (pack?.tempHand ?? rs?.hand ?? []).map(mapCard), handSize: getEffectiveHandSize(state),
    drawCount: rs?.drawPile.length ?? 0, discardCount: rs?.discardPile.length ?? 0,
    deckSize: state.fullDeck.length, remainingDeck: remaining(state),
    handLevels: state.handLevels, jokerSlots: getEffectiveJokerSlots(state),
    consumableSlots: getEffectiveConsumableSlots(state), debtLimit: getDebtLimit(state),
    jokers: state.jokers.map(j => {
      if (hiddenJokers && j.faceDown) return { faceDown: true };
      const { uid, ...info } = j;
      return player ? info : j;
    }),
    consumables: state.consumables.map(({ uid, ...c }) => player ? c : { uid, ...c }),
    vouchers: state.vouchers, pendingTags: state.pendingTags, cashOut: state.cashOut,
    lastTarotOrPlanetId: state.lastTarotOrPlanetId,
    rotating: {
      ...(has("j_ancient") && { ancientSuit: t.ancientSuit }),
      ...(has("j_castle") && { castleSuit: t.castleSuit }),
      ...(has("j_mail") && { mailRank: t.mailRank }),
      ...(has("j_idol") && { idolSuit: t.idolSuit, idolRank: t.idolRank }),
      ...(has("j_todo_list") && { todoHand: t.todoHand }),
    },
    shop: state.phase === "SHOP" && state.shop ? { ...state.shop, rerollCost: getCurrentRerollCost(state) } : null,
    boosterPack: pack ? { ...pack, tempHand: pack.tempHand.map(mapCard) } : null,
    ...(!player && { seed: state.config.seed, drawPile: rs?.drawPile ?? [], fullDeck: state.fullDeck }),
    ...(mode === "debug" && { debug: state }),
  });
}

export function visibleEvents(events: GameEvent[], before: RunState, after: RunState, mode: Visibility) {
  if (mode !== "player") return events;
  const concealed = [before, after].some(s =>
    s.jokers.some(j => j.faceDown) || s.roundState?.hand.some(c => c.faceDown) ||
    s.boosterPack?.tempHand.some(c => c.faceDown));
  const result = [];
  for (const e of events) {
    if (e.type === "HAND_EVALUATED") {
      const { scoringCardUids, ...evaluation } = e;
      result.push(evaluation);
    } else if (concealed && ["JOKER_TRIGGERED", "CARD_HELD_TRIGGERED", "CONSUMABLE_USED",
      "CARD_DESTROYED", "BOSS_TRIGGERED", "INFO", "UNLOCKED"].includes(e.type)) {
      // Free-form effect text and sources may refer to a hidden card.
      continue;
    } else result.push(e);
  }
  return result;
}
