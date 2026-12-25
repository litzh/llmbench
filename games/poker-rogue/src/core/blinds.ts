// Complete 30 Blinds Rules Registry (Small + Big + 23 Boss Blinds + 5 Showdown Blinds)

import { getGameData } from "../data/loader.ts";
import { cardMatchesSuit, isFaceCard } from "./hands.ts";
import type { KeyedRng } from "./rng.ts";
import type { GameEvent, PlayingCard, PokerHandName, RunState } from "./types.ts";

export const ALL_BOSS_IDS = [
  "bl_hook",
  "bl_ox",
  "bl_house",
  "bl_wall",
  "bl_wheel",
  "bl_arm",
  "bl_club",
  "bl_fish",
  "bl_psychic",
  "bl_goad",
  "bl_water",
  "bl_window",
  "bl_manacle",
  "bl_eye",
  "bl_mouth",
  "bl_plant",
  "bl_serpent",
  "bl_pillar",
  "bl_needle",
  "bl_head",
  "bl_tooth",
  "bl_flint",
  "bl_mark",
] as const;

export const ALL_SHOWDOWN_IDS = [
  "bl_final_acorn",
  "bl_final_leaf",
  "bl_final_vessel",
  "bl_final_heart",
  "bl_final_bell",
] as const;

export function getEvalFlagsForBlinds(state: RunState): { smeared: boolean; pareidolia: boolean; probMult: number } {
  const smeared = state.jokers.some((j) => j.id === "j_smeared" && !j.debuffed);
  const pareidolia = state.jokers.some((j) => j.id === "j_pareidolia" && !j.debuffed);
  const oopsCount = state.jokers.filter((j) => j.id === "j_oops" && !j.debuffed).length;
  return { smeared, pareidolia, probMult: Math.pow(2, oopsCount) };
}

/** Recompute `card.debuffed` for all cards in round under active Boss Blind + Double or Nothing */
export function applyBlindDebuffs(state: RunState): void {
  const rs = state.roundState;
  const { smeared, pareidolia } = getEvalFlagsForBlinds(state);

  const checkCardDebuff = (card: PlayingCard): boolean => {
    if (card.permanentlyDebuffed) return true;
    if (!rs || rs.blind.disabled) return false;
    const bid = rs.blind.id;
    switch (bid) {
      case "bl_club":
        return card.enhancement !== "Stone" && (card.enhancement === "Wild" || cardMatchesSuit(card, "Clubs", smeared));
      case "bl_goad":
        return card.enhancement !== "Stone" && (card.enhancement === "Wild" || cardMatchesSuit(card, "Spades", smeared));
      case "bl_window":
        return card.enhancement !== "Stone" && (card.enhancement === "Wild" || cardMatchesSuit(card, "Diamonds", smeared));
      case "bl_head":
        return card.enhancement !== "Stone" && (card.enhancement === "Wild" || cardMatchesSuit(card, "Hearts", smeared));
      case "bl_plant":
        return isFaceCard(card, pareidolia);
      case "bl_pillar":
        return card.playedThisAnte;
      case "bl_final_leaf":
        return !rs.verdantLeafSoldJoker;
      default:
        return false;
    }
  };

  if (rs) {
    for (const c of rs.hand) c.debuffed = checkCardDebuff(c);
    for (const c of rs.drawPile) c.debuffed = checkCardDebuff(c);
    for (const c of rs.discardPile) c.debuffed = checkCardDebuff(c);
  }
}

/** Determine whether a newly drawn card should be flipped face-down */
export function shouldDrawFaceDown(
  state: RunState,
  card: PlayingCard,
  context: "initial" | "after_play" | "after_discard",
  rng: KeyedRng,
): boolean {
  const rs = state.roundState;
  const { pareidolia, probMult } = getEvalFlagsForBlinds(state);

  // X-ray Vision challenge: 1 in 4 face down (explicitly unaffected by Oops! All 6s)
  if (state.challengeRules?.xrayChance && rng.nextFloat("xray_flip") < state.challengeRules.xrayChance) {
    return true;
  }

  if (!rs || rs.blind.disabled) return false;
  switch (rs.blind.id) {
    case "bl_house":
      return context === "initial";
    case "bl_fish":
      return context === "after_play";
    case "bl_mark":
      return isFaceCard(card, pareidolia);
    case "bl_wheel":
      return rng.rollListed("the_wheel_flip", 1, 7, probMult);
    default:
      return false;
  }
}

