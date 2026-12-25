// Full Replica Deterministic Poker Rogue Headless Engine
// Supports all 15 Decks, 8 Stakes, 3 Stickers, 30 Blinds, 52 Consumables, 150 Jokers, 32 Vouchers, 24 Tags, 20 Challenges.

import { getGameData } from "../data/loader.ts";
import {
  ALL_BOSS_IDS,
  ALL_SHOWDOWN_IDS,
  applyBlindDebuffs,
  applyCeruleanBellSelection,
  applyCrimsonHeartDebuff,
  shouldDrawFaceDown,
} from "./blinds.ts";
import { applyChallengeSetup } from "./challenges.ts";
import {
  createConsumableInstance,
  createJokerInstance,
  executeConsumable,
  getEffectiveConsumableSlots,
  getEffectiveJokerSlots,
  getPlanetIdForHand,
  notifyPlayingCardsAdded,
  pickRandomPoolJoker,
} from "./consumables.ts";
import { evaluatePokerHand, sortPlayingCards, type HandEvaluation } from "./hands.ts";
import {
  getHandEvalOptions,
  getProbabilityMultiplier,
  JOKER_REGISTRY,
  resolveEffectiveJoker,
  rollRotatingTargets,
} from "./jokers.ts";
import { calcBlindTargetScore, calcInterest, calcSellValue, getDebtLimit, getDiscountPercent } from "./pricing.ts";
import { generateSeed, KeyedRng, normalizeSeed } from "./rng.ts";
import { cardShortLabel, executeScoringPipeline, getHandBaseScore } from "./scoring.ts";
import {
  applyVoucherEffect,
  createBoosterPackState,
  createShopState,
  generateShopCardOffers,
  getCurrentRerollCost,
  rollSkipTagId,
} from "./shop.ts";
import {
  RANKS,
  SUITS,
  type Action,
  type BlindOption,
  type CashOutSummary,
  type DeckId,
  type GameEvent,
  type HandLevelState,
  type PlayingCard,
  type PokerHandName,
  type ReplayFile,
  type RunConfig,
  type RunState,
  type StakeId,
  type StepResult,
} from "./types.ts";

function buildDeckForDeckId(
  deckId: DeckId,
  startUid: number,
  rng: KeyedRng,
): { deck: PlayingCard[]; nextUid: number } {
  let uid = startUid;
  const deck: PlayingCard[] = [];
  const make = (rank: PlayingCard["rank"], suit: PlayingCard["suit"]): PlayingCard => ({
    uid: `c_${uid++}`,
    rank,
    suit,
    enhancement: null,
    edition: "Base",
    seal: null,
    permaChips: 0,
    debuffed: false,
    permanentlyDebuffed: false,
    faceDown: false,
    forceSelected: false,
    playedThisAnte: false,
  });

  if (deckId === "b_abandoned") {
    for (const suit of SUITS) {
      for (const rank of RANKS) {
        if (rank === "J" || rank === "Q" || rank === "K") continue;
        deck.push(make(rank, suit));
      }
    }
  } else if (deckId === "b_checkered") {
    for (const suit of ["Spades", "Hearts"] as const) {
      for (let copy = 0; copy < 2; copy++) {
        for (const rank of RANKS) {
          deck.push(make(rank, suit));
        }
      }
    }
  } else if (deckId === "b_erratic") {
    for (let i = 0; i < 52; i++) {
      deck.push(make(rng.pick("erratic_r", RANKS), rng.pick("erratic_s", SUITS)));
    }
  } else {
    for (const suit of SUITS) {
      for (const rank of RANKS) {
        deck.push(make(rank, suit));
      }
    }
  }

  return { deck, nextUid: uid };
}

function getMostPlayedHand(state: RunState): PokerHandName {
  const data = getGameData();
  let best: PokerHandName = "High Card";
  let bestCount = -1;
  for (const h of data.pokerHands) {
    const cnt = state.handLevels[h.name_en].playedCount;
    if (cnt > bestCount) {
      bestCount = cnt;
      best = h.name_en;
    }
  }
  return best;
}

function selectBossForAnte(state: RunState, rng: KeyedRng, excludeBossId?: string): string {
  const data = getGameData();
  const banned = state.challengeRules?.bannedBlinds ?? [];
  const isShowdown = state.ante > 0 && state.ante % 8 === 0;
  let candidates = (isShowdown ? [...ALL_SHOWDOWN_IDS] : ALL_BOSS_IDS.filter((id) => (data.blindsById[id]?.min_ante ?? 1) <= state.ante)).filter(
    (id) => !banned.includes(id) && id !== excludeBossId,
  );
  if (candidates.length === 0) {
    candidates = isShowdown ? [...ALL_SHOWDOWN_IDS] : [...ALL_BOSS_IDS];
  }

  let minSeen = Infinity;
  for (const id of candidates) {
    const seen = state.bossSeenCount[id] ?? 0;
    if (seen < minSeen) minSeen = seen;
  }
  const leastSeen = candidates.filter((id) => (state.bossSeenCount[id] ?? 0) === minSeen);
  const picked = rng.pick(`boss_ante${state.ante}`, leastSeen);
  state.bossSeenCount[picked] = (state.bossSeenCount[picked] ?? 0) + 1;
  return picked;
}

function pickOrbitalHand(state: RunState, rng: KeyedRng, key: string): PokerHandName {
  const unlocked = (Object.entries(state.handLevels) as [PokerHandName, HandLevelState][])
    .filter(([, hl]) => hl.unlocked)
    .map(([k]) => k);
  return rng.pick(key, unlocked.length > 0 ? unlocked : ["High Card"]);
}

function buildAnteBlinds(state: RunState, rng: KeyedRng): [BlindOption, BlindOption, BlindOption] {
  const data = getGameData();
  const bossId = selectBossForAnte(state, rng);
  const bossDef = data.blindsById[bossId]!;
  const isRedPlus = state.config.stakeId !== "stake_white";
  const noBlindMoney = Boolean(state.challengeRules?.noBlindRewards);
  const noSmallBigMoney = noBlindMoney || Boolean(state.challengeRules?.noSmallBigRewards);

  const smallTag = rollSkipTagId(state, rng, `tag_small_ante${state.ante}`);
  const bigTag = rollSkipTagId(state, rng, `tag_big_ante${state.ante}`);

  const small: BlindOption = {
    slot: 0,
    id: "bl_small",
    name: "Small Blind",
    multiplier: 1,
    baseReward: isRedPlus || noSmallBigMoney ? 0 : 3,
    targetScore: calcBlindTargetScore(state.ante, state.config.stakeId, state.config.deckId, 1),
    status: "Current",
    skipTagId: smallTag,
    orbitalHandName: smallTag === "tag_orbital" ? pickOrbitalHand(state, rng, `orb_s_${state.ante}`) : undefined,
    disabled: false,
  };

  const big: BlindOption = {
    slot: 1,
    id: "bl_big",
    name: "Big Blind",
    multiplier: 1.5,
    baseReward: noSmallBigMoney ? 0 : 4,
    targetScore: calcBlindTargetScore(state.ante, state.config.stakeId, state.config.deckId, 1.5),
    status: "Upcoming",
    skipTagId: bigTag,
    orbitalHandName: bigTag === "tag_orbital" ? pickOrbitalHand(state, rng, `orb_b_${state.ante}`) : undefined,
    disabled: false,
  };

  const boss: BlindOption = {
    slot: 2,
    id: bossDef.id,
    name: bossDef.name_en,
    multiplier: bossDef.score_multiplier,
    baseReward: noBlindMoney ? 0 : bossDef.reward,
    targetScore: calcBlindTargetScore(state.ante, state.config.stakeId, state.config.deckId, bossDef.score_multiplier),
    status: "Upcoming",
    skipTagId: null,
    disabled: false,
  };

  state.anteMostPlayedHand = getMostPlayedHand(state);
  state.bossRerolledThisAnte = false;
  return [small, big, boss];
}

