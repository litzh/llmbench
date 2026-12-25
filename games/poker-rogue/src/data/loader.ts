// Static data loader: single source of truth from data/*.json

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import type { PokerHandName } from "../core/types.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = resolve(__dirname, "../../data");

function loadJson<T>(filename: string): T {
  const fullPath = resolve(DATA_DIR, filename);
  return JSON.parse(readFileSync(fullPath, "utf-8")) as T;
}

export interface PokerHandDef {
  priority: number;
  name_en: PokerHandName;
  name_zh: string;
  secret: boolean;
  base_chips: number;
  base_mult: number;
  planet: string;
  level_chips: number;
  level_mult: number;
}

export interface JokerDef {
  unlocked_by_default: boolean;
  unlock_requirement: string;
  number: number;
  id: string;
  name_en: string;
  name_zh: string;
  rarity: "Common" | "Uncommon" | "Rare" | "Legendary";
  rarity_id: number;
  cost: number;
  sell_value: number;
  activation: string[];
  effect_en: string;
  config: Record<string, unknown>;
  compat: {
    blueprint_brainstorm: boolean;
    eternal: boolean;
    perishable: boolean;
    rental: boolean;
  };
}

export interface ConsumableDef {
  unlock: string;
  number: number;
  id: string;
  name_en: string;
  name_zh: string;
  type: "Tarot" | "Planet" | "Spectral";
  buy_price: number | null;
  sell_price: number | null;
  effect_en: string;
}

export interface BlindDef {
  number: number;
  id: string;
  name_en: string;
  name_zh: string;
  type: "Standard" | "Boss" | "Showdown";
  min_ante: number;
  score_multiplier: number;
  reward: number;
  description_en: string;
  matador_compatible: boolean;
}

export interface AnteScalingData {
  base_values_by_ante: {
    ante: number;
    white_red_black_blue_stake: number | null;
    green_stake: number | null;
    purple_orange_gold_stake: number | null;
  }[];
}

export interface BoosterPackDef {
  category: "Arcana" | "Celestial" | "Standard" | "Buffoon" | "Spectral";
  size: "Normal" | "Jumbo" | "Mega";
  cost: number;
  cards_shown: number;
  choose: number;
  weight: number;
}

export interface TagDef {
  unlock_requirement: string;
  number: number;
  id: string;
  name_en: string;
  name_zh: string;
  min_ante: number;
  effect_en: string;
}

export interface VoucherDef {
  unlock_requirement: string;
  number: number;
  id: string;
  name_en: string;
  name_zh: string;
  tier: "Base" | "Upgraded";
  cost: number;
  effect_en: string;
  prerequisite: string | null;
  upgrades_to: string | null;
}

export interface DeckDef {
  unlock_requirement: string;
  number: number;
  id: string;
  name_en: string;
  name_zh: string;
  effect_en: string;
}

export interface GameData {
  pokerHands: PokerHandDef[];
  pokerHandsByName: Record<PokerHandName, PokerHandDef>;
  jokers: JokerDef[];
  jokersById: Record<string, JokerDef>;
  consumables: {
    tarot: ConsumableDef[];
    planet: ConsumableDef[];
    spectral: ConsumableDef[];
  };
  consumablesById: Record<string, ConsumableDef>;
  blinds: BlindDef[];
  blindsById: Record<string, BlindDef>;
  anteScaling: AnteScalingData;
  boosterPacks: BoosterPackDef[];
  tags: TagDef[];
  tagsById: Record<string, TagDef>;
  vouchers: VoucherDef[];
  vouchersById: Record<string, VoucherDef>;
  decks: DeckDef[];
  decksById: Record<string, DeckDef>;
}

let cached: GameData | null = null;

export function getGameData(): GameData {
  if (cached) return cached;

  const pokerHands = loadJson<PokerHandDef[]>("poker_hands.json");
  const pokerHandsByName = Object.fromEntries(
    pokerHands.map((h) => [h.name_en, h]),
  ) as Record<PokerHandName, PokerHandDef>;

  const jokers = loadJson<JokerDef[]>("jokers.json");
  const jokersById = Object.fromEntries(jokers.map((j) => [j.id, j]));

  const consumables = loadJson<{
    tarot: ConsumableDef[];
    planet: ConsumableDef[];
    spectral: ConsumableDef[];
  }>("consumables.json");
  const consumablesById = Object.fromEntries(
    [...consumables.tarot, ...consumables.planet, ...consumables.spectral].map((c) => [c.id, c]),
  );

  const blinds = loadJson<BlindDef[]>("blinds.json");
  const blindsById = Object.fromEntries(blinds.map((b) => [b.id, b]));

  const anteScaling = loadJson<AnteScalingData>("ante_scaling.json");
  const boosterPacks = loadJson<{ packs: BoosterPackDef[] }>("booster_packs.json").packs;

  const tags = loadJson<TagDef[]>("tags.json");
  const tagsById = Object.fromEntries(tags.map((t) => [t.id, t]));

  const vouchers = loadJson<VoucherDef[]>("vouchers.json");
  const vouchersById = Object.fromEntries(vouchers.map((v) => [v.id, v]));

  const decks = loadJson<DeckDef[]>("decks.json");
  const decksById = Object.fromEntries(decks.map((d) => [d.id, d]));

  cached = {
    pokerHands,
    pokerHandsByName,
    jokers,
    jokersById,
    consumables,
    consumablesById,
    blinds,
    blindsById,
    anteScaling,
    boosterPacks,
    tags,
    tagsById,
    vouchers,
    vouchersById,
    decks,
    decksById,
  };
  return cached;
}
