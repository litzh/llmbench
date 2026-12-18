// Unified 150-Joker Registry Facade + Blueprint/Brainstorm Resolution + Rotating Targets

import { getGameData } from "../data/loader.ts";
import { rankNumericValue, type HandEvalOptions } from "./hands.ts";
import { JOKERS_PART_1 } from "./jokers/part1.ts";
import { JOKERS_PART_2 } from "./jokers/part2.ts";
import type { JokerBehavior, JokerContext, ScoreContribution } from "./jokers/types.ts";
import type { KeyedRng } from "./rng.ts";
import { RANKS, SUITS, type JokerInstance, type PlayingCard, type PokerHandName, type RotatingTargets, type RunState } from "./types.ts";

export type { JokerBehavior, JokerContext, ScoreContribution };

export const JOKER_REGISTRY: Record<string, JokerBehavior> = {
  ...JOKERS_PART_1,
  ...JOKERS_PART_2,
};

export const ALL_JOKER_IDS: string[] = Object.keys(JOKER_REGISTRY);

export function hasActiveJoker(state: RunState, jokerId: string): boolean {
  return state.jokers.some((j) => j.id === jokerId && !j.debuffed);
}

export function getHandEvalOptions(state: RunState): HandEvalOptions {
  return {
    fourFingers: hasActiveJoker(state, "j_four_fingers"),
    shortcut: hasActiveJoker(state, "j_shortcut"),
    smeared: hasActiveJoker(state, "j_smeared"),
    splash: hasActiveJoker(state, "j_splash"),
    pareidolia: hasActiveJoker(state, "j_pareidolia"),
  };
}

export function getProbabilityMultiplier(state: RunState): number {
  const oopsCount = state.jokers.filter((j) => j.id === "j_oops" && !j.debuffed).length;
  return Math.pow(2, oopsCount);
}

/**
 * Resolve Blueprint / Brainstorm copy chains recursively with cycle protection.
 */
export function resolveEffectiveJoker(
  jokers: readonly JokerInstance[],
  slotIndex: number,
): { target: JokerInstance; isCopy: boolean } | null {
  const data = getGameData();
  const visited = new Set<number>();
  let curIdx = slotIndex;
  let isCopy = false;

  while (curIdx >= 0 && curIdx < jokers.length) {
    if (visited.has(curIdx)) return null;
    visited.add(curIdx);

    const cur = jokers[curIdx]!;
    if (cur.debuffed) return null;

    if (cur.id === "j_blueprint") {
      isCopy = true;
      curIdx = curIdx + 1;
      continue;
    }
    if (cur.id === "j_brainstorm") {
      if (curIdx === 0) return null;
      isCopy = true;
      curIdx = 0;
      continue;
    }

    if (isCopy) {
      const def = data.jokersById[cur.id];
      if (!def || !def.compat.blueprint_brainstorm) return null;
    }
    return { target: cur, isCopy };
  }
  return null;
}

/** Compute lowest-ranked held card uid for Raised Fist (rightmost tie-break, skips Stone) */
export function findRaisedFistTargetUid(hand: readonly PlayingCard[]): string | null {
  let lowestVal = Infinity;
  let targetUid: string | null = null;
  for (const c of hand) {
    if (c.enhancement === "Stone") continue;
    const val = rankNumericValue(c.rank);
    if (val <= lowestVal) {
      lowestVal = val;
      targetUid = c.uid;
    }
  }
  return targetUid;
}

/** Roll initial or end-of-round rotating targets for Ancient, Castle, Mail-In Rebate, The Idol, To Do List */
export function rollRotatingTargets(
  state: Pick<RunState, "fullDeck" | "handLevels">,
  rng: KeyedRng,
  prev?: RotatingTargets,
): RotatingTargets {
  const nonStone = state.fullDeck.filter((c) => c.enhancement !== "Stone");

  // Ancient Joker picks uniformly among the 3 suits different from previous suit
  const ancientPool = prev ? SUITS.filter((s) => s !== prev.ancientSuit) : [...SUITS];
  const ancientSuit = rng.pick("rot_ancient", ancientPool);

  // Castle / Mail-In Rebate / The Idol pick from cards currently in fullDeck (excluding Stone!)
  const castleCard = nonStone.length > 0 ? rng.pick("rot_castle", nonStone) : null;
  const mailCard = nonStone.length > 0 ? rng.pick("rot_mail", nonStone) : null;
  const idolCard = nonStone.length > 0 ? rng.pick("rot_idol", nonStone) : null;

  const unlockedHands = (Object.entries(state.handLevels) as [PokerHandName, { unlocked: boolean }][])
    .filter(([, v]) => v.unlocked)
    .map(([k]) => k);
  const todoPool = prev && unlockedHands.length > 1 ? unlockedHands.filter((h) => h !== prev.todoHand) : unlockedHands;
  const todoHand = todoPool.length > 0 ? rng.pick("rot_todo", todoPool) : "High Card";

  return {
    ancientSuit,
    castleSuit: castleCard?.suit ?? rng.pick("rot_castle_fb", SUITS),
    mailRank: mailCard?.rank ?? rng.pick("rot_mail_fb", RANKS),
    idolRank: idolCard?.rank ?? "A",
    idolSuit: idolCard?.suit ?? "Spades",
    todoHand,
  };
}
