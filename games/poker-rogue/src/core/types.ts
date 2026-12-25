// Poker Rogue Core Types (100% JSON-serializable, deterministic)

export const SUITS = ["Spades", "Hearts", "Clubs", "Diamonds"] as const;
export type Suit = (typeof SUITS)[number];

export const RANKS = [
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "10",
  "J",
  "Q",
  "K",
  "A",
] as const;
export type Rank = (typeof RANKS)[number];

export type Enhancement =
  | "Bonus"
  | "Mult"
  | "Wild"
  | "Glass"
  | "Steel"
  | "Stone"
  | "Gold"
  | "Lucky";

export type Edition = "Base" | "Foil" | "Holographic" | "Polychrome" | "Negative";
export type Seal = "Gold" | "Red" | "Blue" | "Purple";
export type Sticker = "Eternal" | "Perishable" | "Rental";

export type PokerHandName =
  | "Flush Five"
  | "Flush House"
  | "Five of a Kind"
  | "Straight Flush"
  | "Four of a Kind"
  | "Full House"
  | "Flush"
  | "Straight"
  | "Three of a Kind"
  | "Two Pair"
  | "Pair"
  | "High Card";

export const DECK_IDS = [
  "b_red",
  "b_blue",
  "b_yellow",
  "b_green",
  "b_black",
  "b_magic",
  "b_nebula",
  "b_ghost",
  "b_abandoned",
  "b_checkered",
  "b_zodiac",
  "b_painted",
  "b_anaglyph",
  "b_plasma",
  "b_erratic",
] as const;
export type DeckId = (typeof DECK_IDS)[number];

export const STAKE_IDS = [
  "stake_white",
  "stake_red",
  "stake_green",
  "stake_black",
  "stake_blue",
  "stake_purple",
  "stake_orange",
  "stake_gold",
] as const;
export type StakeId = (typeof STAKE_IDS)[number];

export const CHALLENGE_IDS = [
  "c_omelette_1",
  "c_city_1",
  "c_rich_1",
  "c_knife_1",
  "c_xray_1",
  "c_mad_world_1",
  "c_luxury_1",
  "c_non_perishable_1",
  "c_medusa_1",
  "c_double_nothing_1",
  "c_typecast_1",
  "c_inflation_1",
  "c_bram_poker_1",
  "c_fragile_1",
  "c_monolith_1",
  "c_blast_off_1",
  "c_five_card_1",
  "c_golden_needle_1",
  "c_cruelty_1",
  "c_jokerless_1",
] as const;
export type ChallengeId = (typeof CHALLENGE_IDS)[number];

export type Phase =
  | "BLIND_SELECT"
  | "PLAYING_BLIND"
  | "CASH_OUT"
  | "SHOP"
  | "BOOSTER_PACK"
  | "WIN_PROMPT"
  | "GAME_OVER";

export type BlindSlot = 0 | 1 | 2; // 0=Small, 1=Big, 2=Boss
export type BlindStatus = "Upcoming" | "Current" | "Skipped" | "Defeated";

export interface PlayingCard {
  uid: string;
  rank: Rank;
  suit: Suit;
  enhancement: Enhancement | null;
  edition: Exclude<Edition, "Negative">;
  seal: Seal | null;
  permaChips: number; // Hiker bonus
  debuffed: boolean;
  permanentlyDebuffed: boolean; // Double or Nothing challenge
  faceDown: boolean;
  forceSelected: boolean; // Cerulean Bell
  playedThisAnte: boolean; // The Pillar
}

export interface JokerInstance {
  uid: string;
  id: string; // e.g. "j_joker"
  edition: Edition;
  stickers: Sticker[];
  perishableRoundsLeft: number | null;
  debuffed: boolean;
  debuffedByBoss: boolean; // Crimson Heart temporary debuff
  faceDown: boolean; // Amber Acorn
  pinned: boolean; // On a Knife's Edge challenge (locked leftmost)
  extraSellValue: number; // Egg / Gift Card
  /** Dynamic per-instance state (scaling mult/chips, round counters, etc.) */
  state: Record<string, number | string | boolean>;
}