/** Apply Cerulean Bell force-selection after drawing hand */
export function applyCeruleanBellSelection(state: RunState, rng: KeyedRng, events: GameEvent[]): void {
  const rs = state.roundState;
  if (!rs || rs.blind.disabled || rs.blind.id !== "bl_final_bell") return;
  if (rs.hand.length === 0) return;
  if (rs.hand.some((c) => c.forceSelected)) return;
  const idx = rng.nextInt(`bell_ante${state.ante}_r${state.round}`, 0, rs.hand.length - 1);
  rs.hand[idx]!.forceSelected = true;
  events.push({
    type: "BOSS_TRIGGERED",
    blindName: "Cerulean Bell",
    detail: `Force-selected card at position ${idx + 1}`,
  });
}

/** Apply Crimson Heart: temporarily debuff 1 random non-perishable-debuffed Joker */
export function applyCrimsonHeartDebuff(state: RunState, rng: KeyedRng, events: GameEvent[]): void {
  const rs = state.roundState;
  if (!rs || rs.blind.disabled || rs.blind.id !== "bl_final_heart") return;
  // Clear previous Crimson Heart temporary debuff (preserve permanent Perishable debuff!)
  let prevUid: string | null = null;
  for (const j of state.jokers) {
    if (j.debuffedByBoss) {
      prevUid = j.uid;
      j.debuffedByBoss = false;
      j.debuffed = j.perishableRoundsLeft !== null && j.perishableRoundsLeft <= 0;
    }
  }
  const eligible = state.jokers.filter((j) => !j.debuffed);
  if (eligible.length === 0) return;
  const preferred = eligible.length > 1 ? eligible.filter((j) => j.uid !== prevUid) : eligible;
  const picked = rng.pick(`crimson_heart_r${state.round}`, preferred);
  picked.debuffedByBoss = true;
  picked.debuffed = true;
  const jName = getGameData().jokersById[picked.id]?.name_en ?? picked.id;
  events.push({
    type: "BOSS_TRIGGERED",
    blindName: "Crimson Heart",
    detail: `Disabled ${jName} for this hand`,
  });
}

/** Disable active Boss Blind (via Luchador or Chicot) and normalize Wall/Vessel score */
export function disableActiveBossBlind(state: RunState, events: GameEvent[], source: string): void {
  const rs = state.roundState;
  if (!rs || rs.blind.slot !== 2 || rs.blind.disabled) return;
  rs.blind.disabled = true;
  state.blindsInAnte[2]!.disabled = true;

  // The Wall (4x) and Violet Vessel (6x) drop back to 2x; The Needle stays 1x
  if (rs.blind.id === "bl_wall" || rs.blind.id === "bl_final_vessel") {
    rs.blind.targetScore = Math.floor((rs.blind.targetScore * 2) / rs.blind.multiplier);
    rs.blind.multiplier = 2;
  }

  // Clear Crimson Heart debuff, Amber Acorn face-down, Cerulean Bell force-selected, card debuffs
  for (const j of state.jokers) {
    j.faceDown = false;
    if (j.debuffedByBoss) {
      j.debuffedByBoss = false;
      j.debuffed = j.perishableRoundsLeft !== null && j.perishableRoundsLeft <= 0;
    }
  }
  for (const c of rs.hand) {
    c.faceDown = false;
    c.forceSelected = false;
  }
  applyBlindDebuffs(state);

  events.push({
    type: "INFO",
    message: `${source} disabled Boss Blind ${rs.blind.name}!`,
  });
}

/** Check Phase 0 Boss Blind hand restrictions (returns block reason or null if legal) */
export function checkBlindHandRestriction(
  state: RunState,
  playedCards: readonly PlayingCard[],
  handName: PokerHandName,
): string | null {
  const rs = state.roundState;
  if (!rs || rs.blind.disabled) return null;

  switch (rs.blind.id) {
    case "bl_psychic":
      if (playedCards.length < 5) return "The Psychic requires playing 5 cards";
      return null;
    case "bl_eye":
      if (rs.playedHandTypesThisRound.includes(handName)) {
        return `The Eye forbids repeating ${handName} this round`;
      }
      return null;
    case "bl_mouth":
      if (rs.firstHandTypeThisRound !== null && rs.firstHandTypeThisRound !== handName) {
        return `The Mouth only allows ${rs.firstHandTypeThisRound} this round`;
      }
      return null;
    default:
      return null;
  }
}
