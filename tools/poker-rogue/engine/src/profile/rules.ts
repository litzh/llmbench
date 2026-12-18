import { getEffectiveHandSize } from "../core/engine.ts";
import { cardMatchesSuit, evaluatePokerHand } from "../core/hands.ts";
import { getHandEvalOptions } from "../core/jokers.ts";
import {
  CHALLENGE_IDS, DECK_IDS, STAKE_IDS,
  type Action, type DeckId, type GameEvent, type RunState, type StakeId, type Suit,
} from "../core/types.ts";
import { getGameData } from "../data/loader.ts";
import type { PlayerProfile, RunTracker } from "./types.ts";

// Share threshold definitions between the rules and the progress display.
type Threshold = [goal: number, count: (profile: PlayerProfile, tracker: RunTracker, state: RunState) => number];

function suitCount(suit: Suit): Threshold {
  // Deck composition uses the printed suit, even with Smeared Joker or Wild cards.
  return [30, (_p, _t, s) => s.fullDeck.filter(c => c.suit === suit && c.enhancement !== "Stone").length];
}

function collectionSize(profile: PlayerProfile): number {
  return Object.values(profile.discovered).reduce((sum, ids) => sum + new Set(ids).size, 0);
}

const thresholds: Record<string, Threshold> = {
  j_mr_bones: [5, p => p.statistics.runsLost],
  j_acrobat: [200, p => p.statistics.handsPlayed],
  j_sock_and_buskin: [300, p => p.statistics.faceCardsPlayed],
  j_swashbuckler: [20, p => p.statistics.jokersSold],
  j_burnt: [50, p => p.statistics.cardsSold],
  j_blueprint: [1, p => p.statistics.runsWon],
  j_oops: [10_000, p => p.records.bestHandScore],
  j_idol: [1_000_000, p => p.records.bestHandScore],
  j_stuntman: [100_000_000, p => p.records.bestHandScore],
  j_satellite: [400, p => p.records.mostMoney],
  j_ring_master: [4, p => p.records.highestAnte],
  j_flower_pot: [8, p => p.records.highestAnte],
  j_troubadour: [5, (_p, t) => t.oneHandWinStreak],
  j_smeared: [3, (_p, _t, s) => s.fullDeck.filter(c => c.enhancement === "Wild").length],
  j_glass: [5, (_p, _t, s) => s.fullDeck.filter(c => c.enhancement === "Glass").length],
  j_drivers_license: [16, (_p, _t, s) => s.fullDeck.filter(c => c.enhancement !== null).length],
  j_rough_gem: suitCount("Diamonds"),
  j_bloodstone: suitCount("Hearts"),
  j_arrowhead: suitCount("Spades"),
  j_onyx_agate: suitCount("Clubs"),
  j_bootstraps: [2, (_p, _t, s) => s.jokers.filter(j => j.edition === "Polychrome").length],
  j_cartomancer: [22, p => getGameData().consumables.tarot.filter(c => p.discovered.tarots.includes(c.id)).length],
  j_astronomer: [12, p => getGameData().consumables.planet.filter(c => p.discovered.planets.includes(c.id)).length],

  v_overstock_plus: [2500, p => p.statistics.moneySpentInShop],
  v_liquidation: [10, (_p, t) => t.vouchersRedeemed],
  v_glow_up: [5, (_p, _t, s) => s.jokers.filter(j => j.edition !== "Base").length],
  v_reroll_glut: [100, p => p.statistics.shopRerolls],
  v_omen_globe: [25, p => p.statistics.tarotPackUses],
  v_observatory: [25, p => p.statistics.celestialPlanetUses],
  v_nacho_tong: [2500, p => p.statistics.cardsPlayed],
  v_recyclomancy: [2500, p => p.statistics.cardsDiscarded],
  v_tarot_tycoon: [50, p => p.statistics.tarotsBought],
  v_planet_tycoon: [50, p => p.statistics.planetsBought],
  v_money_tree: [10, (_p, t) => t.maxInterestStreak],
  v_antimatter: [10, p => p.statistics.blankVouchersRedeemed],
  v_illusion: [20, p => p.statistics.playingCardsBought],
  v_petroglyph: [12, p => p.records.highestAnte],
  v_retcon: [25, p => new Set(p.discovered.blinds).size],

  b_blue: [20, collectionSize],
  b_yellow: [50, collectionSize],
  b_green: [75, collectionSize],
  b_black: [100, collectionSize],
};

export function unlockProgress(id: string, profile: PlayerProfile, tracker: RunTracker, state: RunState): string | null {
  if (!Object.hasOwn(thresholds, id)) return null;
  const [goal, count] = thresholds[id]!;
  return `${count(profile, tracker, state)} / ${goal}`;
}

function grant(ids: string[], id: string): void {
  if (!ids.includes(id)) ids.push(id);
}

const deckRewards: Partial<Record<DeckId, DeckId>> = {
  b_red: "b_magic", b_blue: "b_nebula", b_yellow: "b_ghost", b_green: "b_abandoned", b_black: "b_checkered",
};
const stakeRewards: Partial<Record<StakeId, DeckId>> = {
  stake_red: "b_zodiac", stake_green: "b_painted", stake_black: "b_anaglyph",
  stake_blue: "b_plasma", stake_orange: "b_erratic",
};