export function createRun(opts?: Partial<RunConfig>): RunState {
  const data = getGameData();
  const seed = opts?.seed ? normalizeSeed(opts.seed) || generateSeed() : generateSeed();
  const challengeId = opts?.challengeId ?? null;
  const deckId: DeckId = challengeId ? "b_red" : (opts?.deckId ?? "b_red");
  const stakeId: StakeId = challengeId ? "stake_white" : (opts?.stakeId ?? "stake_white");

  const handLevels = Object.fromEntries(
    data.pokerHands.map((h) => [
      h.name_en,
      { level: 1, playedCount: 0, unlocked: !h.secret } satisfies HandLevelState,
    ]),
  ) as Record<PokerHandName, HandLevelState>;

  const stakeIdx = [
    "stake_white",
    "stake_red",
    "stake_green",
    "stake_black",
    "stake_blue",
    "stake_purple",
    "stake_orange",
    "stake_gold",
  ].indexOf(stakeId);
  const blueStakePenalty = stakeIdx >= 4 ? 1 : 0;

  const rngState: Record<string, number> = {};
  const rng = new KeyedRng(seed, rngState);
  const { deck, nextUid } = buildDeckForDeckId(deckId, 1, rng);

  const state: RunState = {
    config: { seed, deckId, stakeId, challengeId,
      ...(opts?.unlocks ? { unlocks: structuredClone(opts.unlocks) } : {}) },
    phase: "BLIND_SELECT",
    ante: 1,
    round: 0,
    money: deckId === "b_yellow" ? 14 : 4,
    endless: false,
    baseHands: deckId === "b_blue" ? 5 : deckId === "b_black" ? 3 : 4,
    baseDiscards: (deckId === "b_red" ? 4 : 3) - blueStakePenalty,
    handSize: deckId === "b_painted" ? 10 : 8,
    tempHandSizeBonus: 0,
    jokerSlots: deckId === "b_black" ? 6 : deckId === "b_painted" ? 4 : 5,
    consumableSlots: deckId === "b_nebula" ? 1 : 2,
    shopCardSlots: 2,
    rerollBaseCost: 5,
    interestCap: 5,
    startingDeckSize: deck.length,
    fullDeck: deck,
    jokers: [],
    consumables: [],
    vouchers: [],
    pendingTags: [],
    handLevels,
    blindsInAnte: null as unknown as [BlindOption, BlindOption, BlindOption],
    anteMostPlayedHand: "High Card",
    bossSeenCount: {},
    bossRerolledThisAnte: false,
    lastTarotOrPlanetId: null,
    blindsSkipped: 0,
    totalHandsPlayed: 0,
    totalUnusedDiscards: 0,
    tarotsUsed: 0,
    uniquePlanetsUsed: [],
    ectoplasmUses: 0,
    grosMichelExtinct: false,
    inflationCount: 0,
    visitedFirstShop: false,
    nextUid,
    rotating: { ancientSuit: "Spades", castleSuit: "Spades", mailRank: "A", idolRank: "A", idolSuit: "Spades", todoHand: "High Card" },
    challengeRules: null,
    roundState: null,
    cashOut: null,
    shop: null,
    boosterPack: null,
    rngState,
  };

  // Apply Deck starting Vouchers & Consumables (for non-challenge runs)
  if (!challengeId) {
    if (deckId === "b_magic") {
      applyVoucherEffect(state, "v_crystal_ball", rng);
      state.consumables.push(createConsumableInstance(state, "c_fool"));
      state.consumables.push(createConsumableInstance(state, "c_fool"));
    } else if (deckId === "b_nebula") {
      applyVoucherEffect(state, "v_telescope", rng);
    } else if (deckId === "b_ghost") {
      state.consumables.push(createConsumableInstance(state, "c_hex"));
    } else if (deckId === "b_zodiac") {
      applyVoucherEffect(state, "v_tarot_merchant", rng);
      applyVoucherEffect(state, "v_planet_merchant", rng);
      applyVoucherEffect(state, "v_overstock_norm", rng);
    }
  } else {
    applyChallengeSetup(state, challengeId);
  }

  state.rotating = rollRotatingTargets(state, rng);
  state.blindsInAnte = buildAnteBlinds(state, rng);
  return state;
}

export function getEffectiveHandSize(state: RunState): number {
  let hs = state.handSize + state.tempHandSizeBonus;
  for (const j of state.jokers) {
    if (j.debuffed) continue;
    if (j.id === "j_juggler") hs += 1;
    if (j.id === "j_troubadour") hs += 2;
    if (j.id === "j_turtle_bean") hs += typeof j.state["handSize"] === "number" ? j.state["handSize"] : 5;
    if (j.id === "j_merry_andy") hs -= 1;
    if (j.id === "j_stuntman") hs -= 2;
  }
  if (state.challengeRules?.luxuryTax) {
    hs -= Math.floor(state.money / 5);
  }
  if (state.roundState && !state.roundState.blind.disabled && state.roundState.blind.id === "bl_manacle") {
    hs -= 1;
  }
  return hs;
}

function getRoundStartingHands(state: RunState, blind: BlindOption): number {
  if (!blind.disabled && blind.id === "bl_needle") return 1;
  let h = state.baseHands;
  for (const j of state.jokers) {
    if (!j.debuffed && j.id === "j_troubadour") h -= 1;
  }
  return Math.max(1, h);
}

function getRoundStartingDiscards(state: RunState, blind: BlindOption): number {
  if (!blind.disabled && blind.id === "bl_water") return 0;
  let d = state.baseDiscards;
  for (const j of state.jokers) {
    if (j.debuffed) continue;
    if (j.id === "j_drunkard") d += 1;
    if (j.id === "j_merry_andy") d += 3;
  }
  return Math.max(0, d);
}

function drawCards(
  state: RunState,
  rng: KeyedRng,
  events: GameEvent[],
  context: "initial" | "after_play" | "after_discard",
): void {
  const rs = state.roundState!;
  const isSerpent = !rs.blind.disabled && rs.blind.id === "bl_serpent" && context !== "initial";

  if (isSerpent) {
    // The Serpent: ALWAYS draw exactly 3 cards after play or discard, ignoring hand size
    for (let i = 0; i < 3 && rs.drawPile.length > 0; i++) {
      const next = rs.drawPile.shift()!;
      next.faceDown = shouldDrawFaceDown(state, next, context, rng);
      rs.hand.push(next);
    }
  } else {
    const target = getEffectiveHandSize(state);
    while (rs.hand.length < target && rs.drawPile.length > 0) {
      const next = rs.drawPile.shift()!;
      next.faceDown = shouldDrawFaceDown(state, next, context, rng);
      rs.hand.push(next);
    }
  }

  rs.hand = sortPlayingCards(rs.hand, rs.sortMode);
  applyBlindDebuffs(state);
  applyCeruleanBellSelection(state, rng, events);
}

function getCurrentBlindOption(state: RunState): BlindOption {
  const cur = state.blindsInAnte.find((b) => b.status === "Current");
  if (!cur) throw new Error("No Current blind available in Ante");
  return cur;
}

function advanceCurrentBlindMarker(state: RunState, rng: KeyedRng, defeatedOrSkippedSlot: number): void {
  if (defeatedOrSkippedSlot < 2) {
    state.blindsInAnte[defeatedOrSkippedSlot + 1]!.status = "Current";
  } else {
    state.ante += 1;
    for (const c of state.fullDeck) c.playedThisAnte = false;
    state.blindsInAnte = buildAnteBlinds(state, rng);
  }
}