export interface ConsumableInstance {
  uid: string;
  id: string; // e.g. "c_mercury", "c_fool", "c_aura"
  kind: "Tarot" | "Planet" | "Spectral";
  edition: "Base" | "Negative";
  extraSellValue: number;
}

export interface BlindOption {
  slot: BlindSlot;
  id: string; // "bl_small" | "bl_big" | boss id
  name: string;
  multiplier: number;
  baseReward: number;
  targetScore: number;
  status: BlindStatus;
  skipTagId: string | null;
  orbitalHandName?: PokerHandName; // Pre-rolled target hand for Orbital Tag
  disabled: boolean;
}

export interface ShopCardOffer {
  uid: string;
  kind: "Joker" | "Tarot" | "Planet" | "Spectral" | "PlayingCard";
  itemId: string;
  edition: Edition;
  stickers: Sticker[];
  playingCard?: PlayingCard;
  baseCost: number;
  price: number;
  sold: boolean;
}

export interface ShopPackOffer {
  uid: string;
  category: "Arcana" | "Celestial" | "Standard" | "Buffoon" | "Spectral";
  size: "Normal" | "Jumbo" | "Mega";
  cardsShown: number;
  choose: number;
  baseCost: number;
  price: number;
  opened: boolean;
}

export interface ShopVoucherOffer {
  id: string;
  name: string;
  baseCost: number;
  price: number;
  redeemed: boolean;
}

export interface ShopState {
  cards: ShopCardOffer[];
  packs: ShopPackOffer[];
  vouchers: ShopVoucherOffer[];
  rerollCount: number;
  freeRerollsLeft: number;
  rerollCostOverride: number | null; // D6 Tag
  couponActive: boolean;
}

export interface BoosterPackChoice {
  uid: string;
  kind: "Joker" | "Tarot" | "Planet" | "Spectral" | "PlayingCard";
  itemId: string;
  edition: Edition;
  stickers: Sticker[];
  playingCard?: PlayingCard;
  picked: boolean;
}

export interface BoosterPackState {
  returnPhase: "SHOP" | "BLIND_SELECT";
  category: "Arcana" | "Celestial" | "Standard" | "Buffoon" | "Spectral";
  size: "Normal" | "Jumbo" | "Mega";
  chooseLeft: number;
  choices: BoosterPackChoice[];
  tempHand: PlayingCard[];
}

export interface CashOutSummary {
  blindReward: number;
  handsReward: number;
  discardsReward: number;
  jokerReward: number;
  interestReward: number;
  rentalDeduction: number;
  total: number;
}

export interface RunConfig {
  // Extra permanent unlocks at run start. Omitted for unrestricted simulations.
  unlocks?: { jokers: string[]; vouchers: string[]; tags: string[] };
  seed: string;
  deckId: DeckId;
  stakeId: StakeId;
  challengeId?: ChallengeId | null;
}

export interface HandLevelState {
  level: number;
  playedCount: number;
  unlocked: boolean;
}

export interface RotatingTargets {
  ancientSuit: Suit;
  castleSuit: Suit;
  mailRank: Rank;
  idolRank: Rank;
  idolSuit: Suit;
  todoHand: PokerHandName;
}

export interface ChallengeRuntimeRules {
  noBlindRewards?: boolean;
  noSmallBigRewards?: boolean;
  noExtraHandMoney?: boolean;
  noInterest?: boolean;
  allJokersEternal?: boolean;
  noShopJokers?: boolean;
  discardCost?: number;
  inflation?: boolean;
  chipsCappedByMoney?: boolean;
  luxuryTax?: boolean; // -1 hand size per $5 held
  xrayChance?: number; // 1 in 4 face down (unaffected by Oops! All 6s)
  doubleOrNothing?: boolean; // played scored cards become permanently debuffed
  typecastAnte4?: boolean; // after Ante 4 boss, all jokers Eternal & jokerSlots = 0
  bannedJokers: string[];
  bannedConsumables: string[];
  bannedVouchers: string[];
  bannedTags: string[];
  bannedBlinds: string[];
  bannedPackCategories: ("Arcana" | "Celestial" | "Standard" | "Buffoon" | "Spectral")[];
}

