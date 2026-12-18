// Full Shop, Booster Pack, 32 Vouchers, 24 Skip Tags, and 3 Stickers generation
// Respects Showman, Astronomer, Ghost Deck, Magic Trick, Illusion, Omen Globe, and Challenge bans.

import { getGameData } from "../data/loader.ts";
import { isUnlocked } from "./availability.ts";
import { isJokerSpawnEligible } from "./consumables.ts";
import { calcBuyCost, getDiscountPercent } from "./pricing.ts";
import type { KeyedRng } from "./rng.ts";
import {
  RANKS,
  SUITS,
  type BoosterPackChoice,
  type BoosterPackState,
  type Edition,
  type Enhancement,
  type PlayingCard,
  type PokerHandName,
  type RunState,
  type Seal,
  type ShopCardOffer,
  type ShopPackOffer,
  type ShopState,
  type ShopVoucherOffer,
  type Sticker,
} from "./types.ts";

const ENHANCEMENTS: Enhancement[] = ["Bonus", "Mult", "Wild", "Glass", "Steel", "Stone", "Gold", "Lucky"];
const SEALS: Seal[] = ["Gold", "Red", "Blue", "Purple"];

function stakeRank(stakeId: RunState["config"]["stakeId"]): number {
  const order = [
    "stake_white",
    "stake_red",
    "stake_green",
    "stake_black",
    "stake_blue",
    "stake_purple",
    "stake_orange",
    "stake_gold",
  ];
  return Math.max(0, order.indexOf(stakeId));
}

function hasActiveJoker(state: RunState, id: string): boolean {
  return state.jokers.some((j) => j.id === id && !j.debuffed);
}

/** Roll Joker Edition matching Poker Rogue's exact None / Hone / Glow Up rates */
export function rollJokerEdition(state: RunState, rng: KeyedRng, key: string): Edition {
  const hasGlowUp = state.vouchers.includes("v_glow_up");
  const hasHone = state.vouchers.includes("v_hone");
  const r = rng.nextFloat(key);
  const neg = 0.003;
  const poly = hasGlowUp ? 0.021 : hasHone ? 0.009 : 0.003;
  const holo = hasGlowUp ? 0.056 : hasHone ? 0.028 : 0.014;
  const foil = hasGlowUp ? 0.08 : hasHone ? 0.04 : 0.02;

  if (r < neg) return "Negative";
  if (r < neg + poly) return "Polychrome";
  if (r < neg + poly + holo) return "Holographic";
  if (r < neg + poly + holo + foil) return "Foil";
  return "Base";
}

/** Roll Playing Card Edition in Standard Pack matching Poker Rogue's exact rates */
export function rollPlayingCardEdition(
  state: RunState,
  rng: KeyedRng,
  key: string,
): Exclude<Edition, "Negative"> {
  const hasGlowUp = state.vouchers.includes("v_glow_up");
  const hasHone = state.vouchers.includes("v_hone");
  const r = rng.nextFloat(key);
  const poly = hasGlowUp ? 0.048 : hasHone ? 0.024 : 0.012;
  const holo = hasGlowUp ? 0.112 : hasHone ? 0.056 : 0.028;
  const foil = hasGlowUp ? 0.16 : hasHone ? 0.08 : 0.04;

  if (r < poly) return "Polychrome";
  if (r < poly + holo) return "Holographic";
  if (r < poly + holo + foil) return "Foil";
  return "Base";
}