function unlockDecksAndChallenges(profile: PlayerProfile): void {
  let decksWon = 0;
  let bestWin = -1;
  for (const id of DECK_IDS) {
    const progress = profile.deckProgress[id];
    if (!progress) continue;
    const highestWin = STAKE_IDS.findLastIndex(stake => (progress.wins[stake] ?? 0) > 0);
    if (highestWin < 0) continue;
    decksWon++;
    bestWin = Math.max(bestWin, highestWin);
    const next = Math.min(highestWin + 1, STAKE_IDS.length - 1);
    if (STAKE_IDS.indexOf(progress.highestUnlockedStake) < next) progress.highestUnlockedStake = STAKE_IDS[next]!;
    const reward = deckRewards[id];
    if (reward) grant(profile.unlocked.decks, reward);
  }
  for (const stake of STAKE_IDS.slice(0, bestWin + 1)) {
    const reward = stakeRewards[stake];
    if (reward) grant(profile.unlocked.decks, reward);
  }
  if (decksWon >= 5) {
    const completed = CHALLENGE_IDS.filter(id => profile.completedChallenges.includes(id)).length;
    for (const id of CHALLENGE_IDS.slice(0, 5 + completed)) grant(profile.unlocked.challenges, id);
  }
}

function checkPlayedCards(
  jokers: string[], tracker: RunTracker, before: RunState, action: Action, events: GameEvent[],
): void {
  const round = before.roundState;
  if (!round || (action.type !== "PLAY_HAND" && action.type !== "DISCARD")) return;
  const cards = action.indices.map(i => round.hand[i]!);
  const options = getHandEvalOptions(before);
  if (action.type === "DISCARD") {
    if (cards.length === 5 && cards.every(c => c.rank === "J" && c.enhancement !== "Stone")) grant(jokers, "j_hit_the_road");
    if (evaluatePokerHand(cards, options).displayName === "Royal Flush") grant(jokers, "j_brainstorm");
    return;
  }
  if (cards.length === 5 && cards.every(c => c.enhancement === "Gold")) grant(jokers, "j_ticket");
  if (cards.filter(c => c.rank === "7" && cardMatchesSuit(c, "Clubs", options.smeared)).length >= 4) {
    grant(jokers, "j_seeing_double");
  }
  const hearts = before.fullDeck.filter(c => c.suit === "Hearts" && c.enhancement !== "Stone");
  if (hearts.length && hearts.every(c => tracker.heartsPlayedThisRound.includes(c.uid))) grant(jokers, "j_shoot_the_moon");
  if (round.blind.slot === 2 && events.some(e => e.type === "ROUND_WON")) {
    if (round.handsPlayedThisRound === 0 && round.discardsUsedThisRound === 0) grant(jokers, "j_matador");
    if (events.some(e => e.type === "HAND_EVALUATED" && e.handName === "High Card")) grant(jokers, "j_hanging_chad");
  }
}

/** Called after updating statistics, wins, discoveries and the per-run tracker. */
export function applyUnlocks(
  profile: PlayerProfile, tracker: RunTracker, state: RunState,
  before?: RunState, action?: Action, events: GameEvent[] = [],
): void {
  const { jokers, tags, vouchers, decks } = profile.unlocked;
  for (const [id, [goal, count]] of Object.entries(thresholds)) {
    const ids = id.startsWith("j_") ? jokers : id.startsWith("v_") ? vouchers : decks;
    if (!ids.includes(id) && count(profile, tracker, state) >= goal) ids.push(id);
  }
  if (tracker.resumed) grant(jokers, "j_throwback");
  if (state.fullDeck.some(c => c.enhancement === "Gold" && c.seal === "Gold")) grant(jokers, "j_certificate");
  if (getEffectiveHandSize(state) <= 5) grant(vouchers, "v_palette");
  if (before && action) checkPlayedCards(jokers, tracker, before, action, events);

  if (events.some(e => e.type === "RUN_WON")) {
    if (state.round <= 18) grant(jokers, "j_wee");
    if (state.round <= 12) grant(jokers, "j_merry_andy");
    if (tracker.maxJokers <= 4) grant(jokers, "j_invisible");
    // Only the primary hand type counts here. A Full House does not count as playing a Pair.
    const hands = state.handLevels;
    if (!hands.Pair.playedCount) grant(jokers, "j_duo");
    if (!hands["Three of a Kind"].playedCount) grant(jokers, "j_trio");
    if (!hands["Four of a Kind"].playedCount) grant(jokers, "j_family");
    if (!hands.Straight.playedCount) grant(jokers, "j_order");
    if (!hands.Flush.playedCount) grant(jokers, "j_tribe");
  }

  const { discovered } = profile;
  const data = getGameData();
  for (const id of discovered.jokers) {
    if (data.jokersById[id]?.rarity === "Legendary") grant(jokers, id);
  }
  if (discovered.jokers.includes("j_blueprint")) grant(tags, "tag_rare");
  if (discovered.editions.includes("Negative")) grant(tags, "tag_negative");
  if (discovered.editions.includes("Foil")) grant(tags, "tag_foil");
  if (discovered.editions.includes("Holographic")) grant(tags, "tag_holo");
  if (discovered.editions.includes("Polychrome")) grant(tags, "tag_polychrome");
  unlockDecksAndChallenges(profile);
}
