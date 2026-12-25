// All 20 Poker Rogue Challenge Decks (exact rules, starting decks/jokers/vouchers, and ban lists)

import {
  RANKS,
  SUITS,
  type ChallengeId,
  type ChallengeRuntimeRules,
  type ConsumableInstance,
  type Edition,
  type JokerInstance,
  type PlayingCard,
  type RunState,
  type Sticker,
} from "./types.ts";

export interface ChallengeSetup {
  id: ChallengeId;
  name: string;
  apply: (state: RunState) => void;
}

function emptyRules(): ChallengeRuntimeRules {
  return {
    bannedJokers: [],
    bannedConsumables: [],
    bannedVouchers: [],
    bannedTags: [],
    bannedBlinds: [],
    bannedPackCategories: [],
  };
}

function addStartJoker(
  state: RunState,
  id: string,
  opts?: { edition?: Edition; stickers?: Sticker[]; pinned?: boolean },
): void {
  const j: JokerInstance = {
    uid: `j_${state.nextUid++}`,
    id,
    edition: opts?.edition ?? "Base",
    stickers: opts?.stickers ? [...opts.stickers] : [],
    perishableRoundsLeft: null,
    debuffed: false,
    debuffedByBoss: false,
    faceDown: false,
    pinned: Boolean(opts?.pinned),
    extraSellValue: 0,
    state: {},
  };
  state.jokers.push(j);
}

function addStartConsumable(state: RunState, id: string, kind: "Tarot" | "Planet" | "Spectral"): void {
  const c: ConsumableInstance = {
    uid: `cons_${state.nextUid++}`,
    id,
    kind,
    edition: "Base",
    extraSellValue: 0,
  };
  state.consumables.push(c);
}

function makeCard(
  state: RunState,
  rank: PlayingCard["rank"],
  suit: PlayingCard["suit"],
  overrides?: Partial<PlayingCard>,
): PlayingCard {
  return {
    uid: `c_${state.nextUid++}`,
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
    ...overrides,
  };
}