/** Roll Black/Orange/Gold Stake stickers (Eternal 30% mutex Perishable 30%; independent Rental 30%) */
export function rollJokerStickers(state: RunState, jokerId: string, rng: KeyedRng, key: string): Sticker[] {
  const stickers: Sticker[] = [];
  if (state.challengeRules?.allJokersEternal) {
    stickers.push("Eternal");
    return stickers;
  }
  const def = getGameData().jokersById[jokerId];
  if (!def || def.rarity === "Legendary") return stickers;

  const sRank = stakeRank(state.config.stakeId);
  // Black Stake (3+): Eternal 30%; Orange Stake (6+): Perishable 30% (mutually exclusive with Eternal)
  const epRoll = rng.nextFloat(`${key}_ep`);
  if (sRank >= 3 && def.compat.eternal && epRoll < 0.3) {
    stickers.push("Eternal");
  } else if (sRank >= 6 && def.compat.perishable && epRoll >= 0.3 && epRoll < 0.6) {
    stickers.push("Perishable");
  }
  // Gold Stake (7): independent Rental 30%
  if (sRank >= 7 && rng.nextFloat(`${key}_rental`) < 0.3) {
    stickers.push("Rental");
  }
  return stickers;
}

function getBlockedIds(state: RunState, extraShown: Set<string>): Set<string> {
  if (hasActiveJoker(state, "j_ring_master")) {
    // Showman disables blocking for Jokers/Consumables (vouchers still tracked separately)
    return new Set<string>();
  }
  const blocked = new Set<string>(extraShown);
  for (const j of state.jokers) blocked.add(j.id);
  for (const c of state.consumables) blocked.add(c.id);
  if (state.shop) {
    for (const sc of state.shop.cards) if (!sc.sold) blocked.add(sc.itemId);
  }
  return blocked;
}

export function rollShopJokerId(
  state: RunState,
  rng: KeyedRng,
  key: string,
  blocked: Set<string>,
  forcedRarity?: "Common" | "Uncommon" | "Rare",
): string {
  const data = getGameData();
  const rarity =
    forcedRarity ??
    (() => {
      const r = rng.nextFloat(`${key}_rar`);
      return r < 0.7 ? "Common" : r < 0.95 ? "Uncommon" : "Rare";
    })();

  const pool = data.jokers
    .filter((j) => j.rarity === rarity && isJokerSpawnEligible(state, j.id) && !blocked.has(j.id))
    .map((j) => j.id);
  if (pool.length === 0) return "j_joker";
  return rng.pick(key, pool);
}

function rollPlanetId(state: RunState, rng: KeyedRng, key: string, blocked: Set<string>): string {
  const data = getGameData();
  const banned = state.challengeRules?.bannedConsumables ?? [];
  const pool = data.consumables.planet.filter((p) => {
    if (banned.includes(p.id)) return false;
    const hand = data.pokerHands.find((h) => h.planet === p.name_en);
    if (!hand || !state.handLevels[hand.name_en].unlocked) return false;
    return !blocked.has(p.id);
  });
  return pool.length > 0 ? rng.pick(key, pool).id : "c_pluto";
}

function rollTarotId(state: RunState, rng: KeyedRng, key: string, blocked: Set<string>): string {
  const data = getGameData();
  const banned = state.challengeRules?.bannedConsumables ?? [];
  const pool = data.consumables.tarot.filter((t) => !banned.includes(t.id) && !blocked.has(t.id));
  return pool.length > 0 ? rng.pick(key, pool).id : "c_strength";
}

function rollSpectralId(state: RunState, rng: KeyedRng, key: string, blocked: Set<string>): string {
  const data = getGameData();
  const banned = state.challengeRules?.bannedConsumables ?? [];
  const pool = data.consumables.spectral.filter(
    (s) => s.id !== "c_soul" && s.id !== "c_black_hole" && !banned.includes(s.id) && !blocked.has(s.id),
  );
  return pool.length > 0 ? rng.pick(key, pool).id : "c_incantation";
}

