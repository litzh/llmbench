// Poker Rogue pricing, sell value, interest, and Ante blind score scaling formulas (All 8 Stakes)

import { getGameData } from "../data/loader.ts";
import type { DeckId, Edition, RunState, StakeId } from "./types.ts";

export function editionExtraCost(edition: Edition): number {
  switch (edition) {
    case "Foil":
      return 2;
    case "Holographic":
      return 3;
    case "Polychrome":
      return 5;
    case "Negative":
      return 5;
    default:
      return 0;
  }
}

export function getDiscountPercent(vouchers: readonly string[]): number {
  if (vouchers.includes("v_liquidation")) return 0.5;
  if (vouchers.includes("v_clearance_sale")) return 0.75;
  return 1.0;
}

/** Round half down (e.g. 8.5 -> 8, 8.51 -> 9) per Poker Rogue shop formula */
export function roundHalfDown(value: number): number {
  const floor = Math.floor(value);
  return value - floor <= 0.5 + 1e-12 ? floor : floor + 1;
}

export function calcBuyCost(opts: {
  baseCost: number;
  edition?: Edition;
  inflationCount?: number;
  discountPercent: number;
  isRental?: boolean;
  isAstronomerFree?: boolean;
  isFreeByCoupon?: boolean;
  isVoucher?: boolean;
}): number {
  if (opts.isFreeByCoupon && !opts.isVoucher) return 0;
  if (opts.isAstronomerFree) return 0;
  if (opts.isRental) return 1;
  const raw =
    (opts.baseCost + editionExtraCost(opts.edition ?? "Base") + (opts.inflationCount ?? 0)) *
    opts.discountPercent;
  return Math.max(1, roundHalfDown(raw));
}

export function calcSellValue(opts: {
  baseCost: number;
  edition?: Edition;
  inflationCount?: number;
  discountPercent: number;
  isRental?: boolean;
  extraSellValue?: number;
}): number {
  const currentBuy = calcBuyCost({
    baseCost: opts.baseCost,
    edition: opts.edition,
    inflationCount: opts.inflationCount,
    discountPercent: opts.discountPercent,
    isRental: opts.isRental,
  });
  return Math.max(1, Math.floor(currentBuy / 2)) + (opts.extraSellValue ?? 0);
}

/** Interest earned at Cash Out: $1 per $5 held up to cap ($5 default, $10 Seed Money, $20 Money Tree) */
export function calcInterest(state: RunState): number {
  if (state.config.deckId === "b_green") return 0;
  if (state.challengeRules?.noInterest) return 0;
  if (state.money < 5) return 0;
  const units = Math.min(Math.floor(state.money / 5), state.interestCap);
  const extraPerUnit = state.jokers.filter((j) => j.id === "j_to_the_moon" && !j.debuffed).length;
  return units * (1 + extraPerUnit);
}

/** Minimum allowed money (default $0, -$20 per Credit Card) */
export function getDebtLimit(state: RunState): number {
  const creditCards = state.jokers.filter((j) => j.id === "j_credit_card" && !j.debuffed).length;
  return -20 * creditCards;
}

/** Exact base Ante chip requirement from data/ante_scaling.json (All 8 Stakes, Ante -1..39 + Endless) */
export function getBaseAnteChips(ante: number, stakeId: StakeId): number {
  const data = getGameData();
  const row = data.anteScaling.base_values_by_ante.find((r) => r.ante === ante);

  const tier: "white" | "green" | "purple" =
    stakeId === "stake_white" || stakeId === "stake_red"
      ? "white"
      : stakeId === "stake_green" || stakeId === "stake_black" || stakeId === "stake_blue"
        ? "green"
        : "purple";

  if (row) {
    const val =
      tier === "white"
        ? row.white_red_black_blue_stake
        : tier === "green"
          ? row.green_stake
          : row.purple_orange_gold_stake;
    return val === null ? Number.NaN : val;
  }

  if (ante <= 0) return 100;
  if (ante >= 39) return Number.NaN;

  // Endless formula for Ante >= 9 rounded to 2 significant digits
  const ante8 = getBaseAnteChips(8, stakeId);
  const k = ante - 8;
  const raw = ante8 * Math.pow(1.6 + Math.pow(0.75 * k, 1 + 0.2 * k), k);
  if (!Number.isFinite(raw)) return Number.NaN;
  const digits = Math.floor(Math.log10(raw));
  const scale = Math.pow(10, digits - 1);
  return Math.round(raw / scale) * scale;
}

export function calcBlindTargetScore(
  ante: number,
  stakeId: StakeId,
  deckId: DeckId,
  blindMultiplier: number,
): number {
  const base = getBaseAnteChips(ante, stakeId);
  const deckMult = deckId === "b_plasma" ? 2 : 1;
  return Math.floor(base * blindMultiplier * deckMult);
}