export interface RoundRuntime {
  blind: BlindOption;
  handsLeft: number;
  discardsLeft: number;
  roundScore: number;
  drawPile: PlayingCard[];
  hand: PlayingCard[];
  discardPile: PlayingCard[];
  playedHandTypesThisRound: PokerHandName[];
  firstHandTypeThisRound: PokerHandName | null;
  handsPlayedThisRound: number;
  discardsUsedThisRound: number;
  sortMode: "rank" | "suit";
  verdantLeafSoldJoker: boolean;
  firstHandDealt: boolean;
}

export interface RunState {
  config: RunConfig;
  phase: Phase;
  ante: number;
  round: number;
  money: number;
  endless: boolean;

  // Base capacities
  baseHands: number;
  baseDiscards: number;
  handSize: number;
  tempHandSizeBonus: number; // Juggle Tag (+3 for next round)
  jokerSlots: number;
  consumableSlots: number;
  shopCardSlots: number;
  rerollBaseCost: number;
  interestCap: number;
  startingDeckSize: number; // for Erosion

  // Owned entities
  fullDeck: PlayingCard[];
  jokers: JokerInstance[];
  consumables: ConsumableInstance[];
  vouchers: string[];
  pendingTags: string[];

  // Progress & global run trackers
  handLevels: Record<PokerHandName, HandLevelState>;
  blindsInAnte: [BlindOption, BlindOption, BlindOption];
  anteMostPlayedHand: PokerHandName; // locked at start of Ante for The Ox
  bossSeenCount: Record<string, number>;
  bossRerolledThisAnte: boolean;
  lastTarotOrPlanetId: string | null;
  blindsSkipped: number;
  totalHandsPlayed: number;
  totalUnusedDiscards: number;
  tarotsUsed: number;
  uniquePlanetsUsed: string[];
  ectoplasmUses: number;
  grosMichelExtinct: boolean;
  inflationCount: number; // Inflation challenge (+$1 per purchase)
  visitedFirstShop: boolean;
  nextUid: number;

  // Per-round rotating targets
  rotating: RotatingTargets;

  // Active challenge restrictions (if any)
  challengeRules: ChallengeRuntimeRules | null;

  // Active sub-states
  roundState: RoundRuntime | null;
  cashOut: CashOutSummary | null;
  shop: ShopState | null;
  boosterPack: BoosterPackState | null;