function rerollCurrentBoss(state: RunState, rng: KeyedRng, events: GameEvent[], cost: number): void {
  const boss = state.blindsInAnte[2]!;
  if (boss.status === "Defeated") throw new Error("Boss Blind already defeated this Ante");
  const data = getGameData();
  const oldName = boss.name;
  const newId = selectBossForAnte(state, rng, boss.id);
  const newDef = data.blindsById[newId]!;
  boss.id = newDef.id;
  boss.name = newDef.name_en;
  boss.multiplier = newDef.score_multiplier;
  boss.baseReward = state.challengeRules?.noBlindRewards ? 0 : newDef.reward;
  boss.targetScore = calcBlindTargetScore(state.ante, state.config.stakeId, state.config.deckId, newDef.score_multiplier);
  boss.disabled = false;
  events.push({ type: "BOSS_REROLLED", oldBoss: oldName, newBoss: boss.name, cost });
}

function applySingleTag(
  state: RunState,
  tagId: string,
  orbitalHandName: PokerHandName | undefined,
  rng: KeyedRng,
  events: GameEvent[],
): void {
  const data = getGameData();
  const tagDef = data.tagsById[tagId];
  switch (tagId) {
    case "tag_economy": {
      const gain = state.money > 0 ? Math.min(40, state.money) : 0;
      state.money += gain;
      events.push({ type: "INFO", message: `Economy Tag: +$${gain}` });
      break;
    }
    case "tag_handy": {
      const gain = state.totalHandsPlayed;
      state.money += gain;
      events.push({ type: "INFO", message: `Handy Tag: +$${gain}` });
      break;
    }
    case "tag_garbage": {
      const gain = state.totalUnusedDiscards;
      state.money += gain;
      events.push({ type: "INFO", message: `Garbage Tag: +$${gain}` });
      break;
    }
    case "tag_skip": {
      const gain = state.blindsSkipped * 5;
      state.money += gain;
      events.push({ type: "INFO", message: `Speed Tag: +$${gain}` });
      break;
    }
    case "tag_boss": {
      rerollCurrentBoss(state, rng, events, 0);
      break;
    }
    case "tag_juggle": {
      state.tempHandSizeBonus += 3;
      events.push({ type: "INFO", message: `Juggle Tag: +3 hand size next round` });
      break;
    }
    case "tag_top_up": {
      const cap = getEffectiveJokerSlots(state);
      for (let i = 0; i < 2; i++) {
        if (state.jokers.length >= cap) break;
        const jId = pickRandomPoolJoker(state, rng, "top_up", "Common");
        state.jokers.push(createJokerInstance(state, jId));
        events.push({ type: "INFO", message: `Top-up Tag created ${data.jokersById[jId]?.name_en ?? jId}` });
      }
      break;
    }
    case "tag_orbital": {
      const targetHand = orbitalHandName ?? pickOrbitalHand(state, rng, "orbital_fb");
      const hl = state.handLevels[targetHand];
      hl.level += 3;
      events.push({ type: "LEVEL_UP", handName: targetHand, newLevel: hl.level });
      events.push({ type: "INFO", message: `Orbital Tag upgraded ${targetHand} by +3 levels` });
      break;
    }
    case "tag_standard":
    case "tag_charm":
    case "tag_meteor":
    case "tag_buffoon":
    case "tag_ethereal": {
      const packMap: Record<string, { cat: "Standard" | "Arcana" | "Celestial" | "Buffoon" | "Spectral"; size: "Mega" | "Normal"; shown: number; choose: number }> = {
        tag_standard: { cat: "Standard", size: "Mega", shown: 5, choose: 2 },
        tag_charm: { cat: "Arcana", size: "Mega", shown: 5, choose: 2 },
        tag_meteor: { cat: "Celestial", size: "Mega", shown: 5, choose: 2 },
        tag_buffoon: { cat: "Buffoon", size: "Mega", shown: 4, choose: 2 },
        tag_ethereal: { cat: "Spectral", size: "Normal", shown: 2, choose: 1 },
      };
      const spec = packMap[tagId]!;
      state.boosterPack = createBoosterPackState(state, rng, spec.cat, spec.size, spec.shown, spec.choose, "BLIND_SELECT");
      state.phase = "BOOSTER_PACK";
      events.push({ type: "PACK_OPENED", label: `${spec.size} ${spec.cat} Pack`, choose: spec.choose, total: spec.shown });
      break;
    }
    default:
      state.pendingTags.push(tagId);
      events.push({ type: "INFO", message: `Queued ${tagDef?.name_en ?? tagId}` });
      break;
  }
}

function settleRoundWin(
  state: RunState,
  lastHandName: PokerHandName,
  rng: KeyedRng,
  events: GameEvent[],
): void {
  const rs = state.roundState!;
  const data = getGameData();
  const wasBoss = rs.blind.slot === 2;

  // 1. End-of-round held-in-hand effects (Gold Card $3, Blue Seal Planet) with Red Seal + Mime retriggers
  const resolvedSlots = state.jokers.map((_j, idx) => resolveEffectiveJoker(state.jokers, idx));
  for (const card of rs.hand) {
    if (card.debuffed) continue;
    let triggers = 1;
    if (card.seal === "Red") triggers += 1;
    for (const r of resolvedSlots) {
      if (r && r.target.id === "j_mime") triggers += 1;
    }
    for (let t = 1; t <= triggers; t++) {
      if (card.enhancement === "Gold") {
        state.money += 3;
        events.push({
          type: "CARD_HELD_TRIGGERED",
          cardLabel: cardShortLabel(card),
          triggerIndex: t,
          multDelta: 0,
          multFactor: 1,
          moneyDelta: 3,
          note: "Gold Card (End of Round)",
        });
      }
      if (card.seal === "Blue") {
        if (state.consumables.length < getEffectiveConsumableSlots(state)) {
          const planetId = getPlanetIdForHand(lastHandName);
          state.consumables.push(createConsumableInstance(state, planetId));
          events.push({
            type: "CARD_HELD_TRIGGERED",
            cardLabel: cardShortLabel(card),
            triggerIndex: t,
            multDelta: 0,
            multFactor: 1,
            moneyDelta: 0,
            note: `Blue Seal created ${data.consumablesById[planetId]?.name_en ?? planetId}`,
          });
        }
      }
    }
  }

  // 2. Track unused discards & clear temporary round bonuses (Juggle Tag) & Amber Acorn face-down
  state.totalUnusedDiscards += rs.discardsLeft;
  state.tempHandSizeBonus = 0;
  for (const j of state.jokers) {
    j.faceDown = false;
  }

  // 3. Perishable Sticker countdown BEFORE Cash Out (so Cash Out econ Jokers only pay 4 rounds!)
  for (const j of state.jokers) {
    if (j.perishableRoundsLeft !== null && j.perishableRoundsLeft > 0) {
      j.perishableRoundsLeft -= 1;
      if (j.perishableRoundsLeft === 0) {
        j.debuffed = true;
        events.push({
          type: "INFO",
          message: `Perishable Joker ${data.jokersById[j.id]?.name_en ?? j.id} became Debuffed!`,
        });
      }
    }
  }

  // 4. End-of-round Joker updates (Gros Michel, Cavendish, Egg, Gift Card, Rocket, Popcorn, Turtle Bean, Campfire, Hit the Road, Invisible)
  const toDestroyJokerUids = new Set<string>();
  for (const j of state.jokers) {
    if (j.debuffed) continue; // Note: Crimson Heart debuffed Joker skips update/reset per wiki!
    const beh = JOKER_REGISTRY[j.id];
    if (beh?.onEndOfRoundUpdate) {
      const res = beh.onEndOfRoundUpdate(j, state, rng, events, wasBoss);
      if (res.destroy && !j.stickers.includes("Eternal")) {
        toDestroyJokerUids.add(j.uid);
      }
    }
  }
  if (toDestroyJokerUids.size > 0) {
    state.jokers = state.jokers.filter((j) => !toDestroyJokerUids.has(j.uid));
  }

  // 5. Rental Sticker deduction ($3 per Rental Joker, even if debuffed, BEFORE Cash Out & Interest!)
  const rentalCount = state.jokers.filter((j) => j.stickers.includes("Rental")).length;
  const rentalDeduction = rentalCount * 3;
  if (rentalDeduction > 0) {
    state.money -= rentalDeduction;
  }

  // 6. Compute Cash Out summary
  const blindReward = rs.blind.baseReward;
  const handsReward = state.challengeRules?.noExtraHandMoney
    ? 0
    : state.config.deckId === "b_green"
      ? rs.handsLeft * 2
      : rs.handsLeft * 1;
  const discardsReward = state.config.deckId === "b_green" ? rs.discardsLeft * 1 : 0;

  let jokerReward = 0;
  for (const j of state.jokers) {
    if (j.debuffed) continue;
    const beh = JOKER_REGISTRY[j.id];
    if (beh?.onEndOfRoundCash) {
      jokerReward += beh.onEndOfRoundCash(j, state);
    }
  }

  // Investment Tag (+$25 on Boss win) & Anaglyph Deck (+Double Tag on Boss win)
  if (wasBoss) {
    let invIdx = state.pendingTags.indexOf("tag_investment");
    while (invIdx !== -1) {
      state.pendingTags.splice(invIdx, 1);
      jokerReward += 25;
      events.push({ type: "INFO", message: "Investment Tag triggered: +$25!" });
      invIdx = state.pendingTags.indexOf("tag_investment");
    }
    if (state.config.deckId === "b_anaglyph" && !state.config.challengeId) {
      state.pendingTags.push("tag_double");
      events.push({ type: "INFO", message: "Anaglyph Deck granted a Double Tag!" });
    }
    // Typecast challenge: after Ante 4 boss, all Jokers become Eternal and jokerSlots = 0
    if (state.challengeRules?.typecastAnte4 && state.ante === 4) {
      for (const j of state.jokers) {
        if (!j.stickers.includes("Eternal")) j.stickers.push("Eternal");
      }
      state.jokerSlots = 0;
      events.push({ type: "INFO", message: "Typecast: all Jokers became Eternal and Joker slots set to 0!" });
    }
  }

  const interestReward = calcInterest(state);
  const total = blindReward + handsReward + discardsReward + jokerReward + interestReward;

  const summary: CashOutSummary = {
    blindReward,
    handsReward,
    discardsReward,
    jokerReward,
    interestReward,
    rentalDeduction,
    total,
  };

  // Rotate Ancient / Castle / Mail-In Rebate / The Idol / To Do List targets for next round
  state.rotating = rollRotatingTargets(state, rng, state.rotating);

  const defeatedSlot = rs.blind.slot;
  const wasAnte8Boss = state.ante === 8 && wasBoss && !state.endless;
  state.blindsInAnte[defeatedSlot]!.status = "Defeated";

  advanceCurrentBlindMarker(state, rng, defeatedSlot);

  state.cashOut = summary;
  state.roundState = null;

  events.push({
    type: "ROUND_WON",
    blindName: rs.blind.name,
    roundScore: rs.roundScore,
    summary,
  });

  if (wasAnte8Boss) {
    state.money += summary.total;
    state.cashOut = null;
    state.phase = "WIN_PROMPT";
    events.push({ type: "RUN_WON", ante: 8 });
  } else {
    state.phase = "CASH_OUT";
  }
}