function generateShopPlayingCard(state: RunState, rng: KeyedRng, key: string): PlayingCard {
  const hasIllusion = state.vouchers.includes("v_illusion");
  const rank = rng.pick(`${key}_r`, RANKS);
  const suit = rng.pick(`${key}_s`, SUITS);
  const enhancement = hasIllusion && rng.nextFloat(`${key}_enh`) < 0.4 ? rng.pick(`${key}_enhp`, ENHANCEMENTS) : null;
  // Illusion: 20% edition (unaffected by Hone/Glow Up, never spawns Seals per wiki)
  let edition: Exclude<Edition, "Negative"> = "Base";
  if (hasIllusion && rng.nextFloat(`${key}_ed`) < 0.2) {
    const r = rng.nextFloat(`${key}_edp`);
    edition = r < 0.5 ? "Foil" : r < 0.85 ? "Holographic" : "Polychrome";
  }
  return {
    uid: `c_${state.nextUid++}`,
    rank,
    suit,
    enhancement,
    edition,
    seal: null,
    permaChips: 0,
    debuffed: false,
    permanentlyDebuffed: false,
    faceDown: false,
    forceSelected: false,
    playedThisAnte: false,
  };
}

export function generateShopCardOffers(
  state: RunState,
  rng: KeyedRng,
  count: number,
  couponFree: boolean,
): ShopCardOffer[] {
  const data = getGameData();
  const discount = getDiscountPercent(state.vouchers);
  const hasAstronomer = hasActiveJoker(state, "j_astronomer");
  const shown = new Set<string>();
  const offers: ShopCardOffer[] = [];

  const jokerWeight = state.challengeRules?.noShopJokers ? 0 : 20;
  const tarotWeight = state.vouchers.includes("v_tarot_tycoon")
    ? 32
    : state.vouchers.includes("v_tarot_merchant")
      ? 9.6
      : 4;
  const planetWeight = state.vouchers.includes("v_planet_tycoon")
    ? 32
    : state.vouchers.includes("v_planet_merchant")
      ? 9.6
      : 4;
  const playingWeight = state.vouchers.includes("v_magic_trick") ? 4 : 0;
  const spectralWeight = state.config.deckId === "b_ghost" ? 2 : 0;

  const editionTags = ["tag_foil", "tag_holo", "tag_polychrome", "tag_negative"];
  const rarityTags = ["tag_uncommon", "tag_rare"];

  for (let i = 0; i < count; i++) {
    const blocked = getBlockedIds(state, shown);
    const key = `shop_card_ante${state.ante}`;

    // Rare Tag / Uncommon Tag consumption
    const rTagIdx = state.pendingTags.findIndex((t) => rarityTags.includes(t));
    let forcedRarity: "Uncommon" | "Rare" | undefined;
    let forceFreeByTag = false;
    if (rTagIdx !== -1 && !state.challengeRules?.noShopJokers) {
      const [tagId] = state.pendingTags.splice(rTagIdx, 1);
      forcedRarity = tagId === "tag_rare" ? "Rare" : "Uncommon";
      forceFreeByTag = true;
    }

    const weightedPool = ([
      { item: "Joker", weight: jokerWeight },
      { item: "Tarot", weight: tarotWeight },
      { item: "Planet", weight: planetWeight },
      { item: "PlayingCard", weight: playingWeight },
      { item: "Spectral", weight: spectralWeight },
    ] satisfies { item: ShopCardOffer["kind"]; weight: number }[]).filter((w) => w.weight > 0);

    const kind: ShopCardOffer["kind"] = forcedRarity
      ? "Joker"
      : rng.pickWeighted(key, weightedPool);

    if (kind === "Joker") {
      // Rare Tag checks only owned Jokers & ignores Showman per wiki
      const jBlocked =
        forcedRarity === "Rare" ? new Set(state.jokers.map((j) => j.id)) : blocked;
      const jId = rollShopJokerId(state, rng, `${key}_j`, jBlocked, forcedRarity);
      shown.add(jId);
      const def = data.jokersById[jId]!;
      let edition = rollJokerEdition(state, rng, `${key}_ed`);
      if (edition === "Base") {
        const eTagIdx = state.pendingTags.findIndex((t) => editionTags.includes(t));
        if (eTagIdx !== -1) {
          const [eTag] = state.pendingTags.splice(eTagIdx, 1);
          edition =
            eTag === "tag_foil"
              ? "Foil"
              : eTag === "tag_holo"
                ? "Holographic"
                : eTag === "tag_polychrome"
                  ? "Polychrome"
                  : "Negative";
          forceFreeByTag = true;
        }
      }
      const stickers = rollJokerStickers(state, jId, rng, `${key}_st`);
      const price = forceFreeByTag
        ? 0
        : calcBuyCost({
            baseCost: def.cost,
            edition,
            inflationCount: state.inflationCount,
            discountPercent: discount,
            isRental: stickers.includes("Rental"),
            isFreeByCoupon: couponFree,
          });
      offers.push({
        uid: `sc_${state.nextUid++}`,
        kind: "Joker",
        itemId: jId,
        edition,
        stickers,
        baseCost: def.cost,
        price,
        sold: false,
      });
    } else if (kind === "Tarot") {
      const tId = rollTarotId(state, rng, `${key}_t`, blocked);
      shown.add(tId);
      offers.push({
        uid: `sc_${state.nextUid++}`,
        kind: "Tarot",
        itemId: tId,
        edition: "Base",
        stickers: [],
        baseCost: 3,
        price: calcBuyCost({
          baseCost: 3,
          inflationCount: state.inflationCount,
          discountPercent: discount,
          isFreeByCoupon: couponFree,
        }),
        sold: false,
      });
    } else if (kind === "Planet") {
      const pId = rollPlanetId(state, rng, `${key}_p`, blocked);
      shown.add(pId);
      offers.push({
        uid: `sc_${state.nextUid++}`,
        kind: "Planet",
        itemId: pId,
        edition: "Base",
        stickers: [],
        baseCost: 3,
        price: calcBuyCost({
          baseCost: 3,
          inflationCount: state.inflationCount,
          discountPercent: discount,
          isAstronomerFree: hasAstronomer,
          isFreeByCoupon: couponFree,
        }),
        sold: false,
      });
    } else if (kind === "Spectral") {
      const sId = rollSpectralId(state, rng, `${key}_sp`, blocked);
      shown.add(sId);
      offers.push({
        uid: `sc_${state.nextUid++}`,
        kind: "Spectral",
        itemId: sId,
        edition: "Base",
        stickers: [],
        baseCost: 4,
        price: calcBuyCost({
          baseCost: 4,
          inflationCount: state.inflationCount,
          discountPercent: discount,
          isFreeByCoupon: couponFree,
        }),
        sold: false,
      });
    } else {
      const pc = generateShopPlayingCard(state, rng, `${key}_pc`);
      offers.push({
        uid: `sc_${state.nextUid++}`,
        kind: "PlayingCard",
        itemId: `${pc.rank}_${pc.suit}`,
        edition: pc.edition,
        stickers: [],
        playingCard: pc,
        baseCost: 1,
        price: calcBuyCost({
          baseCost: 1,
          edition: pc.edition,
          inflationCount: state.inflationCount,
          discountPercent: discount,
          isFreeByCoupon: couponFree,
        }),
        sold: false,
      });
    }
  }

  return offers;
}

