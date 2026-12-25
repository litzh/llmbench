// Complete 52 Consumables Execution Engine (22 Tarot + 12 Planet + 18 Spectral)

import { getGameData } from "../data/loader.ts";
import { isUnlocked } from "./availability.ts";
import { calcSellValue, getDiscountPercent } from "./pricing.ts";
import type { KeyedRng } from "./rng.ts";
import {
  RANKS,
  SUITS,
  type ConsumableInstance,
  type Edition,
  type Enhancement,
  type GameEvent,
  type JokerInstance,
  type PlayingCard,
  type PokerHandName,
  type Rank,
  type RunState,
  type Seal,
  type Sticker,
  type Suit,
} from "./types.ts";

export const PLANET_TO_HAND: Record<string, PokerHandName> = {
  c_pluto: "High Card",
  c_mercury: "Pair",
  c_uranus: "Two Pair",
  c_venus: "Three of a Kind",
  c_saturn: "Straight",
  c_jupiter: "Flush",
  c_earth: "Full House",
  c_mars: "Four of a Kind",
  c_neptune: "Straight Flush",
  c_planet_x: "Five of a Kind",
  c_ceres: "Flush House",
  c_eris: "Flush Five",
};

const NON_STONE_ENHANCEMENTS: Enhancement[] = ["Bonus", "Mult", "Wild", "Glass", "Steel", "Gold", "Lucky"];
const FACE_RANKS: Rank[] = ["J", "Q", "K"];
const NUMBER_RANKS: Rank[] = ["2", "3", "4", "5", "6", "7", "8", "9", "10"];

export function getPlanetIdForHand(handName: PokerHandName): string {
  for (const [cid, h] of Object.entries(PLANET_TO_HAND)) {
    if (h === handName) return cid;
  }
  return "c_pluto";
}

function shortCard(card: PlayingCard): string {
  const sym: Record<string, string> = { Spades: "S", Hearts: "H", Clubs: "C", Diamonds: "D" };
  if (card.enhancement === "Stone") return "[Stone]";
  return `${card.rank}${sym[card.suit] ?? card.suit[0]}`;
}

export function getEffectiveConsumableSlots(state: RunState): number {
  const negCount = state.consumables.filter((c) => c.edition === "Negative").length;
  return state.consumableSlots + negCount;
}

export function getEffectiveJokerSlots(state: RunState): number {
  const negCount = state.jokers.filter((j) => j.edition === "Negative").length;
  return state.jokerSlots + negCount;
}

export function createJokerInstance(
  state: RunState,
  jokerId: string,
  edition: Edition = "Base",
  stickers: Sticker[] = [],
): JokerInstance {
  const st = [...stickers];
  if (state.challengeRules?.allJokersEternal && !st.includes("Eternal")) {
    st.push("Eternal");
  }
  const hasPerishable = st.includes("Perishable");
  const initState: Record<string, number | string | boolean> = {};
  if (jokerId === "j_ice_cream") initState["chips"] = 100;
  if (jokerId === "j_popcorn") initState["mult"] = 20;
  if (jokerId === "j_ramen") initState["xMult"] = 2;
  if (jokerId === "j_selzer") initState["handsLeft"] = 10;
  if (jokerId === "j_turtle_bean") initState["handSize"] = 5;
  if (jokerId === "j_loyalty_card") initState["remaining"] = 5;
  if (jokerId === "j_rocket") initState["payout"] = 1;
  if (jokerId === "j_invisible") initState["rounds"] = 0;
  if (jokerId === "j_yorick") {
    initState["xMult"] = 1;
    initState["discardsLeft"] = 23;
  }
  if (
    jokerId === "j_constellation" ||
    jokerId === "j_madness" ||
    jokerId === "j_vampire" ||
    jokerId === "j_hologram" ||
    jokerId === "j_obelisk" ||
    jokerId === "j_lucky_cat" ||
    jokerId === "j_campfire" ||
    jokerId === "j_glass" ||
    jokerId === "j_hit_the_road" ||
    jokerId === "j_caino"
  ) {
    initState["xMult"] = 1;
  }

  return {
    uid: `j_${state.nextUid++}`,
    id: jokerId,
    edition,
    stickers: st,
    perishableRoundsLeft: hasPerishable ? 5 : null,
    debuffed: false,
    debuffedByBoss: false,
    faceDown: false,
    pinned: false,
    extraSellValue: 0,
    state: initState,
  };
}