// Shared by PLAY_HAND, DISCARD and previews. A forced card is a legal
// selection constraint; Boss restrictions that merely block scoring are not.
export function selectionProblem(state: RunState, indices: unknown) {
  const rs = state.roundState;
  if (state.phase !== "PLAYING_BLIND" || !rs) return { code: "WRONG_PHASE", message: "No active blind" };
  if (!Array.isArray(indices)) return { code: "INVALID_ACTION", message: "Expected an array of indices" };
  if (indices.length < 1 || indices.length > 5) {
    return { code: "INVALID_CARD_COUNT", message: "Must select between 1 and 5 cards" };
  }
  if (indices.some(i => !Number.isSafeInteger(i) || i < 0 || i >= rs.hand.length)) {
    return { code: "INVALID_CARD_INDEX", message: "Invalid hand index" };
  }
  if (new Set(indices).size !== indices.length) {
    return { code: "DUPLICATE_CARD_INDEX", message: "Duplicate card indices" };
  }
  if (rs.hand.some((card, i) => card.forceSelected && !indices.includes(i))) {
    return { code: "REQUIRED_CARD_MISSING", message: "Cerulean Bell requires including the force-selected card" };
  }
  return null;
}

function selectedCards(state: RunState, indices: number[]) {
  const problem = selectionProblem(state, indices);
  if (problem) throw new Error(problem.message);
  return indices.map(i => state.roundState!.hand[i]!);
}

/** Preview hand evaluation without mutating state or disclosing face-down cards. */
export function previewHand(
  state: RunState,
  indices: number[],
  revealHidden = false,
): { hidden: true } | { evaluation: HandEvaluation; baseChips: number; baseMult: number; level: number; hidden: false } {
  const cards = selectedCards(state, indices);
  if (!revealHidden && cards.some(c => c.faceDown)) return { hidden: true };
  const evaluation = evaluatePokerHand(cards, getHandEvalOptions(state));
  const base = getHandBaseScore(state, evaluation.handName);
  return { evaluation, baseChips: base.chips, baseMult: base.mult, level: base.level, hidden: false };
}

function settleIfExhausted(state: RunState, rng: KeyedRng, events: GameEvent[]) {
  const rs = state.roundState!;
  if (rs.handsLeft > 0 && rs.hand.length > 0) return;
  const bones = state.jokers.findIndex(j => j.id === "j_mr_bones" && !j.debuffed);
  if (bones !== -1 && rs.roundScore >= 0.25 * rs.blind.targetScore) {
    state.jokers.splice(bones, 1);
    events.push({ type: "MR_BONES_SAVED", roundScore: rs.roundScore, targetScore: rs.blind.targetScore });
    settleRoundWin(state, rs.playedHandTypesThisRound.at(-1) ?? "High Card", rng, events);
    return;
  }
  state.phase = "GAME_OVER";
  events.push({
    type: "GAME_OVER",
    reason: `Scored ${rs.roundScore} / ${rs.blind.targetScore} on ${rs.blind.name}`,
    ante: state.ante,
    round: state.round,
  });
}

