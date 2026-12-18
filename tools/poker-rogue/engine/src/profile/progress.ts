import { CHALLENGES } from "../core/challenges.ts";
import { isFaceCard } from "../core/hands.ts";
import { hasActiveJoker } from "../core/jokers.ts";
import type { Action, GameEvent, RunState } from "../core/types.ts";
import { getGameData } from "../data/loader.ts";
import { applyUnlocks } from "./rules.ts";
import type { PlayerProfile, RunTracker, UnlockGroup } from "./types.ts";

function add(list: string[], id: string) {
  if (!list.includes(id)) list.push(id);
}

// Record what was actually acquired or used, never every item shown by a shop or pack.
function discover(profile: PlayerProfile, state: RunState) {
  const found = profile.discovered;
  for (const joker of state.jokers) add(found.jokers, joker.id);
  for (const item of state.consumables) discoverConsumable(profile, item.id);
  for (const id of state.vouchers) add(found.vouchers, id);
  for (const card of state.fullDeck) {
    if (card.enhancement) add(found.enhancements, card.enhancement);
    if (card.seal) add(found.seals, card.seal);
  }
  for (const item of [...state.jokers, ...state.consumables, ...state.fullDeck]) {
    if (item.edition !== "Base") add(found.editions, item.edition);
  }
}

function discoverConsumable(profile: PlayerProfile, id: string) {
  const kind = getGameData().consumablesById[id]!.type;
  const group = kind === "Tarot" ? "tarots" : kind === "Planet" ? "planets" : "spectrals";
  add(profile.discovered[group], id);
}

function observeAction(
  profile: PlayerProfile, tracker: RunTracker, before: RunState, action: Action,
) {
  const stats = profile.statistics;
  switch (action.type) {
    case "SELECT_BLIND":
      tracker.heartsPlayedThisRound = [];
      break;
    case "PLAY_HAND": {
      const cards = action.indices.map((i) => before.roundState!.hand[i]!);
      stats.handsPlayed++;
      stats.cardsPlayed += cards.length;
      const pareidolia = hasActiveJoker(before, "j_pareidolia");
      stats.faceCardsPlayed += cards.filter(c => isFaceCard(c, pareidolia)).length;
      for (const c of cards) {
        if (c.suit === "Hearts" && c.enhancement !== "Stone") add(tracker.heartsPlayedThisRound, c.uid);
      }
      break;
    }
    case "DISCARD":
      stats.cardsDiscarded += action.indices.length;
      break;
    case "BUY_SHOP_CARD": {
      const kind = before.shop!.cards[action.index]!.kind;
      if (kind === "Tarot") stats.tarotsBought++;
      if (kind === "Planet") stats.planetsBought++;
      if (kind === "PlayingCard") stats.playingCardsBought++;
      break;
    }
    case "BUY_VOUCHER":
      tracker.vouchersRedeemed++;
      if (before.shop!.vouchers[action.index]!.id === "v_blank") stats.blankVouchersRedeemed++;
      break;
    case "PICK_PACK_CHOICE": {
      const pack = before.boosterPack!;
      const choice = pack.choices[action.index]!;
      if (choice.kind === "Tarot") stats.tarotPackUses++;
      if (choice.kind === "Planet" && pack.category === "Celestial") stats.celestialPlanetUses++;
      if (choice.kind !== "PlayingCard" && choice.kind !== "Joker") discoverConsumable(profile, choice.itemId);
      break;
    }
    case "USE_CONSUMABLE":
      discoverConsumable(profile, before.consumables[action.index]!.id);
      break;
    case "SELL_JOKER":
      stats.jokersSold++;
      stats.cardsSold++;
      break;
    case "SELL_CONSUMABLE":
      stats.cardsSold++;
      break;
  }
}

function observeEvents(
  profile: PlayerProfile, tracker: RunTracker, before: RunState, state: RunState, events: GameEvent[],
) {
  const { statistics: stats, records, discovered } = profile;
  for (const event of events) {
    switch (event.type) {
      case "BLIND_STARTED":
        add(discovered.blinds, state.roundState!.blind.id);
        break;
      case "BLIND_SKIPPED":
        add(discovered.tags, event.tagId);
        break;
      case "PACK_OPENED":
        if (state.boosterPack) add(discovered.boosters, state.boosterPack.category + ":" + state.boosterPack.size);
        break;
      case "ITEM_BOUGHT":
        stats.moneySpentInShop += event.cost;
        break;
      case "SHOP_REROLLED":
        stats.moneySpentInShop += event.cost;
        stats.shopRerolls++;
        break;
      case "HAND_SCORED":
        records.bestHandScore = Math.max(records.bestHandScore, event.handScore);
        break;
      case "ROUND_WON": {
        stats.roundsWon++;
        tracker.oneHandWinStreak = before.roundState!.handsPlayedThisRound === 0 ? tracker.oneHandWinStreak + 1 : 0;
        const bonus = state.jokers.filter(j => j.id === "j_to_the_moon" && !j.debuffed).length;
        const fullInterest = state.interestCap * (1 + bonus);
        tracker.maxInterestStreak = fullInterest > 0 && event.summary.interestReward === fullInterest
          ? tracker.maxInterestStreak + 1 : 0;
        break;
      }
      case "RUN_WON": {
        stats.runsWon++;
        const { deckId, challengeId, stakeId } = state.config;
        if (challengeId) {
          add(profile.completedChallenges, challengeId);
        } else {
          const deck = profile.deckProgress[deckId] ??= { highestUnlockedStake: "stake_white", wins: {} };
          deck.wins[stakeId] = (deck.wins[stakeId] ?? 0) + 1;
        }
        break;
      }
      case "GAME_OVER":
        if (!state.endless) stats.runsLost++;
        break;
    }
  }
}

export function unlockName(id: string): string {
  const data = getGameData();
  return data.jokersById[id]?.name_en ?? data.decksById[id]?.name_en ??
    data.vouchersById[id]?.name_en ?? data.tagsById[id]?.name_en ??
    Object.values(CHALLENGES).find(c => c.id === id)?.name ?? id;
}

// Called only for a successful, tracked transition. No disk access, clock or randomness.
export function updateProgress(
  profile: PlayerProfile, tracker: RunTracker, state: RunState,
  before?: RunState, action?: Action, events: GameEvent[] = [],
): void {
  if (before && action) {
    observeAction(profile, tracker, before, action);
    observeEvents(profile, tracker, before, state, events);
  }
  discover(profile, state);
  tracker.maxJokers = Math.max(tracker.maxJokers, state.jokers.length);
  const records = profile.records;
  records.highestAnte = Math.max(records.highestAnte, state.ante);
  records.highestRound = Math.max(records.highestRound, state.round);
  records.mostMoney = Math.max(records.mostMoney, state.money);
  const previous = structuredClone(profile.unlocked);
  const deck = state.config.deckId;
  const oldStake = profile.deckProgress[deck]?.highestUnlockedStake ?? "stake_white";
  applyUnlocks(profile, tracker, state, before, action, events);
  for (const group of Object.keys(previous) as UnlockGroup[]) {
    for (const id of profile.unlocked[group]) {
      if (!previous[group].includes(id)) events.push({ type: "UNLOCKED", group, id, name: unlockName(id) });
    }
  }
  const stake = profile.deckProgress[deck]?.highestUnlockedStake;
  if (stake && stake !== oldStake) events.push({ type: "UNLOCKED", group: "stakes", id: stake, name: unlockName(deck) + " / " + stake });
}