export function generateVoucherOffer(
  state: RunState,
  rng: KeyedRng,
  excludeIds: Set<string> = new Set(),
): ShopVoucherOffer {
  const data = getGameData();
  const discount = getDiscountPercent(state.vouchers);
  const owned = new Set(state.vouchers);
  const banned = state.challengeRules?.bannedVouchers ?? [];

  const eligible = data.vouchers
    .filter((v) => {
      if (owned.has(v.id) || excludeIds.has(v.id) || banned.includes(v.id)) return false;
      if (!isUnlocked(v, state.config.unlocks)) return false;
      if (v.tier === "Upgraded" && v.prerequisite) {
        const preDef = data.vouchers.find((pv) => pv.name_en === v.prerequisite);
        if (!preDef || !owned.has(preDef.id)) return false;
      }
      return true;
    })
    .map((v) => v.id);

  const pickedId = eligible.length > 0 ? rng.pick(`voucher_ante${state.ante}`, eligible) : "v_blank";
  const def = data.vouchersById[pickedId]!;
  return {
    id: def.id,
    name: def.name_en,
    baseCost: 10,
    price: calcBuyCost({
      baseCost: 10,
      inflationCount: state.inflationCount,
      discountPercent: discount,
      isVoucher: true,
    }),
    redeemed: false,
  };
}

