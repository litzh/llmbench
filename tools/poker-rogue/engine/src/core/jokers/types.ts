// Shared Joker hook interfaces & helpers

import { getGameData } from "../../data/loader.ts";
import { createConsumableInstance, getEffectiveConsumableSlots } from "../consumables.ts";
import type { HandEvalOptions, HandEvaluation } from "../hands.ts";
import type { KeyedRng } from "../rng.ts";
import type { GameEvent, JokerInstance, PlayingCard, RunState } from "../types.ts";

export interface ScoreContribution {
  chips?: number;
  mult?: number;
  xMult?: number;
  money?: number;
  note?: string;
}

export interface JokerContext {
  state: RunState;
  rng: KeyedRng;
  events: GameEvent[];
  evalOptions: HandEvalOptions;
  probMultiplier: number;
  playedCards?: PlayingCard[];
  evaluation?: HandEvaluation;
  firstScoredFaceUid?: string | null;
  firstScoredCardUid?: string | null;
  raisedFistTargetUid?: string | null;
  card?: PlayingCard;
  otherJoker?: JokerInstance;
  bossTriggeredThisHand?: boolean;
  isCopy?: boolean;
  slotIndex?: number;
  sourceLabel: string;
}

export interface JokerBehavior {
  onBlindSelect?: (joker: JokerInstance, ctx: JokerContext) => void;
  onDiscard?: (joker: JokerInstance, discarded: PlayingCard[], ctx: JokerContext) => void;
  onPlayed?: (joker: JokerInstance, ctx: JokerContext) => ScoreContribution | void;
  onCardScored?: (joker: JokerInstance, ctx: JokerContext) => ScoreContribution | void;
  onCardHeld?: (joker: JokerInstance, ctx: JokerContext) => ScoreContribution | void;
  onIndependent?: (joker: JokerInstance, ctx: JokerContext) => ScoreContribution | void;
  onOtherJoker?: (joker: JokerInstance, ctx: JokerContext) => ScoreContribution | void;
  onAfterHand?: (joker: JokerInstance, ctx: JokerContext) => { destroy?: boolean } | void;
  onPackOpened?: (joker: JokerInstance, ctx: JokerContext) => void;
  onPackSkipped?: (joker: JokerInstance, ctx: JokerContext) => void;
  onShopReroll?: (joker: JokerInstance, ctx: JokerContext) => void;
  onEndShop?: (joker: JokerInstance, ctx: JokerContext) => void;
  onCardSold?: (joker: JokerInstance, ctx: JokerContext) => void;
  onSelfSold?: (joker: JokerInstance, ctx: JokerContext) => void;
  queryScoredRetriggers?: (joker: JokerInstance, card: PlayingCard, ctx: JokerContext) => number;
  queryHeldRetriggers?: (joker: JokerInstance, card: PlayingCard, ctx: JokerContext) => number;
  onEndOfRoundCash?: (joker: JokerInstance, state: RunState) => number;
  onEndOfRoundUpdate?: (
    joker: JokerInstance,
    state: RunState,
    rng: KeyedRng,
    events: GameEvent[],
    wasBoss: boolean,
  ) => { destroy?: boolean };
}

export function getNumState(joker: JokerInstance, key: string, fallback: number): number {
  const v = joker.state[key];
  return typeof v === "number" ? v : fallback;
}

export function spawnRandomTarotIfRoom(state: RunState, rng: KeyedRng, key: string, events: GameEvent[], source: string): void {
  if (state.consumables.length >= getEffectiveConsumableSlots(state)) return;
  const data = getGameData();
  const hasShowman = state.jokers.some((j) => j.id === "j_ring_master" && !j.debuffed);
  const owned = hasShowman ? new Set<string>() : new Set(state.consumables.map((c) => c.id));
  const banned = state.challengeRules?.bannedConsumables ?? [];
  const pool = data.consumables.tarot.filter((t) => !owned.has(t.id) && !banned.includes(t.id));
  const picked = pool.length > 0 ? rng.pick(key, pool).id : "c_strength";
  state.consumables.push(createConsumableInstance(state, picked));
  events.push({
    type: "JOKER_TRIGGERED",
    jokerName: source,
    phase: "Generate",
    note: `Created Tarot: ${data.consumablesById[picked]?.name_en ?? picked}`,
  });
}

export function spawnRandomSpectralIfRoom(state: RunState, rng: KeyedRng, key: string, events: GameEvent[], source: string): void {
  if (state.consumables.length >= getEffectiveConsumableSlots(state)) return;
  const data = getGameData();
  const hasShowman = state.jokers.some((j) => j.id === "j_ring_master" && !j.debuffed);
  const owned = hasShowman ? new Set<string>() : new Set(state.consumables.map((c) => c.id));
  const banned = state.challengeRules?.bannedConsumables ?? [];
  const pool = data.consumables.spectral.filter(
    (s) => s.id !== "c_soul" && s.id !== "c_black_hole" && !owned.has(s.id) && !banned.includes(s.id),
  );
  const picked = pool.length > 0 ? rng.pick(key, pool).id : "c_incantation";
  state.consumables.push(createConsumableInstance(state, picked));
  events.push({
    type: "JOKER_TRIGGERED",
    jokerName: source,
    phase: "Generate",
    note: `Created Spectral: ${data.consumablesById[picked]?.name_en ?? picked}`,
  });
}