/** Pure deterministic transition function: step(state, action) -> { state, events } */
export function step(prevState: RunState, action: Action): StepResult {
  if (prevState.phase === "GAME_OVER") throw new Error("Game over");
  const state: RunState = structuredClone(prevState);
  const rng = new KeyedRng(state.config.seed, state.rngState);
  const events: GameEvent[] = [];
  const data = getGameData();

  switch (action.type) {
    // ------------------------------------------------------------------
    // BLIND SELECT
    // ------------------------------------------------------------------
    case "SELECT_BLIND": {
      if (state.phase !== "BLIND_SELECT") {
        throw new Error(`Cannot SELECT_BLIND in phase ${state.phase}`);
      }
      const blind = getCurrentBlindOption(state);
      state.round += 1;

      const drawPile = rng
        .shuffle(`shuffle_ante${state.ante}_r${state.round}`, state.fullDeck)
        .map((c) => ({ ...c, faceDown: false, forceSelected: false }));

      state.roundState = {
        blind: { ...blind },
        handsLeft: getRoundStartingHands(state, blind),
        discardsLeft: getRoundStartingDiscards(state, blind),
        roundScore: 0,
        drawPile,
        hand: [],
        discardPile: [],
        playedHandTypesThisRound: [],
        firstHandTypeThisRound: null,
        handsPlayedThisRound: 0,
        discardsUsedThisRound: 0,
        sortMode: "rank",
        verdantLeafSoldJoker: false,
        firstHandDealt: false,
      };
      state.phase = "PLAYING_BLIND";

      events.push({
        type: "BLIND_STARTED",
        blindName: blind.name,
        targetScore: blind.targetScore,
        ante: state.ante,
        round: state.round,
      });

      // Trigger On Blind Select Jokers (Chicot, Burglar, Riff-Raff, Cartomancer, Marble Joker, Madness, Ceremonial Dagger, Certificate)
      const evalOpts = getHandEvalOptions(state);
      const probMultiplier = getProbabilityMultiplier(state);
      const snapshotLen = state.jokers.length;
      const resolvedSlots = state.jokers.map((_j, idx) => resolveEffectiveJoker(state.jokers, idx));
      for (let i = 0; i < snapshotLen; i++) {
        const resolved = resolvedSlots[i];
        if (!resolved) continue;
        // Verify joker still exists (Ceremonial Dagger / Madness might have destroyed it)
        if (!state.jokers.some((j) => j.uid === resolved.target.uid)) continue;
        const beh = JOKER_REGISTRY[resolved.target.id];
        if (beh?.onBlindSelect) {
          beh.onBlindSelect(resolved.target, {
            state,
            rng,
            events,
            evalOptions: evalOpts,
            probMultiplier,
            isCopy: resolved.isCopy,
            slotIndex: i,
            sourceLabel: data.jokersById[resolved.target.id]?.name_en ?? resolved.target.id,
          });
        }
      }

      // Amber Acorn: flip & shuffle all non-pinned Jokers
      if (!state.roundState.blind.disabled && state.roundState.blind.id === "bl_final_acorn" && state.jokers.length > 0) {
        const pinned = state.jokers.filter((j) => j.pinned);
        const unpinned = rng.shuffle(`acorn_r${state.round}`, state.jokers.filter((j) => !j.pinned));
        state.jokers = [...pinned, ...unpinned];
        for (const j of state.jokers) j.faceDown = true;
        events.push({ type: "BOSS_TRIGGERED", blindName: "Amber Acorn", detail: "Flipped and shuffled all Jokers!" });
      }

      // Crimson Heart: disable 1 random Joker for the first hand
      applyCrimsonHeartDebuff(state, rng, events);

      // Instant Game Over if hand size <= 0 upon entering blind
      if (getEffectiveHandSize(state) <= 0) {
        state.phase = "GAME_OVER";
        events.push({ type: "GAME_OVER", reason: "Hand size <= 0 on blind entry", ante: state.ante, round: state.round });
        return { state, events };
      }

      drawCards(state, rng, events, "initial");
      state.roundState.firstHandDealt = true;
      settleIfExhausted(state, rng, events);
      return { state, events };
    }

    case "SKIP_BLIND": {
      if (state.phase !== "BLIND_SELECT") {
        throw new Error(`Cannot SKIP_BLIND in phase ${state.phase}`);
      }
      const blind = getCurrentBlindOption(state);
      if (blind.slot === 2 || !blind.skipTagId) {
        throw new Error("Boss Blinds cannot be skipped");
      }

      const tagId = blind.skipTagId;
      const orbitalHand = blind.orbitalHandName;
      const tagDef = data.tagsById[tagId]!;
      blind.status = "Skipped";
      state.blindsSkipped += 1;
      advanceCurrentBlindMarker(state, rng, blind.slot);

      events.push({
        type: "BLIND_SKIPPED",
        blindName: blind.name,
        tagId,
        tagName: tagDef.name_en,
      });

      // Double Tag logic: if non-Double Tag acquired, consume ALL pending Double Tags to apply (1 + count) copies!
      if (tagId === "tag_double") {
        state.pendingTags.push("tag_double");
        events.push({ type: "INFO", message: "Queued Double Tag" });
      } else {
        const doubleCount = state.pendingTags.filter((t) => t === "tag_double").length;
        if (doubleCount > 0) {
          state.pendingTags = state.pendingTags.filter((t) => t !== "tag_double");
          events.push({ type: "INFO", message: `Consumed ${doubleCount} Double Tag(s) to duplicate ${tagDef.name_en}!` });
        }
        const totalCopies = 1 + doubleCount;
        for (let c = 0; c < totalCopies; c++) {
          applySingleTag(state, tagId, orbitalHand, rng, events);
        }
      }
      return { state, events };
    }

    case "REROLL_BOSS": {
      if (state.phase !== "BLIND_SELECT") {
        throw new Error("Can only reroll Boss Blind during BLIND_SELECT");
      }
      const hasRetcon = state.vouchers.includes("v_retcon");
      const hasCut = state.vouchers.includes("v_directors_cut");
      if (!hasRetcon && !hasCut) {
        throw new Error("Requires Director's Cut or Retcon voucher to reroll Boss Blind");
      }
      if (!hasRetcon && state.bossRerolledThisAnte) {
        throw new Error("Director's Cut allows only 1 Boss Blind reroll per Ante");
      }
      if (state.money - 10 < getDebtLimit(state)) {
        throw new Error(`Not enough money to reroll Boss Blind (need $10, have $${state.money})`);
      }
      state.money -= 10;
      state.bossRerolledThisAnte = true;
      rerollCurrentBoss(state, rng, events, 10);
      return { state, events };
    }

    // ------------------------------------------------------------------
    // PLAYING BLIND
    // ------------------------------------------------------------------
    case "PLAY_HAND": {
      if (state.phase !== "PLAYING_BLIND" || !state.roundState) {
        throw new Error(`Cannot PLAY_HAND in phase ${state.phase}`);
      }
      const rs = state.roundState;
      if (rs.handsLeft <= 0) throw new Error("No hands remaining");
      const playedCards = selectedCards(state, action.indices);
      const playedUidSet = new Set(playedCards.map((c) => c.uid));
      rs.hand = rs.hand.filter((c) => !playedUidSet.has(c.uid));

      rs.handsLeft -= 1;
      rs.handsPlayedThisRound += 1;

      const result = executeScoringPipeline(state, playedCards, rng, events);

      const destroyedSet = new Set(result.destroyedUids);
      if (destroyedSet.size > 0) {
        state.fullDeck = state.fullDeck.filter((c) => !destroyedSet.has(c.uid));
      }
      for (const c of playedCards) {
        if (state.fullDeck.some(card => card.uid === c.uid)) {
          rs.discardPile.push(c);
        }
      }

      // Check victory
      if (rs.roundScore >= rs.blind.targetScore) {
        settleRoundWin(state, result.handName, rng, events);
        return { state, events };
      }

      // Crimson Heart rotates disabled Joker for next hand
      applyCrimsonHeartDebuff(state, rng, events);

      // Draw replenishment cards
      drawCards(state, rng, events, "after_play");

      settleIfExhausted(state, rng, events);
      return { state, events };
    }

    case "DISCARD": {
      if (state.phase !== "PLAYING_BLIND" || !state.roundState) {
        throw new Error(`Cannot DISCARD in phase ${state.phase}`);
      }
      const rs = state.roundState;
      if (rs.discardsLeft <= 0) throw new Error("No discards remaining");
      const discarded = selectedCards(state, action.indices);

      // Golden Needle challenge: discards cost $1 each
      const dCost = state.challengeRules?.discardCost ?? 0;
      if (dCost > 0 && state.money - dCost < getDebtLimit(state)) {
        throw new Error(`Golden Needle requires $${dCost} to discard`);
      }

      if (dCost > 0) state.money -= dCost;
      const discardUids = new Set(discarded.map((c) => c.uid));
      rs.hand = rs.hand.filter((c) => !discardUids.has(c.uid));
      rs.discardsLeft -= 1;
      rs.discardsUsedThisRound += 1;

      for (const c of discarded) {
        c.forceSelected = false;
        if (!c.debuffed && c.seal === "Purple") {
          if (state.consumables.length < getEffectiveConsumableSlots(state)) {
            const hasShowman = state.jokers.some((j) => j.id === "j_ring_master" && !j.debuffed);
            const owned = hasShowman ? new Set<string>() : new Set(state.consumables.map((x) => x.id));
            const pool = data.consumables.tarot.filter(
              (t) => !owned.has(t.id) && !state.challengeRules?.bannedConsumables.includes(t.id),
            );
            const picked = pool.length > 0 ? rng.pick("purple_seal", pool).id : "c_strength";
            state.consumables.push(createConsumableInstance(state, picked));
            events.push({
              type: "INFO",
              message: `Purple Seal on ${cardShortLabel(c)} created ${data.consumablesById[picked]?.name_en ?? picked}`,
            });
          }
        }
      }

      const evalOpts = getHandEvalOptions(state);
      const probMultiplier = getProbabilityMultiplier(state);
      const resolvedSlots = state.jokers.map((_j, idx) => resolveEffectiveJoker(state.jokers, idx));
      for (let i = 0; i < resolvedSlots.length; i++) {
        const resolved = resolvedSlots[i];
        if (!resolved) continue;
        if (!state.jokers.some((j) => j.uid === resolved.target.uid)) continue;
        const beh = JOKER_REGISTRY[resolved.target.id];
        if (beh?.onDiscard) {
          beh.onDiscard(resolved.target, discarded, {
            state,
            rng,
            events,
            evalOptions: evalOpts,
            probMultiplier,
            isCopy: resolved.isCopy,
            slotIndex: i,
            sourceLabel: data.jokersById[resolved.target.id]?.name_en ?? resolved.target.id,
          });
        }
      }

      // Trading Card can destroy a discarded card in the hook above.
      rs.discardPile.push(...discarded.filter(c => state.fullDeck.some(card => card.uid === c.uid)));
      events.push({
        type: "INFO",
        message: `Discarded ${discarded.map(cardShortLabel).join(", ")}${dCost > 0 ? ` (-$${dCost})` : ""}`,
      });
      drawCards(state, rng, events, "after_discard");
      settleIfExhausted(state, rng, events);
      return { state, events };
    }

    case "SORT_HAND": {
      if (!state.roundState) throw new Error("No active hand to sort");
      state.roundState.sortMode = action.mode;
      state.roundState.hand = sortPlayingCards(state.roundState.hand, action.mode);
      events.push({ type: "INFO", message: `Sorted hand by ${action.mode}` });
      return { state, events };
    }

    case "MOVE_HAND": {
      const hand = state.phase === "BOOSTER_PACK" ? state.boosterPack?.tempHand : state.roundState?.hand;
      if (!hand) throw new Error("No active hand to reorder");
      if (action.from < 0 || action.from >= hand.length || action.to < 0 || action.to >= hand.length) {
        throw new Error("Invalid hand move indices");
      }
      const [moved] = hand.splice(action.from, 1);
      hand.splice(action.to, 0, moved!);
      events.push({ type: "INFO", message: `Moved ${cardShortLabel(moved!)} to position ${action.to + 1}` });
      return { state, events };
    }

    case "MOVE_JOKER": {
      if (
        action.from < 0 ||
        action.from >= state.jokers.length ||
        action.to < 0 ||
        action.to >= state.jokers.length
      ) {
        throw new Error("Invalid joker move indices");
      }
      if (state.jokers[action.from]!.pinned) {
        throw new Error("Pinned Joker cannot be moved from the leftmost position");
      }
      if (action.to === 0 && state.jokers[0]?.pinned) {
        throw new Error("Cannot move a Joker to the left of a Pinned Joker");
      }
      const [moved] = state.jokers.splice(action.from, 1);
      state.jokers.splice(action.to, 0, moved!);
      const name = moved!.faceDown ? "[Face-down Joker]" : (data.jokersById[moved!.id]?.name_en ?? moved!.id);
      events.push({ type: "INFO", message: `Moved ${name} to slot ${action.to + 1}` });
      return { state, events };
    }

    // ------------------------------------------------------------------
    // CASH OUT -> SHOP
    // ------------------------------------------------------------------
    case "CASH_OUT": {
      if (state.phase !== "CASH_OUT" || !state.cashOut) {
        throw new Error(`Cannot CASH_OUT in phase ${state.phase}`);
      }
      state.money += state.cashOut.total;
      const earned = state.cashOut.total;
      state.cashOut = null;

      // Clear Crimson Heart temporary debuff upon entering next shop!
      for (const j of state.jokers) {
        if (j.debuffedByBoss) {
          j.debuffedByBoss = false;
          j.debuffed = j.perishableRoundsLeft !== null && j.perishableRoundsLeft <= 0;
        }
      }

      const currentSlot = getCurrentBlindOption(state).slot;
      const prevVouchers = currentSlot !== 0 && state.shop ? state.shop.vouchers : null;
      state.shop = createShopState(state, rng, prevVouchers);
      state.phase = "SHOP";
      events.push({ type: "INFO", message: `Cashed out +$${earned} (Balance: $${state.money})` });
      events.push({
        type: "SHOP_ENTERED",
        cards: state.shop.cards.length,
        packs: state.shop.packs.length,
        vouchers: state.shop.vouchers.length,
      });
      return { state, events };
    }

    case "CONTINUE_ENDLESS": {
      if (state.phase !== "WIN_PROMPT") throw new Error("Not at WIN_PROMPT");
      state.endless = true;
      for (const j of state.jokers) {
        if (j.debuffedByBoss) {
          j.debuffedByBoss = false;
          j.debuffed = j.perishableRoundsLeft !== null && j.perishableRoundsLeft <= 0;
        }
      }
      state.shop = createShopState(state, rng, null);
      state.phase = "SHOP";
      events.push({ type: "INFO", message: `Entered Endless Mode (Ante ${state.ante})!` });
      return { state, events };
    }

    case "END_RUN": {
      state.phase = "GAME_OVER";
      events.push({ type: "INFO", message: "Run ended by player." });
      return { state, events };
    }

    // ------------------------------------------------------------------
    // SHOP
    // ------------------------------------------------------------------
    case "BUY_SHOP_CARD": {
      if (state.phase !== "SHOP" || !state.shop) throw new Error("Not in SHOP");
      const offer = state.shop.cards[action.index];
      if (!offer || offer.sold) throw new Error("Invalid or already sold shop card");
      if (state.money - offer.price < getDebtLimit(state)) {
        throw new Error(`Not enough money (need $${offer.price}, have $${state.money})`);
      }

      if (offer.kind === "Joker") {
        const cap = getEffectiveJokerSlots(state);
        const canFit = offer.edition === "Negative" ? state.jokers.length <= cap : state.jokers.length < cap;
        if (!canFit) throw new Error("Joker slots full");

        const j = createJokerInstance(state, offer.itemId, offer.edition, offer.stickers);
        state.jokers.push(j);
        if (j.id === "j_chaos") state.shop.freeRerollsLeft += 1;
        state.money -= offer.price;
        offer.sold = true;
        events.push({ type: "ITEM_BOUGHT", label: data.jokersById[j.id]?.name_en ?? j.id, cost: offer.price });
      } else if (offer.kind === "PlayingCard" && offer.playingCard) {
        state.fullDeck.push({ ...offer.playingCard });
        notifyPlayingCardsAdded(state, 1, events);
        state.money -= offer.price;
        offer.sold = true;
        events.push({ type: "ITEM_BOUGHT", label: cardShortLabel(offer.playingCard), cost: offer.price });
      } else {
        if (state.consumables.length >= getEffectiveConsumableSlots(state)) {
          throw new Error("Consumable slots full");
        }
        const c = createConsumableInstance(state, offer.itemId, "Base");
        state.consumables.push(c);
        state.money -= offer.price;
        offer.sold = true;
        events.push({ type: "ITEM_BOUGHT", label: data.consumablesById[c.id]?.name_en ?? c.id, cost: offer.price });
      }

      if (state.challengeRules?.inflation) state.inflationCount += 1;
      return { state, events };
    }

    case "BUY_SHOP_PACK": {
      if (state.phase !== "SHOP" || !state.shop) throw new Error("Not in SHOP");
      const pack = state.shop.packs[action.index];
      if (!pack || pack.opened) throw new Error("Invalid or already opened pack");
      if (state.money - pack.price < getDebtLimit(state)) {
        throw new Error(`Not enough money (need $${pack.price}, have $${state.money})`);
      }
      state.money -= pack.price;
      pack.opened = true;
      if (state.challengeRules?.inflation) state.inflationCount += 1;

      state.boosterPack = createBoosterPackState(
        state,
        rng,
        pack.category,
        pack.size,
        pack.cardsShown,
        pack.choose,
        "SHOP",
      );
      state.phase = "BOOSTER_PACK";
      const label = `${pack.size} ${pack.category} Pack`;
      events.push({ type: "ITEM_BOUGHT", label, cost: pack.price });
      events.push({ type: "PACK_OPENED", label, choose: pack.choose, total: pack.cardsShown });

      // On Pack Opened hooks (Hallucination)
      const evalOpts = getHandEvalOptions(state);
      const probMultiplier = getProbabilityMultiplier(state);
      const resolvedSlots = state.jokers.map((_j, idx) => resolveEffectiveJoker(state.jokers, idx));
      for (let i = 0; i < resolvedSlots.length; i++) {
        const res = resolvedSlots[i];
        if (!res) continue;
        const beh = JOKER_REGISTRY[res.target.id];
        if (beh?.onPackOpened) {
          beh.onPackOpened(res.target, {
            state,
            rng,
            events,
            evalOptions: evalOpts,
            probMultiplier,
            isCopy: res.isCopy,
            slotIndex: i,
            sourceLabel: data.jokersById[state.jokers[i]!.id]?.name_en ?? state.jokers[i]!.id,
          });
        }
      }
      return { state, events };
    }

    case "BUY_VOUCHER": {
      if (state.phase !== "SHOP" || !state.shop) throw new Error("Not in SHOP");
      const v = state.shop.vouchers[action.index];
      if (!v || v.redeemed) throw new Error("Invalid or already redeemed voucher");
      if (state.money - v.price < getDebtLimit(state)) {
        throw new Error(`Not enough money (need $${v.price}, have $${state.money})`);
      }
      state.money -= v.price;
      v.redeemed = true;
      if (state.challengeRules?.inflation) state.inflationCount += 1;
      applyVoucherEffect(state, v.id, rng);
      if (v.id === "v_hieroglyph" || v.id === "v_petroglyph") {
        // Re-scale upcoming blinds in current Ante to the reduced Ante!
        for (const b of state.blindsInAnte) {
          b.targetScore = calcBlindTargetScore(state.ante, state.config.stakeId, state.config.deckId, b.multiplier);
        }
      }
      events.push({ type: "ITEM_BOUGHT", label: `Voucher: ${v.name}`, cost: v.price });
      return { state, events };
    }

    case "REROLL_SHOP": {
      if (state.phase !== "SHOP" || !state.shop) throw new Error("Not in SHOP");
      const cost = getCurrentRerollCost(state);
      if (state.money - cost < getDebtLimit(state)) {
        throw new Error(`Not enough money to reroll (need $${cost}, have $${state.money})`);
      }
      state.money -= cost;
      if (state.shop.freeRerollsLeft > 0) {
        state.shop.freeRerollsLeft -= 1;
      } else {
        state.shop.rerollCount += 1;
      }
      state.shop.cards = generateShopCardOffers(state, rng, state.shopCardSlots, false);
      events.push({ type: "SHOP_REROLLED", cost });

      // Flash Card scaling on shop reroll
      const evalOpts = getHandEvalOptions(state);
      const probMultiplier = getProbabilityMultiplier(state);
      for (let i = 0; i < state.jokers.length; i++) {
        const j = state.jokers[i]!;
        if (j.debuffed) continue;
        const beh = JOKER_REGISTRY[j.id];
        if (beh?.onShopReroll) {
          beh.onShopReroll(j, {
            state,
            rng,
            events,
            evalOptions: evalOpts,
            probMultiplier,
            slotIndex: i,
            sourceLabel: data.jokersById[j.id]?.name_en ?? j.id,
          });
        }
      }
      return { state, events };
    }

    case "NEXT_ROUND": {
      if (state.phase !== "SHOP") throw new Error("Can only advance to next round from SHOP");

      // On End Shop hooks (Perkeo + Blueprint/Brainstorm copies!)
      const evalOpts = getHandEvalOptions(state);
      const probMultiplier = getProbabilityMultiplier(state);
      const resolvedSlots = state.jokers.map((_j, idx) => resolveEffectiveJoker(state.jokers, idx));
      for (let i = 0; i < resolvedSlots.length; i++) {
        const res = resolvedSlots[i];
        if (!res) continue;
        const beh = JOKER_REGISTRY[res.target.id];
        if (beh?.onEndShop) {
          beh.onEndShop(res.target, {
            state,
            rng,
            events,
            evalOptions: evalOpts,
            probMultiplier,
            isCopy: res.isCopy,
            slotIndex: i,
            sourceLabel: data.jokersById[state.jokers[i]!.id]?.name_en ?? state.jokers[i]!.id,
          });
        }
      }

      state.phase = "BLIND_SELECT";
      events.push({ type: "INFO", message: `Returning to Blind Select (Ante ${state.ante})` });
      return { state, events };
    }

    // ------------------------------------------------------------------
    // BOOSTER PACK
    // ------------------------------------------------------------------
    case "PICK_PACK_CHOICE": {
      if (state.phase !== "BOOSTER_PACK" || !state.boosterPack) {
        throw new Error("Not in BOOSTER_PACK");
      }
      const bp = state.boosterPack;
      const choice = bp.choices[action.index];
      if (!choice || choice.picked) throw new Error("Invalid or already picked choice");

      if (choice.kind === "Joker") {
        const cap = getEffectiveJokerSlots(state);
        const canFit = choice.edition === "Negative" ? state.jokers.length <= cap : state.jokers.length < cap;
        if (!canFit) throw new Error("Joker slots full");
        const j = createJokerInstance(state, choice.itemId, choice.edition, choice.stickers);
        state.jokers.push(j);
        events.push({ type: "INFO", message: `Added Joker: ${data.jokersById[j.id]?.name_en ?? j.id}` });
      } else if (choice.kind === "PlayingCard" && choice.playingCard) {
        state.fullDeck.push({ ...choice.playingCard });
        notifyPlayingCardsAdded(state, 1, events);
        events.push({ type: "INFO", message: `Added ${cardShortLabel(choice.playingCard)} to deck` });
      } else {
        executeConsumable(state, choice.itemId, action.targets, rng, events);
      }

      choice.picked = true;
      bp.chooseLeft -= 1;
      if (bp.chooseLeft <= 0) {
        const ret = bp.returnPhase;
        state.boosterPack = null;
        state.phase = ret;
        events.push({ type: "PACK_CLOSED", skipped: false });
      }
      return { state, events };
    }

    case "SKIP_PACK": {
      if (state.phase !== "BOOSTER_PACK" || !state.boosterPack) {
        throw new Error("Not in BOOSTER_PACK");
      }
      const ret = state.boosterPack.returnPhase;
      state.boosterPack = null;
      state.phase = ret;
      events.push({ type: "PACK_CLOSED", skipped: true });

      // Red Card scaling on any skipped Booster Pack
      const evalOpts = getHandEvalOptions(state);
      const probMultiplier = getProbabilityMultiplier(state);
      for (let i = 0; i < state.jokers.length; i++) {
        const j = state.jokers[i]!;
        if (j.debuffed) continue;
        const beh = JOKER_REGISTRY[j.id];
        if (beh?.onPackSkipped) {
          beh.onPackSkipped(j, {
            state,
            rng,
            events,
            evalOptions: evalOpts,
            probMultiplier,
            slotIndex: i,
            sourceLabel: data.jokersById[j.id]?.name_en ?? j.id,
          });
        }
      }
      return { state, events };
    }

    // ------------------------------------------------------------------
    // GLOBAL CROSS-PHASE ACTIONS (Sell / Use Consumable)
    // ------------------------------------------------------------------
    case "SELL_JOKER": {
      const j = state.jokers[action.index];
      if (!j) throw new Error(`Invalid joker slot ${action.index + 1}`);
      if (j.stickers.includes("Eternal")) throw new Error("Eternal Jokers cannot be sold");
      const jDef = data.jokersById[j.id];
      const sellVal = calcSellValue({
        baseCost: jDef?.cost ?? 4,
        edition: j.edition,
        inflationCount: state.inflationCount,
        discountPercent: getDiscountPercent(state.vouchers),
        isRental: j.stickers.includes("Rental"),
        extraSellValue: j.extraSellValue,
      });

      // Resolve sell trigger (Blueprint can copy Luchador / Diet Cola sell effects if sold!)
      const resolvedBeforeSell = !j.debuffed ? resolveEffectiveJoker(state.jokers, action.index) : null;

      state.jokers.splice(action.index, 1);
      state.money += sellVal;
      events.push({ type: "ITEM_SOLD", label: jDef?.name_en ?? j.id, value: sellVal });

      const evalOpts = getHandEvalOptions(state);
      const probMultiplier = getProbabilityMultiplier(state);

      if (resolvedBeforeSell) {
        const beh = JOKER_REGISTRY[resolvedBeforeSell.target.id];
        if (beh?.onSelfSold) {
          beh.onSelfSold(resolvedBeforeSell.target, {
            state,
            rng,
            events,
            evalOptions: evalOpts,
            probMultiplier,
            isCopy: resolvedBeforeSell.isCopy,
            sourceLabel: jDef?.name_en ?? j.id,
          });
        }
      }

      // Notify Campfire on any card sold
      for (const other of state.jokers) {
        if (other.debuffed) continue;
        const beh = JOKER_REGISTRY[other.id];
        if (beh?.onCardSold) {
          beh.onCardSold(other, {
            state,
            rng,
            events,
            evalOptions: evalOpts,
            probMultiplier,
            sourceLabel: data.jokersById[other.id]?.name_en ?? other.id,
          });
        }
      }

      if (state.roundState) {
        if (state.roundState.blind.id === "bl_final_leaf") {
          state.roundState.verdantLeafSoldJoker = true;
          applyBlindDebuffs(state);
        }
        if (j.id === "j_stuntman" || j.id === "j_merry_andy") {
          drawCards(state, rng, events, "after_discard");
        }
      }
      return { state, events };
    }

    case "SELL_CONSUMABLE": {
      const c = state.consumables[action.index];
      if (!c) throw new Error(`Invalid consumable slot ${action.index + 1}`);
      const cDef = data.consumablesById[c.id];
      const sellVal = calcSellValue({
        baseCost: cDef?.buy_price ?? 3,
        edition: c.edition,
        inflationCount: state.inflationCount,
        discountPercent: getDiscountPercent(state.vouchers),
        extraSellValue: c.extraSellValue,
      });
      state.consumables.splice(action.index, 1);
      state.money += sellVal;
      events.push({ type: "ITEM_SOLD", label: cDef?.name_en ?? c.id, value: sellVal });

      const evalOpts = getHandEvalOptions(state);
      const probMultiplier = getProbabilityMultiplier(state);
      for (const other of state.jokers) {
        if (other.debuffed) continue;
        const beh = JOKER_REGISTRY[other.id];
        if (beh?.onCardSold) {
          beh.onCardSold(other, {
            state,
            rng,
            events,
            evalOptions: evalOpts,
            probMultiplier,
            sourceLabel: data.jokersById[other.id]?.name_en ?? other.id,
          });
        }
      }
      return { state, events };
    }

    case "USE_CONSUMABLE": {
      const c = state.consumables[action.index];
      if (!c) throw new Error(`Invalid consumable slot ${action.index + 1}`);
      state.consumables.splice(action.index, 1);
      executeConsumable(state, c.id, action.targets, rng, events);
      if (state.roundState) {
        applyBlindDebuffs(state);
        if (!state.roundState.hand.length) {
          drawCards(state, rng, events, "after_discard");
          settleIfExhausted(state, rng, events);
        } else {
          applyCeruleanBellSelection(state, rng, events);
        }
      }
      return { state, events };
    }

    // ------------------------------------------------------------------
    // DEV / TESTING CHEAT ACTIONS
    // ------------------------------------------------------------------
    case "CHEAT_ADD_JOKER": {
      if (!data.jokersById[action.jokerId]) throw new Error(`Unknown joker id: ${action.jokerId}`);
      state.jokers.push(createJokerInstance(state, action.jokerId, action.edition ?? "Base", action.stickers ?? []));
      if (state.roundState) applyBlindDebuffs(state);
      events.push({ type: "INFO", message: `[CHEAT] Added Joker ${action.jokerId}` });
      return { state, events };
    }

    case "CHEAT_ADD_CONSUMABLE": {
      state.consumables.push(createConsumableInstance(state, action.consumableId, action.edition ?? "Base"));
      events.push({ type: "INFO", message: `[CHEAT] Added Consumable ${action.consumableId}` });
      return { state, events };
    }

    case "CHEAT_ADD_MONEY": {
      state.money += action.amount;
      events.push({ type: "INFO", message: `[CHEAT] Money += $${action.amount} (now $${state.money})` });
      return { state, events };
    }

    case "CHEAT_ADD_VOUCHER": {
      if (!data.vouchersById[action.voucherId]) throw new Error(`Unknown voucher id: ${action.voucherId}`);
      applyVoucherEffect(state, action.voucherId, rng);
      events.push({ type: "INFO", message: `[CHEAT] Added Voucher ${action.voucherId}` });
      return { state, events };
    }

    case "CHEAT_SET_ENHANCEMENT": {
      const hand = state.roundState?.hand;
      if (!hand || !hand[action.handIndex]) throw new Error("Invalid hand index");
      hand[action.handIndex]!.enhancement = action.enhancement;
      const fd = state.fullDeck.find((c) => c.uid === hand[action.handIndex]!.uid);
      if (fd) fd.enhancement = action.enhancement;
      applyBlindDebuffs(state);
      events.push({ type: "INFO", message: `[CHEAT] Set enhancement -> ${action.enhancement ?? "None"}` });
      return { state, events };
    }

    case "CHEAT_SET_EDITION": {
      const hand = state.roundState?.hand;
      if (!hand || !hand[action.handIndex]) throw new Error("Invalid hand index");
      hand[action.handIndex]!.edition = action.edition;
      const fd = state.fullDeck.find((c) => c.uid === hand[action.handIndex]!.uid);
      if (fd) fd.edition = action.edition;
      events.push({ type: "INFO", message: `[CHEAT] Set edition -> ${action.edition}` });
      return { state, events };
    }

    case "CHEAT_SET_SEAL": {
      const hand = state.roundState?.hand;
      if (!hand || !hand[action.handIndex]) throw new Error("Invalid hand index");
      hand[action.handIndex]!.seal = action.seal;
      const fd = state.fullDeck.find((c) => c.uid === hand[action.handIndex]!.uid);
      if (fd) fd.seal = action.seal;
      events.push({ type: "INFO", message: `[CHEAT] Set seal -> ${action.seal ?? "None"}` });
      return { state, events };
    }
  }
}

/** Deterministically replay an entire Run from seed + config + action log */
export function replayRun(replay: ReplayFile): { state: RunState; allEvents: GameEvent[][] } {
  let state = createRun(replay.config);
  const allEvents: GameEvent[][] = [];
  for (const action of replay.actions) {
    const res = step(state, action);
    state = res.state;
    allEvents.push(res.events);
  }
  return { state, allEvents };
}