  // Deterministic named PRNG streams
  rngState: Record<string, number>;
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

export type Action =
  | { type: "SELECT_BLIND" }
  | { type: "SKIP_BLIND" }
  | { type: "REROLL_BOSS" }
  | { type: "PLAY_HAND"; indices: number[] }
  | { type: "DISCARD"; indices: number[] }
  | { type: "SORT_HAND"; mode: "rank" | "suit" }
  | { type: "MOVE_HAND"; from: number; to: number }
  | { type: "MOVE_JOKER"; from: number; to: number }
  | { type: "CASH_OUT" }
  | { type: "BUY_SHOP_CARD"; index: number }
  | { type: "BUY_SHOP_PACK"; index: number }
  | { type: "BUY_VOUCHER"; index: number }
  | { type: "REROLL_SHOP" }
  | { type: "NEXT_ROUND" }
  | { type: "SELL_JOKER"; index: number }
  | { type: "SELL_CONSUMABLE"; index: number }
  | { type: "USE_CONSUMABLE"; index: number; targets?: number[] }
  | { type: "PICK_PACK_CHOICE"; index: number; targets?: number[] }
  | { type: "SKIP_PACK" }
  | { type: "CONTINUE_ENDLESS" }
  | { type: "END_RUN" }
  // Dev / Testing cheat commands
  | { type: "CHEAT_ADD_JOKER"; jokerId: string; edition?: Edition; stickers?: Sticker[] }
  | { type: "CHEAT_ADD_CONSUMABLE"; consumableId: string; edition?: "Base" | "Negative" }
  | { type: "CHEAT_ADD_MONEY"; amount: number }
  | { type: "CHEAT_ADD_VOUCHER"; voucherId: string }
  | { type: "CHEAT_SET_ENHANCEMENT"; handIndex: number; enhancement: Enhancement | null }
  | { type: "CHEAT_SET_EDITION"; handIndex: number; edition: Exclude<Edition, "Negative"> }
  | { type: "CHEAT_SET_SEAL"; handIndex: number; seal: Seal | null };

// ---------------------------------------------------------------------------
// Structured Event Log (100% English)
// ---------------------------------------------------------------------------

export type GameEvent =
  | { type: "UNLOCKED"; group: string; id: string; name: string }
  | { type: "INFO"; message: string }
  | { type: "BLIND_STARTED"; blindName: string; targetScore: number; ante: number; round: number }
  | { type: "BLIND_SKIPPED"; blindName: string; tagId: string; tagName: string }
  | { type: "BOSS_REROLLED"; oldBoss: string; newBoss: string; cost: number }
  | { type: "HAND_EVALUATED"; handName: PokerHandName; displayName: string; level: number; baseChips: number; baseMult: number; scoringCardUids: string[] }
  | { type: "HAND_BLOCKED"; blindName: string; reason: string }
  | { type: "BOSS_TRIGGERED"; blindName: string; detail: string }
  | { type: "CARD_SCORED"; cardLabel: string; triggerIndex: number; chipsDelta: number; multDelta: number; multFactor: number; moneyDelta: number; note?: string }
  | { type: "CARD_HELD_TRIGGERED"; cardLabel: string; triggerIndex: number; multDelta: number; multFactor: number; moneyDelta: number; note?: string }
  | { type: "JOKER_TRIGGERED"; jokerName: string; phase: string; chipsDelta?: number; multDelta?: number; multFactor?: number; moneyDelta?: number; note?: string }
  | { type: "CONSUMABLE_SCORED"; name: string; multFactor: number }
  | { type: "PLASMA_BALANCED"; beforeChips: number; beforeMult: number; balanced: number }
  | { type: "HAND_SCORED"; chips: number; mult: number; handScore: number; roundScore: number; targetScore: number }
  | { type: "CARD_DESTROYED"; cardLabel: string; reason: string }
  | { type: "ROUND_WON"; blindName: string; roundScore: number; summary: CashOutSummary }
  | { type: "MR_BONES_SAVED"; roundScore: number; targetScore: number }
  | { type: "RUN_WON"; ante: number }
  | { type: "GAME_OVER"; reason: string; ante: number; round: number }
  | { type: "SHOP_ENTERED"; cards: number; packs: number; vouchers: number }
  | { type: "SHOP_REROLLED"; cost: number }
  | { type: "ITEM_BOUGHT"; label: string; cost: number }
  | { type: "ITEM_SOLD"; label: string; value: number }
  | { type: "CONSUMABLE_USED"; name: string; detail: string }
  | { type: "PACK_OPENED"; label: string; choose: number; total: number }
  | { type: "PACK_CLOSED"; skipped: boolean }
  | { type: "LEVEL_UP"; handName: PokerHandName; newLevel: number };

export interface StepResult {
  state: RunState;
  events: GameEvent[];
}

export interface ReplayFile {
  version: 1;
  config: RunConfig;
  actions: Action[];
}

export interface SaveFile {
  version: 2;
  actions: Action[];
  state: RunState;
}