export function createConsumableInstance(
  state: RunState,
  consumableId: string,
  edition: "Base" | "Negative" = "Base",
): ConsumableInstance {
  const def = getGameData().consumablesById[consumableId];
  if (!def) throw new Error(`Unknown consumable id: ${consumableId}`);
  return {
    uid: `cons_${state.nextUid++}`,
    id: consumableId,
    kind: def.type,
    edition,
    extraSellValue: 0,
  };
}

export function getActiveHand(state: RunState): PlayingCard[] | null {
  if (state.phase === "BOOSTER_PACK" && state.boosterPack) {
    return state.boosterPack.tempHand;
  }
  if (state.phase === "PLAYING_BLIND" && state.roundState) {
    return state.roundState.hand;
  }
  return null;
}

function syncCardToFullDeck(state: RunState, updated: PlayingCard): void {
  const idx = state.fullDeck.findIndex((c) => c.uid === updated.uid);
  if (idx !== -1) {
    state.fullDeck[idx] = { ...updated, faceDown: false, forceSelected: false };
  }
}

export function notifyPlayingCardsAdded(state: RunState, count: number, events: GameEvent[]): void {
  if (count <= 0) return;
  for (const j of state.jokers) {
    if (j.debuffed || j.id !== "j_hologram") continue;
    const cur = typeof j.state["xMult"] === "number" ? j.state["xMult"] : 1;
    const next = Math.round((cur + 0.25 * count) * 100) / 100;
    j.state["xMult"] = next;
    events.push({ type: "JOKER_TRIGGERED", jokerName: "Hologram", phase: "OnCardAdded", note: `Scaled to X${next} Mult` });
  }
}

export function notifyPlayingCardDestroyed(
  state: RunState,
  card: PlayingCard,
  fromSpectral: boolean,
  events: GameEvent[],
): void {
  const pareidolia = state.jokers.some((j) => j.id === "j_pareidolia" && !j.debuffed);
  const isFace = pareidolia || (card.enhancement !== "Stone" && (card.rank === "J" || card.rank === "Q" || card.rank === "K"));

  for (const j of state.jokers) {
    if (j.debuffed) continue;
    if (j.id === "j_caino" && isFace) {
      const cur = typeof j.state["xMult"] === "number" ? j.state["xMult"] : 1;
      j.state["xMult"] = cur + 1;
      events.push({ type: "JOKER_TRIGGERED", jokerName: "Canio", phase: "OnDestroy", note: `Scaled to X${j.state["xMult"]} Mult` });
    }
    // Note: vanilla quirk documented in wiki: Glass Joker scales on shatter/Hanged Man/Trading Card, not Spectral destroy
    if (j.id === "j_glass" && card.enhancement === "Glass" && !fromSpectral) {
      const cur = typeof j.state["xMult"] === "number" ? j.state["xMult"] : 1;
      j.state["xMult"] = Math.round((cur + 0.75) * 100) / 100;
      events.push({ type: "JOKER_TRIGGERED", jokerName: "Glass Joker", phase: "OnDestroy", note: `Scaled to X${j.state["xMult"]} Mult` });
    }
  }
}

function removeCardFromEverywhere(state: RunState, uid: string): void {
  // The caller may keep the active hand reference to add replacement cards.
  const hand = getActiveHand(state);
  const index = hand?.findIndex(c => c.uid === uid) ?? -1;
  if (hand && index !== -1) hand.splice(index, 1);
  state.fullDeck = state.fullDeck.filter((c) => c.uid !== uid);
  if (state.roundState) {
    state.roundState.drawPile = state.roundState.drawPile.filter((c) => c.uid !== uid);
    state.roundState.discardPile = state.roundState.discardPile.filter((c) => c.uid !== uid);
  }
}