export function createShopState(
  state: RunState,
  rng: KeyedRng,
  preserveVouchers: ShopVoucherOffer[] | null,
): ShopState {
  const data = getGameData();
  const discount = getDiscountPercent(state.vouchers);
  const hasAstronomer = hasActiveJoker(state, "j_astronomer");
  const bannedCats = state.challengeRules?.bannedPackCategories ?? [];

  let couponActive = false;
  const couponIdx = state.pendingTags.indexOf("tag_coupon");
  if (couponIdx !== -1) {
    state.pendingTags.splice(couponIdx, 1);
    couponActive = true;
  }

  let rerollCostOverride: number | null = null;
  const d6Idx = state.pendingTags.indexOf("tag_d_six");
  if (d6Idx !== -1) {
    state.pendingTags.splice(d6Idx, 1);
    rerollCostOverride = 0;
  }

  const cards = generateShopCardOffers(state, rng, state.shopCardSlots, couponActive);

  const availablePacks = data.boosterPacks.filter((p) => !bannedCats.includes(p.category));
  const packs: ShopPackOffer[] = [];
  for (let i = 0; i < 2; i++) {
    let packDef;
    if (!state.visitedFirstShop && i === 0 && !bannedCats.includes("Buffoon")) {
      packDef = data.boosterPacks.find((p) => p.category === "Buffoon" && p.size === "Normal")!;
    } else {
      packDef = rng.pickWeighted(
        `shop_pack_ante${state.ante}`,
        availablePacks.map((p) => ({ item: p, weight: p.weight })),
      );
    }
    packs.push({
      uid: `pack_${state.nextUid++}`,
      category: packDef.category,
      size: packDef.size,
      cardsShown: packDef.cards_shown,
      choose: packDef.choose,
      baseCost: packDef.cost,
      price: calcBuyCost({
        baseCost: packDef.cost,
        inflationCount: state.inflationCount,
        discountPercent: discount,
        isAstronomerFree: hasAstronomer && packDef.category === "Celestial",
        isFreeByCoupon: couponActive,
      }),
      opened: false,
    });
  }
  state.visitedFirstShop = true;

  const vouchers: ShopVoucherOffer[] =
    preserveVouchers && preserveVouchers.length > 0
      ? preserveVouchers
      : [generateVoucherOffer(state, rng)];

  // Consume any queued Voucher Tags (+1 extra voucher per tag!)
  const existingVoucherIds = new Set(vouchers.map((v) => v.id));
  let vTagIdx = state.pendingTags.indexOf("tag_voucher");
  while (vTagIdx !== -1) {
    state.pendingTags.splice(vTagIdx, 1);
    const extra = generateVoucherOffer(state, rng, existingVoucherIds);
    existingVoucherIds.add(extra.id);
    vouchers.push(extra);
    vTagIdx = state.pendingTags.indexOf("tag_voucher");
  }

  const freeRerollsLeft = state.jokers.filter((j) => j.id === "j_chaos" && !j.debuffed).length;

  return {
    cards,
    packs,
    vouchers,
    rerollCount: 0,
    freeRerollsLeft,
    rerollCostOverride,
    couponActive,
  };
}

export function getCurrentRerollCost(state: RunState): number {
  const shop = state.shop;
  if (!shop) return state.rerollBaseCost;
  if (shop.freeRerollsLeft > 0) return 0;
  const base = shop.rerollCostOverride ?? state.rerollBaseCost;
  return base + shop.rerollCount;
}