export const CHALLENGES: Record<ChallengeId, ChallengeSetup> = {
  c_omelette_1: {
    id: "c_omelette_1",
    name: "The Omelette",
    apply: (s) => {
      const r = emptyRules();
      r.noBlindRewards = true;
      r.noExtraHandMoney = true;
      r.noInterest = true;
      r.bannedVouchers = ["v_seed_money", "v_money_tree"];
      r.bannedJokers = ["j_to_the_moon", "j_rocket", "j_golden", "j_satellite"];
      s.challengeRules = r;
      for (let i = 0; i < 5; i++) addStartJoker(s, "j_egg");
    },
  },
  c_city_1: {
    id: "c_city_1",
    name: "15 Minute City",
    apply: (s) => {
      s.challengeRules = emptyRules();
      addStartJoker(s, "j_ride_the_bus", { stickers: ["Eternal"] });
      addStartJoker(s, "j_shortcut", { stickers: ["Eternal"] });
      // Two copies of every face card; no Aces, 2s, or 3s
      const deck: PlayingCard[] = [];
      for (const suit of SUITS) {
        for (const rank of RANKS) {
          if (rank === "A" || rank === "2" || rank === "3") continue;
          deck.push(makeCard(s, rank, suit));
          if (rank === "J" || rank === "Q" || rank === "K") {
            deck.push(makeCard(s, rank, suit));
          }
        }
      }
      s.fullDeck = deck;
      s.startingDeckSize = deck.length;
    },
  },
  c_rich_1: {
    id: "c_rich_1",
    name: "Rich get Richer",
    apply: (s) => {
      const r = emptyRules();
      r.chipsCappedByMoney = true;
      s.challengeRules = r;
      s.money = 100;
      s.vouchers.push("v_seed_money", "v_money_tree");
      s.interestCap = 20;
    },
  },
  c_knife_1: {
    id: "c_knife_1",
    name: "On a Knife's Edge",
    apply: (s) => {
      s.challengeRules = emptyRules();
      addStartJoker(s, "j_ceremonial", { stickers: ["Eternal"], pinned: true });
    },
  },
  c_xray_1: {
    id: "c_xray_1",
    name: "X-ray Vision",
    apply: (s) => {
      const r = emptyRules();
      r.xrayChance = 0.25;
      s.challengeRules = r;
    },
  },
  c_mad_world_1: {
    id: "c_mad_world_1",
    name: "Mad World",
    apply: (s) => {
      const r = emptyRules();
      r.noExtraHandMoney = true;
      r.noInterest = true;
      r.bannedBlinds = ["bl_plant"];
      s.challengeRules = r;
      addStartJoker(s, "j_pareidolia", { edition: "Negative", stickers: ["Eternal"] });
      addStartJoker(s, "j_business", { stickers: ["Eternal"] });
      const deck: PlayingCard[] = [];
      for (const suit of SUITS) {
        for (const rank of ["2", "3", "4", "5", "6", "7", "8", "9"] as const) {
          deck.push(makeCard(s, rank, suit));
        }
      }
      s.fullDeck = deck;
      s.startingDeckSize = deck.length;
    },
  },
  c_luxury_1: {
    id: "c_luxury_1",
    name: "Luxury Tax",
    apply: (s) => {
      const r = emptyRules();
      r.luxuryTax = true;
      s.challengeRules = r;
      s.handSize = 10;
    },
  },
  c_non_perishable_1: {
    id: "c_non_perishable_1",
    name: "Non-Perishable",
    apply: (s) => {
      const r = emptyRules();
      r.allJokersEternal = true;
      r.bannedJokers = [
        "j_gros_michel",
        "j_cavendish",
        "j_ice_cream",
        "j_turtle_bean",
        "j_ramen",
        "j_diet_cola",
        "j_selzer",
        "j_popcorn",
        "j_mr_bones",
        "j_invisible",
        "j_luchador",
      ];
      r.bannedBlinds = ["bl_final_leaf"];
      s.challengeRules = r;
    },
  },
  c_medusa_1: {
    id: "c_medusa_1",
    name: "Medusa",
    apply: (s) => {
      s.challengeRules = emptyRules();
      addStartJoker(s, "j_marble", { stickers: ["Eternal"] });
      for (const c of s.fullDeck) {
        if (c.rank === "J" || c.rank === "Q" || c.rank === "K") {
          c.enhancement = "Stone";
        }
      }
    },
  },
  c_double_nothing_1: {
    id: "c_double_nothing_1",
    name: "Double or Nothing",
    apply: (s) => {
      const r = emptyRules();
      r.doubleOrNothing = true;
      s.challengeRules = r;
      for (const c of s.fullDeck) c.seal = "Red";
    },
  },
  c_typecast_1: {
    id: "c_typecast_1",
    name: "Typecast",
    apply: (s) => {
      const r = emptyRules();
      r.typecastAnte4 = true;
      r.bannedBlinds = ["bl_final_leaf"];
      s.challengeRules = r;
    },
  },
  c_inflation_1: {
    id: "c_inflation_1",
    name: "Inflation",
    apply: (s) => {
      const r = emptyRules();
      r.inflation = true;
      r.bannedVouchers = ["v_clearance_sale", "v_liquidation"];
      s.challengeRules = r;
      addStartJoker(s, "j_credit_card");
    },
  },
  c_bram_poker_1: {
    id: "c_bram_poker_1",
    name: "Bram Poker",
    apply: (s) => {
      const r = emptyRules();
      r.noShopJokers = true;
      s.challengeRules = r;
      addStartJoker(s, "j_vampire", { stickers: ["Eternal"] });
      addStartConsumable(s, "c_emperor", "Tarot");
      addStartConsumable(s, "c_empress", "Tarot");
      s.vouchers.push("v_magic_trick", "v_illusion");
    },
  },
  c_fragile_1: {
    id: "c_fragile_1",
    name: "Fragile",
    apply: (s) => {
      const r = emptyRules();
      r.bannedJokers = ["j_marble", "j_vampire", "j_midas_mask", "j_certificate"];
      r.bannedConsumables = [
        "c_magician",
        "c_empress",
        "c_heirophant",
        "c_chariot",
        "c_devil",
        "c_tower",
        "c_lovers",
        "c_incantation",
        "c_grim",
        "c_familiar",
      ];
      r.bannedVouchers = ["v_magic_trick", "v_illusion"];
      r.bannedTags = ["tag_standard"];
      r.bannedPackCategories = ["Standard"];
      s.challengeRules = r;
      addStartJoker(s, "j_oops", { edition: "Negative", stickers: ["Eternal"] });
      addStartJoker(s, "j_oops", { edition: "Negative", stickers: ["Eternal"] });
      for (const c of s.fullDeck) c.enhancement = "Glass";
    },
  },
  c_monolith_1: {
    id: "c_monolith_1",
    name: "Monolith",
    apply: (s) => {
      s.challengeRules = emptyRules();
      addStartJoker(s, "j_obelisk", { stickers: ["Eternal"] });
      addStartJoker(s, "j_marble", { edition: "Negative", stickers: ["Eternal"] });
    },
  },
  c_blast_off_1: {
    id: "c_blast_off_1",
    name: "Blast Off",
    apply: (s) => {
      const r = emptyRules();
      r.bannedVouchers = ["v_grabber", "v_nacho_tong"];
      r.bannedJokers = ["j_burglar"];
      s.challengeRules = r;
      s.baseHands = 2;
      s.baseDiscards = 2;
      s.jokerSlots = 4;
      addStartJoker(s, "j_constellation", { stickers: ["Eternal"] });
      addStartJoker(s, "j_rocket", { stickers: ["Eternal"] });
      s.vouchers.push("v_planet_merchant", "v_planet_tycoon");
    },
  },
  c_five_card_1: {
    id: "c_five_card_1",
    name: "Five-Card Draw",
    apply: (s) => {
      const r = emptyRules();
      r.bannedJokers = ["j_juggler", "j_troubadour", "j_turtle_bean"];
      s.challengeRules = r;
      s.baseDiscards = 6;
      s.handSize = 5;
      s.jokerSlots = 7;
      addStartJoker(s, "j_card_sharp");
      addStartJoker(s, "j_joker");
    },
  },
  c_golden_needle_1: {
    id: "c_golden_needle_1",
    name: "Golden Needle",
    apply: (s) => {
      const r = emptyRules();
      r.discardCost = 1;
      r.bannedJokers = ["j_burglar"];
      r.bannedVouchers = ["v_grabber", "v_nacho_tong"];
      s.challengeRules = r;
      s.baseHands = 1;
      s.baseDiscards = 6;
      s.money = 10;
      addStartJoker(s, "j_credit_card");
    },
  },
  c_cruelty_1: {
    id: "c_cruelty_1",
    name: "Cruelty",
    apply: (s) => {
      const r = emptyRules();
      r.noSmallBigRewards = true;
      s.challengeRules = r;
      s.jokerSlots = 3;
    },
  },
  c_jokerless_1: {
    id: "c_jokerless_1",
    name: "Jokerless",
    apply: (s) => {
      const r = emptyRules();
      r.noShopJokers = true;
      r.bannedConsumables = ["c_judgement", "c_wraith", "c_soul"];
      r.bannedTags = [
        "tag_uncommon",
        "tag_rare",
        "tag_negative",
        "tag_foil",
        "tag_holo",
        "tag_polychrome",
        "tag_buffoon",
        "tag_top_up",
      ];
      r.bannedBlinds = ["bl_final_heart", "bl_final_leaf", "bl_final_acorn"];
      r.bannedVouchers = ["v_antimatter"];
      r.bannedPackCategories = ["Buffoon"];
      s.challengeRules = r;
      s.jokerSlots = 0;
    },
  },
};

export function applyChallengeSetup(state: RunState, challengeId: ChallengeId): void {
  const setup = CHALLENGES[challengeId];
  if (!setup) throw new Error(`Unknown challenge id: ${challengeId}`);
  // Challenges always run on White Stake with standard 4 hands, 3 discards, 8 hand size, 5 joker slots, $4 base
  state.config.stakeId = "stake_white";
  state.baseHands = 4;
  state.baseDiscards = 3;
  state.handSize = 8;
  state.jokerSlots = 5;
  state.consumableSlots = 2;
  state.money = 4;
  setup.apply(state);
}