/** Bounds used by both the resolver and the public action enumerator. */
export function consumableTargets(id: string): readonly [min: number, max: number] {
  switch (id) {
    case "c_death": return [2, 2];
    case "c_star": case "c_moon": case "c_sun": case "c_world": return [1, 3];
    case "c_magician": case "c_empress": case "c_heirophant":
    case "c_strength": case "c_hanged_man": return [1, 2];
    case "c_lovers": case "c_chariot": case "c_justice": case "c_devil": case "c_tower":
    case "c_talisman": case "c_deja_vu": case "c_trance": case "c_medium":
    case "c_aura": case "c_cryptid": return [1, 1];
    default: return [0, 0];
  }
}

function selectTargetCards(
  state: RunState,
  targets: number[] | undefined,
  consumableId: string,
  cardName: string,
): PlayingCard[] {
  const [minCount, maxCount] = consumableTargets(consumableId);
  const hand = getActiveHand(state);
  if (!hand) {
    throw new Error(`${cardName} requires an active hand (use during Blind or Arcana/Spectral Pack)`);
  }
  const idxs = targets ?? [];
  if (idxs.length < minCount || idxs.length > maxCount) {
    throw new Error(
      `${cardName} requires selecting ${minCount === maxCount ? minCount : `${minCount}..${maxCount}`} card(s)`,
    );
  }
  if (new Set(idxs).size !== idxs.length) {
    throw new Error("Duplicate card indices in target selection");
  }
  return idxs.map((i) => {
    const c = hand[i];
    if (!c) throw new Error(`Invalid target card index ${i + 1}`);
    return c;
  });
}

function nextRank(rank: Rank): Rank {
  const idx = RANKS.indexOf(rank);
  return RANKS[(idx + 1) % RANKS.length]!;
}

function rollWeightedFoilHoloPoly(rng: KeyedRng, key: string): Exclude<Edition, "Base" | "Negative"> {
  const r = rng.nextFloat(key);
  if (r < 0.5) return "Foil";
  if (r < 0.85) return "Holographic";
  return "Polychrome";
}

export function isJokerSpawnEligible(state: RunState, jokerId: string): boolean {
  if (state.challengeRules?.bannedJokers.includes(jokerId)) return false;
  const def = getGameData().jokersById[jokerId];
  if (!def) return false;
  // The Soul must be able to grant a legendary before its first discovery.
  if (def.rarity !== "Legendary" && !isUnlocked(def, state.config.unlocks)) return false;
  switch (jokerId) {
    case "j_steel_joker":
      return state.fullDeck.some((c) => c.enhancement === "Steel");
    case "j_stone":
      return state.fullDeck.some((c) => c.enhancement === "Stone");
    case "j_lucky_cat":
      return state.fullDeck.some((c) => c.enhancement === "Lucky");
    case "j_ticket":
      return state.fullDeck.some((c) => c.enhancement === "Gold");
    case "j_glass":
      return state.fullDeck.some((c) => c.enhancement === "Glass");
    case "j_gros_michel":
      return !state.grosMichelExtinct;
    case "j_cavendish":
      return state.grosMichelExtinct;
    default:
      return true;
  }
}

export function pickRandomPoolJoker(
  state: RunState,
  rng: KeyedRng,
  key: string,
  forcedRarity?: "Common" | "Uncommon" | "Rare" | "Legendary",
): string {
  const data = getGameData();
  const hasShowman = state.jokers.some((j) => j.id === "j_ring_master" && !j.debuffed);
  const ownedIds = hasShowman ? new Set<string>() : new Set(state.jokers.map((j) => j.id));

  const rarity =
    forcedRarity ??
    (() => {
      const r = rng.nextFloat(`${key}_rarity`);
      return r < 0.7 ? "Common" : r < 0.95 ? "Uncommon" : "Rare";
    })();

  const pool = data.jokers
    .filter((j) => j.rarity === rarity && isJokerSpawnEligible(state, j.id) && !ownedIds.has(j.id))
    .map((j) => j.id);

  if (pool.length === 0) return "j_joker";
  return rng.pick(key, pool);
}