export function createBoosterPackState(
  state: RunState,
  rng: KeyedRng,
  category: BoosterPackState["category"],
  size: BoosterPackState["size"],
  cardsShown: number,
  choose: number,
  returnPhase: "SHOP" | "BLIND_SELECT",
): BoosterPackState {
  const data = getGameData();
  const shown = new Set<string>();
  const choices: BoosterPackChoice[] = [];
  const key = `pack_${category}_ante${state.ante}`;
  const hasOmenGlobe = state.vouchers.includes("v_omen_globe");

  for (let i = 0; i < cardsShown; i++) {
    const blocked = getBlockedIds(state, shown);

    if (category === "Arcana") {
      if (
        rng.nextFloat(`${key}_soul`) < 0.003 &&
        !blocked.has("c_soul") &&
        !state.challengeRules?.bannedConsumables.includes("c_soul")
      ) {
        shown.add("c_soul");
        choices.push({ uid: `pk_${state.nextUid++}`, kind: "Spectral", itemId: "c_soul", edition: "Base", stickers: [], picked: false });
      } else if (hasOmenGlobe && rng.nextFloat(`${key}_omen`) < 0.2) {
        const sId = rollSpectralId(state, rng, key, blocked);
        shown.add(sId);
        choices.push({ uid: `pk_${state.nextUid++}`, kind: "Spectral", itemId: sId, edition: "Base", stickers: [], picked: false });
      } else {
        const tId = rollTarotId(state, rng, key, blocked);
        shown.add(tId);
        choices.push({ uid: `pk_${state.nextUid++}`, kind: "Tarot", itemId: tId, edition: "Base", stickers: [], picked: false });
      }
    } else if (category === "Celestial") {
      if (i === 0 && state.vouchers.includes("v_telescope")) {
        let bestHand: PokerHandName = "High Card";
        let bestCount = 0;
        for (const h of data.pokerHands) {
          if (!state.handLevels[h.name_en].unlocked) continue;
          const cnt = state.handLevels[h.name_en].playedCount;
          if (cnt > bestCount) {
            bestCount = cnt;
            bestHand = h.name_en;
          }
        }
        const planetName = data.pokerHandsByName[bestHand].planet;
        const pDef = data.consumables.planet.find((p) => p.name_en === planetName)!;
        shown.add(pDef.id);
        choices.push({ uid: `pk_${state.nextUid++}`, kind: "Planet", itemId: pDef.id, edition: "Base", stickers: [], picked: false });
      } else if (rng.nextFloat(`${key}_bh`) < 0.003 && !blocked.has("c_black_hole")) {
        shown.add("c_black_hole");
        choices.push({ uid: `pk_${state.nextUid++}`, kind: "Spectral", itemId: "c_black_hole", edition: "Base", stickers: [], picked: false });
      } else {
        const pId = rollPlanetId(state, rng, key, blocked);
        shown.add(pId);
        choices.push({ uid: `pk_${state.nextUid++}`, kind: "Planet", itemId: pId, edition: "Base", stickers: [], picked: false });
      }
    } else if (category === "Spectral") {
      if (
        rng.nextFloat(`${key}_soul`) < 0.003 &&
        !blocked.has("c_soul") &&
        !state.challengeRules?.bannedConsumables.includes("c_soul")
      ) {
        shown.add("c_soul");
        choices.push({ uid: `pk_${state.nextUid++}`, kind: "Spectral", itemId: "c_soul", edition: "Base", stickers: [], picked: false });
      } else if (rng.nextFloat(`${key}_bh`) < 0.003 && !blocked.has("c_black_hole")) {
        shown.add("c_black_hole");
        choices.push({ uid: `pk_${state.nextUid++}`, kind: "Spectral", itemId: "c_black_hole", edition: "Base", stickers: [], picked: false });
      } else {
        const sId = rollSpectralId(state, rng, key, blocked);
        shown.add(sId);
        choices.push({ uid: `pk_${state.nextUid++}`, kind: "Spectral", itemId: sId, edition: "Base", stickers: [], picked: false });
      }
    } else if (category === "Buffoon") {
      const jId = rollShopJokerId(state, rng, key, blocked);
      shown.add(jId);
      const edition = rollJokerEdition(state, rng, `${key}_ed`);
      const stickers = rollJokerStickers(state, jId, rng, `${key}_st`);
      choices.push({ uid: `pk_${state.nextUid++}`, kind: "Joker", itemId: jId, edition, stickers, picked: false });
    } else {
      // Standard Pack: 40% Enhanced, 20% Seal, Edition roll
      const rank = rng.pick(`${key}_rank`, RANKS);
      const suit = rng.pick(`${key}_suit`, SUITS);
      const enhancement = rng.nextFloat(`${key}_enh`) < 0.4 ? rng.pick(`${key}_enh_pick`, ENHANCEMENTS) : null;
      const seal = rng.nextFloat(`${key}_seal`) < 0.2 ? rng.pick(`${key}_seal_pick`, SEALS) : null;
      const edition = rollPlayingCardEdition(state, rng, `${key}_ed`);
      const card: PlayingCard = {
        uid: `c_${state.nextUid++}`,
        rank,
        suit,
        enhancement,
        edition,
        seal,
        permaChips: 0,
        debuffed: false,
        permanentlyDebuffed: false,
        faceDown: false,
        forceSelected: false,
        playedThisAnte: false,
      };
      choices.push({
        uid: `pk_${state.nextUid++}`,
        kind: "PlayingCard",
        itemId: `${rank}_${suit}`,
        edition,
        stickers: [],
        playingCard: card,
        picked: false,
      });
    }
  }

  const tempHand =
    category === "Arcana" || category === "Spectral"
      ? rng.shuffle(`${key}_hand`, state.fullDeck).slice(0, Math.max(0, state.handSize)).map((c) => ({ ...c }))
      : [];

  return {
    returnPhase,
    category,
    size,
    chooseLeft: choose,
    choices,
    tempHand,
  };
}