/**
 * Execute any of the 52 consumable cards (caller removes from consumable slot first).
 */
export function executeConsumable(
  state: RunState,
  consumableId: string,
  targets: number[] | undefined,
  rng: KeyedRng,
  events: GameEvent[],
): void {
  const data = getGameData();
  const def = data.consumablesById[consumableId];
  if (!def) throw new Error(`Unknown consumable: ${consumableId}`);

  // 1. All 12 Planet Cards
  const planetHand = PLANET_TO_HAND[consumableId];
  if (planetHand) {
    const hl = state.handLevels[planetHand];
    hl.level += 1;
    state.lastTarotOrPlanetId = consumableId;
    if (!state.uniquePlanetsUsed.includes(consumableId)) {
      state.uniquePlanetsUsed.push(consumableId);
    }
    // Scale Constellation (+X0.1 Mult per Planet used)
    for (const j of state.jokers) {
      if (!j.debuffed && j.id === "j_constellation") {
        const cur = typeof j.state["xMult"] === "number" ? j.state["xMult"] : 1;
        j.state["xMult"] = Math.round((cur + 0.1) * 100) / 100;
        events.push({ type: "JOKER_TRIGGERED", jokerName: "Constellation", phase: "OnPlanet", note: `Scaled to X${j.state["xMult"]} Mult` });
      }
    }
    events.push({ type: "LEVEL_UP", handName: planetHand, newLevel: hl.level });
    events.push({ type: "CONSUMABLE_USED", name: def.name_en, detail: `Upgraded ${planetHand} to Lv.${hl.level}` });
    return;
  }

  // Track Tarot usage for Fortune Teller
  if (def.type === "Tarot") {
    state.tarotsUsed += 1;
  }

  const applyEnhancement = (enh: Enhancement) => {
    const cards = selectTargetCards(state, targets, consumableId, def.name_en);
    for (const c of cards) {
      c.enhancement = enh;
      // Modifying Enhancement clears The Pillar / Double or Nothing debuff per wiki rules
      c.permanentlyDebuffed = false;
      syncCardToFullDeck(state, c);
    }
    events.push({
      type: "CONSUMABLE_USED",
      name: def.name_en,
      detail: `Enhanced ${cards.map(shortCard).join(", ")} -> ${enh}`,
    });
  };

  const applySuit = (suit: Suit) => {
    const cards = selectTargetCards(state, targets, consumableId, def.name_en);
    for (const c of cards) {
      c.suit = suit;
      syncCardToFullDeck(state, c);
    }
    events.push({
      type: "CONSUMABLE_USED",
      name: def.name_en,
      detail: `Converted ${cards.length} card(s) to ${suit}`,
    });
  };

  const applySeal = (seal: Seal) => {
    const [card] = selectTargetCards(state, targets, consumableId, def.name_en);
    card!.seal = seal;
    syncCardToFullDeck(state, card!);
    events.push({
      type: "CONSUMABLE_USED",
      name: def.name_en,
      detail: `Added ${seal} Seal to ${shortCard(card!)}`,
    });
  };

  const probMult = Math.pow(2, state.jokers.filter((j) => j.id === "j_oops" && !j.debuffed).length);
  const hasShowman = state.jokers.some((j) => j.id === "j_ring_master" && !j.debuffed);

  switch (consumableId) {
    // --- 22 TAROT CARDS ---
    case "c_fool": {
      if (!state.lastTarotOrPlanetId || state.lastTarotOrPlanetId === "c_fool") {
        throw new Error("The Fool has no previous Tarot or Planet card to copy");
      }
      if (state.consumables.length >= getEffectiveConsumableSlots(state)) {
        throw new Error("No consumable slot room for The Fool");
      }
      const created = createConsumableInstance(state, state.lastTarotOrPlanetId, "Base");
      state.consumables.push(created);
      events.push({
        type: "CONSUMABLE_USED",
        name: def.name_en,
        detail: `Created ${data.consumablesById[created.id]?.name_en ?? created.id}`,
      });
      return; // The Fool does NOT overwrite lastTarotOrPlanetId
    }
    case "c_magician":
      applyEnhancement("Lucky");
      break;
    case "c_empress":
      applyEnhancement("Mult");
      break;
    case "c_heirophant":
      applyEnhancement("Bonus");
      break;
    case "c_lovers":
      applyEnhancement("Wild");
      break;
    case "c_chariot":
      applyEnhancement("Steel");
      break;
    case "c_justice":
      applyEnhancement("Glass");
      break;
    case "c_devil":
      applyEnhancement("Gold");
      break;
    case "c_tower":
      applyEnhancement("Stone");
      break;
    case "c_star":
      applySuit("Diamonds");
      break;
    case "c_moon":
      applySuit("Clubs");
      break;
    case "c_sun":
      applySuit("Hearts");
      break;
    case "c_world":
      applySuit("Spades");
      break;
    case "c_high_priestess": {
      const cap = getEffectiveConsumableSlots(state);
      const unlockedPlanets = data.consumables.planet.filter((p) => {
        const h = PLANET_TO_HAND[p.id];
        return h && state.handLevels[h].unlocked && !state.challengeRules?.bannedConsumables.includes(p.id);
      });
      const createdNames: string[] = [];
      for (let i = 0; i < 2; i++) {
        if (state.consumables.length >= cap) break;
        const owned = hasShowman ? new Set<string>() : new Set(state.consumables.map((c) => c.id));
        const pool = unlockedPlanets.filter((p) => !owned.has(p.id));
        const picked = pool.length > 0 ? rng.pick("high_priestess", pool).id : "c_pluto";
        state.consumables.push(createConsumableInstance(state, picked));
        createdNames.push(data.consumablesById[picked]?.name_en ?? picked);
      }
      events.push({
        type: "CONSUMABLE_USED",
        name: def.name_en,
        detail: createdNames.length > 0 ? `Created ${createdNames.join(", ")}` : "No room",
      });
      break;
    }
    case "c_emperor": {
      const cap = getEffectiveConsumableSlots(state);
      const createdNames: string[] = [];
      for (let i = 0; i < 2; i++) {
        if (state.consumables.length >= cap) break;
        const owned = hasShowman ? new Set<string>() : new Set(state.consumables.map((c) => c.id));
        const pool = data.consumables.tarot.filter(
          (t) => !owned.has(t.id) && !state.challengeRules?.bannedConsumables.includes(t.id),
        );
        const picked = pool.length > 0 ? rng.pick("emperor", pool).id : "c_strength";
        state.consumables.push(createConsumableInstance(state, picked));
        createdNames.push(data.consumablesById[picked]?.name_en ?? picked);
      }
      events.push({
        type: "CONSUMABLE_USED",
        name: def.name_en,
        detail: createdNames.length > 0 ? `Created ${createdNames.join(", ")}` : "No room",
      });
      break;
    }
    case "c_hermit": {
      const gain = state.money > 0 ? Math.min(20, state.money) : 0;
      state.money += gain;
      events.push({ type: "CONSUMABLE_USED", name: def.name_en, detail: `Gained +$${gain}` });
      break;
    }
    case "c_temperance": {
      const discount = getDiscountPercent(state.vouchers);
      let totalSell = 0;
      for (const j of state.jokers) {
        const jDef = data.jokersById[j.id];
        totalSell += calcSellValue({
          baseCost: jDef?.cost ?? 4,
          edition: j.edition,
          inflationCount: state.inflationCount,
          discountPercent: discount,
          isRental: j.stickers.includes("Rental"),
          extraSellValue: j.extraSellValue,
        });
      }
      const gain = Math.min(50, totalSell);
      state.money += gain;
      events.push({ type: "CONSUMABLE_USED", name: def.name_en, detail: `Gained +$${gain}` });
      break;
    }
    case "c_wheel_of_fortune": {
      const eligible = state.jokers.filter((j) => j.edition === "Base");
      if (eligible.length === 0) {
        throw new Error("The Wheel of Fortune requires at least one Base-edition Joker");
      }
      if (rng.rollListed("wheel_of_fortune", 1, 4, probMult)) {
        const target = rng.pick("wheel_target", eligible);
        const ed = rollWeightedFoilHoloPoly(rng, "wheel_edition");
        target.edition = ed;
        events.push({
          type: "CONSUMABLE_USED",
          name: def.name_en,
          detail: `${data.jokersById[target.id]?.name_en ?? target.id} became ${ed}!`,
        });
      } else {
        events.push({ type: "CONSUMABLE_USED", name: def.name_en, detail: "Nope!" });
      }
      break;
    }
    case "c_strength": {
      const cards = selectTargetCards(state, targets, consumableId, def.name_en);
      for (const c of cards) {
        c.rank = nextRank(c.rank);
        syncCardToFullDeck(state, c);
      }
      events.push({
        type: "CONSUMABLE_USED",
        name: def.name_en,
        detail: `Increased rank -> ${cards.map(shortCard).join(", ")}`,
      });
      break;
    }
    case "c_hanged_man": {
      const cards = selectTargetCards(state, targets, consumableId, def.name_en);
      for (const c of cards) {
        removeCardFromEverywhere(state, c.uid);
        notifyPlayingCardDestroyed(state, c, false, events);
        events.push({ type: "CARD_DESTROYED", cardLabel: shortCard(c), reason: "The Hanged Man" });
      }
      events.push({ type: "CONSUMABLE_USED", name: def.name_en, detail: `Destroyed ${cards.length} card(s)` });
      break;
    }
    case "c_death": {
      const cards = selectTargetCards(state, targets, consumableId, def.name_en);
      const [idxA, idxB] = targets!;
      const leftCard = idxA! < idxB! ? cards[0]! : cards[1]!;
      const rightCard = idxA! < idxB! ? cards[1]! : cards[0]!;
      const before = shortCard(leftCard);
      leftCard.rank = rightCard.rank;
      leftCard.suit = rightCard.suit;
      leftCard.enhancement = rightCard.enhancement;
      leftCard.edition = rightCard.edition;
      leftCard.seal = rightCard.seal;
      leftCard.permaChips = rightCard.permaChips;
      syncCardToFullDeck(state, leftCard);
      events.push({
        type: "CONSUMABLE_USED",
        name: def.name_en,
        detail: `Converted ${before} into ${shortCard(rightCard)}`,
      });
      break;
    }
    case "c_judgement": {
      if (state.jokers.length >= getEffectiveJokerSlots(state)) {
        throw new Error("No Joker slot room for Judgement");
      }
      const pickedId = pickRandomPoolJoker(state, rng, "judgement");
      state.jokers.push(createJokerInstance(state, pickedId));
      events.push({
        type: "CONSUMABLE_USED",
        name: def.name_en,
        detail: `Created Joker: ${data.jokersById[pickedId]?.name_en ?? pickedId}`,
      });
      break;
    }

    // --- ALL 18 SPECTRAL CARDS ---
    case "c_familiar":
    case "c_grim":
    case "c_incantation": {
      const hand = getActiveHand(state);
      if (!hand || hand.length === 0) throw new Error(`${def.name_en} requires cards in hand`);
      // Destroy 1 random card in hand
      const destroyIdx = rng.nextInt(`${consumableId}_destroy`, 0, hand.length - 1);
      const target = hand[destroyIdx]!;
      removeCardFromEverywhere(state, target.uid);
      notifyPlayingCardDestroyed(state, target, true, events);
      events.push({ type: "CARD_DESTROYED", cardLabel: shortCard(target), reason: def.name_en });

      // Add N enhanced cards (never Stone per wiki!)
      const spec =
        consumableId === "c_familiar"
          ? { count: 3, ranks: FACE_RANKS }
          : consumableId === "c_grim"
            ? { count: 2, ranks: ["A" as Rank] }
            : { count: 4, ranks: NUMBER_RANKS };
      const addedLabels: string[] = [];
      for (let i = 0; i < spec.count; i++) {
        const nc: PlayingCard = {
          uid: `c_${state.nextUid++}`,
          rank: rng.pick(`${consumableId}_rank`, spec.ranks),
          suit: rng.pick(`${consumableId}_suit`, SUITS),
          enhancement: rng.pick(`${consumableId}_enh`, NON_STONE_ENHANCEMENTS),
          edition: "Base",
          seal: null,
          permaChips: 0,
          debuffed: false,
          permanentlyDebuffed: false,
          faceDown: false,
          forceSelected: false,
          playedThisAnte: false,
        };
        state.fullDeck.push(nc);
        hand.push({ ...nc });
        addedLabels.push(shortCard(nc));
      }
      notifyPlayingCardsAdded(state, spec.count, events);
      events.push({
        type: "CONSUMABLE_USED",
        name: def.name_en,
        detail: `Destroyed ${shortCard(target)}, added ${addedLabels.join(", ")}`,
      });
      return;
    }
    case "c_talisman":
      applySeal("Gold");
      return;
    case "c_deja_vu":
      applySeal("Red");
      return;
    case "c_trance":
      applySeal("Blue");
      return;
    case "c_medium":
      applySeal("Purple");
      return;
    case "c_aura": {
      const [card] = selectTargetCards(state, targets, consumableId, def.name_en);
      if (card!.edition !== "Base") {
        throw new Error("Aura can only be applied to a Base-edition card");
      }
      const ed = rollWeightedFoilHoloPoly(rng, "aura_edition");
      card!.edition = ed;
      syncCardToFullDeck(state, card!);
      events.push({
        type: "CONSUMABLE_USED",
        name: def.name_en,
        detail: `Applied ${ed} to ${shortCard(card!)}`,
      });
      return;
    }
    case "c_wraith": {
      if (state.jokers.length >= getEffectiveJokerSlots(state)) {
        throw new Error("No Joker slot room for Wraith");
      }
      const pickedId = pickRandomPoolJoker(state, rng, "wraith", "Rare");
      state.jokers.push(createJokerInstance(state, pickedId));
      state.money = 0;
      events.push({
        type: "CONSUMABLE_USED",
        name: def.name_en,
        detail: `Created Rare Joker ${data.jokersById[pickedId]?.name_en ?? pickedId}, money set to $0`,
      });
      return;
    }
    case "c_sigil": {
      const hand = getActiveHand(state);
      if (!hand || hand.length === 0) throw new Error("Sigil requires cards in hand");
      const newSuit = rng.pick("sigil_suit", SUITS);
      for (const c of hand) {
        c.suit = newSuit;
        syncCardToFullDeck(state, c);
      }
      events.push({ type: "CONSUMABLE_USED", name: def.name_en, detail: `Converted all ${hand.length} cards in hand to ${newSuit}` });
      return;
    }
    case "c_ouija": {
      const hand = getActiveHand(state);
      if (!hand || hand.length === 0) throw new Error("Ouija requires cards in hand");
      const newRank = rng.pick("ouija_rank", RANKS);
      for (const c of hand) {
        c.rank = newRank;
        syncCardToFullDeck(state, c);
      }
      state.handSize -= 1;
      events.push({
        type: "CONSUMABLE_USED",
        name: def.name_en,
        detail: `Converted all ${hand.length} cards in hand to ${newRank}, -1 hand size (now ${state.handSize})`,
      });
      return;
    }
    case "c_ectoplasm": {
      const eligible = state.jokers.filter((j) => j.edition === "Base");
      if (eligible.length === 0) throw new Error("Ectoplasm requires at least one Base-edition Joker");
      const target = rng.pick("ectoplasm_target", eligible);
      target.edition = "Negative";
      state.ectoplasmUses += 1;
      state.handSize -= state.ectoplasmUses;
      events.push({
        type: "CONSUMABLE_USED",
        name: def.name_en,
        detail: `${data.jokersById[target.id]?.name_en ?? target.id} became Negative, -${state.ectoplasmUses} hand size (now ${state.handSize})`,
      });
      return;
    }
    case "c_immolate": {
      const hand = getActiveHand(state);
      if (!hand || hand.length === 0) throw new Error("Immolate requires cards in hand");
      const count = Math.min(5, hand.length);
      const toDestroy = rng.shuffle("immolate", hand).slice(0, count);
      for (const c of toDestroy) {
        removeCardFromEverywhere(state, c.uid);
        notifyPlayingCardDestroyed(state, c, true, events);
        events.push({ type: "CARD_DESTROYED", cardLabel: shortCard(c), reason: "Immolate" });
      }
      state.money += 20;
      events.push({ type: "CONSUMABLE_USED", name: def.name_en, detail: `Destroyed ${count} cards, gained +$20` });
      return;
    }
    case "c_ankh": {
      if (state.jokers.length === 0) throw new Error("Ankh requires at least one Joker");
      const source = rng.pick("ankh_target", state.jokers);
      const copy: JokerInstance = structuredClone(source);
      copy.uid = `j_${state.nextUid++}`;
      if (copy.edition === "Negative") copy.edition = "Base"; // Ankh strips Negative!
      copy.pinned = false;
      // Destroy all other non-Eternal jokers
      state.jokers = state.jokers.filter((j) => j.uid === source.uid || j.stickers.includes("Eternal"));
      state.jokers.push(copy);
      events.push({
        type: "CONSUMABLE_USED",
        name: def.name_en,
        detail: `Copied ${data.jokersById[source.id]?.name_en ?? source.id} and destroyed other non-Eternal Jokers`,
      });
      return;
    }
    case "c_hex": {
      const eligible = state.jokers.filter((j) => j.edition === "Base");
      if (eligible.length === 0) throw new Error("Hex requires at least one Base-edition Joker");
      const target = rng.pick("hex_target", eligible);
      target.edition = "Polychrome";
      state.jokers = state.jokers.filter((j) => j.uid === target.uid || j.stickers.includes("Eternal"));
      events.push({
        type: "CONSUMABLE_USED",
        name: def.name_en,
        detail: `Applied Polychrome to ${data.jokersById[target.id]?.name_en ?? target.id} and destroyed other non-Eternal Jokers`,
      });
      return;
    }
    case "c_cryptid": {
      const hand = getActiveHand(state);
      const [card] = selectTargetCards(state, targets, consumableId, def.name_en);
      for (let i = 0; i < 2; i++) {
        const copy: PlayingCard = { ...card!, uid: `c_${state.nextUid++}`, faceDown: false, forceSelected: false };
        state.fullDeck.push(copy);
        hand!.push({ ...copy });
      }
      notifyPlayingCardsAdded(state, 2, events);
      events.push({ type: "CONSUMABLE_USED", name: def.name_en, detail: `Created 2 copies of ${shortCard(card!)}` });
      return;
    }
    case "c_soul": {
      if (state.jokers.length >= getEffectiveJokerSlots(state)) {
        throw new Error("No Joker slot room for The Soul");
      }
      const pickedId = pickRandomPoolJoker(state, rng, "soul", "Legendary");
      state.jokers.push(createJokerInstance(state, pickedId));
      events.push({
        type: "CONSUMABLE_USED",
        name: def.name_en,
        detail: `Created Legendary Joker: ${data.jokersById[pickedId]?.name_en ?? pickedId}`,
      });
      return;
    }
    case "c_black_hole": {
      for (const h of data.pokerHands) {
        state.handLevels[h.name_en].level += 1;
      }
      events.push({ type: "CONSUMABLE_USED", name: def.name_en, detail: "Upgraded ALL 12 poker hands by +1 level!" });
      return;
    }
    default:
      throw new Error(`Unhandled consumable: ${consumableId}`);
  }

  // Record Tarot for The Fool (Spectral cards never update lastTarotOrPlanetId)
  if (def.type === "Tarot") {
    state.lastTarotOrPlanetId = consumableId;
  }
}