/** Apply immediate permanent effect of purchasing any of the 32 Vouchers */
export function applyVoucherEffect(state: RunState, voucherId: string, rng: KeyedRng): void {
  if (!state.vouchers.includes(voucherId)) {
    state.vouchers.push(voucherId);
  }
  switch (voucherId) {
    case "v_overstock_norm":
    case "v_overstock_plus":
      state.shopCardSlots += 1;
      if (state.shop) {
        const extra = generateShopCardOffers(state, rng, 1, state.shop.couponActive);
        state.shop.cards.push(...extra);
      }
      break;
    case "v_reroll_surplus":
    case "v_reroll_glut":
      state.rerollBaseCost = Math.max(1, state.rerollBaseCost - 2);
      break;
    case "v_crystal_ball":
      state.consumableSlots += 1;
      break;
    case "v_grabber":
    case "v_nacho_tong":
      state.baseHands += 1;
      break;
    case "v_wasteful":
    case "v_recyclomancy":
      state.baseDiscards += 1;
      break;
    case "v_seed_money":
      state.interestCap = Math.max(state.interestCap, 10);
      break;
    case "v_money_tree":
      state.interestCap = Math.max(state.interestCap, 20);
      break;
    case "v_antimatter":
      state.jokerSlots += 1;
      break;
    case "v_paint_brush":
    case "v_palette":
      state.handSize += 1;
      break;
    case "v_hieroglyph":
      state.ante -= 1;
      state.baseHands = Math.max(1, state.baseHands - 1);
      break;
    case "v_petroglyph":
      state.ante -= 1;
      state.baseDiscards = Math.max(0, state.baseDiscards - 1);
      break;
    default:
      break;
  }
}

export function rollSkipTagId(state: RunState, rng: KeyedRng, key: string): string {
  const data = getGameData();
  const banned = state.challengeRules?.bannedTags ?? [];
  const eligible = data.tags
    .filter((t) => isUnlocked(t, state.config.unlocks))
    .filter((t) => t.min_ante <= state.ante && !banned.includes(t.id))
    .map((t) => t.id);
  return eligible.length > 0 ? rng.pick(key, eligible) : "tag_handy";
}
