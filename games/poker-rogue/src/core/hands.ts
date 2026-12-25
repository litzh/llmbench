// Poker Rogue Poker Hand Evaluator
// Supports all 12 hands (incl. 3 secret hands), Royal Flush alias, Contains matrix,
// Stone/Wild cards (incl. debuffed Wild fallback), and Four Fingers / Shortcut / Smeared / Splash.

import type { PlayingCard, PokerHandName, Rank, Suit } from "./types.ts";

export interface HandEvalOptions {
  fourFingers: boolean;
  shortcut: boolean;
  smeared: boolean;
  splash: boolean;
  pareidolia?: boolean;
}

export interface HandEvaluation {
  handName: PokerHandName;
  displayName: string; // "Royal Flush" when 10-J-Q-K-A Straight Flush
  scoringCards: PlayingCard[]; // Preserves player's left-to-right played order
  contains: Set<PokerHandName>;
}

const RANK_ORDER: Record<Rank, number> = {
  "2": 2,
  "3": 3,
  "4": 4,
  "5": 5,
  "6": 6,
  "7": 7,
  "8": 8,
  "9": 9,
  "10": 10,
  J: 11,
  Q: 12,
  K: 13,
  A: 14,
};

export function rankNumericValue(rank: Rank): number {
  return RANK_ORDER[rank];
}

export function cardBaseChips(card: PlayingCard): number {
  if (card.enhancement === "Stone") return 50;
  if (card.rank === "A") return 11;
  if (card.rank === "K" || card.rank === "Q" || card.rank === "J") return 10;
  return Number(card.rank);
}

export function isFaceCard(card: PlayingCard, pareidolia: boolean): boolean {
  if (pareidolia) return true;
  if (card.enhancement === "Stone") return false;
  return card.rank === "J" || card.rank === "Q" || card.rank === "K";
}

export function isEvenRank(card: PlayingCard): boolean {
  if (card.enhancement === "Stone") return false;
  return card.rank === "2" || card.rank === "4" || card.rank === "6" || card.rank === "8" || card.rank === "10";
}

export function isOddRank(card: PlayingCard): boolean {
  if (card.enhancement === "Stone") return false;
  return card.rank === "A" || card.rank === "3" || card.rank === "5" || card.rank === "7" || card.rank === "9";
}

/** Check if a playing card matches a target suit under Wild & Smeared rules */
export function cardMatchesSuit(card: PlayingCard, suit: Suit, smeared: boolean): boolean {
  if (card.enhancement === "Stone") return false;
  // Wild cards revert to base suit when debuffed
  if (card.enhancement === "Wild" && !card.debuffed) return true;
  if (card.suit === suit) return true;
  if (smeared) {
    if ((card.suit === "Hearts" || card.suit === "Diamonds") && (suit === "Hearts" || suit === "Diamonds")) {
      return true;
    }
    if ((card.suit === "Spades" || card.suit === "Clubs") && (suit === "Spades" || suit === "Clubs")) {
      return true;
    }
  }
  return false;
}

/** Find cards forming a Flush (returns matching cards if >= reqLen, else null) */
function findFlush(cards: PlayingCard[], reqLen: number, smeared: boolean): PlayingCard[] | null {
  const nonStone = cards.filter((c) => c.enhancement !== "Stone");
  const candidateSuits: Suit[] = smeared ? ["Spades", "Hearts"] : ["Spades", "Hearts", "Clubs", "Diamonds"];
  let best: PlayingCard[] | null = null;
  for (const s of candidateSuits) {
    const matched = nonStone.filter((c) => cardMatchesSuit(c, s, smeared));
    if (matched.length >= reqLen) {
      if (!best || matched.length > best.length) {
        best = matched;
      }
    }
  }
  return best;
}

/**
 * Find cards forming a Straight (supports Four Fingers reqLen=4, Shortcut maxGap=2,
 * Ace high=14 or low=1 without wrap-around, and includes duplicate ranks within the straight).
 */
function findStraight(cards: PlayingCard[], reqLen: number, shortcut: boolean): PlayingCard[] | null {
  const nonStone = cards.filter((c) => c.enhancement !== "Stone");
  if (nonStone.length < reqLen) return null;

  const maxStep = shortcut ? 2 : 1;

  // Try Ace as high (14) first, then Ace as low (1)
  for (const aceVal of [14, 1]) {
    const byVal = new Map<number, PlayingCard[]>();
    for (const c of nonStone) {
      const v = c.rank === "A" ? aceVal : RANK_ORDER[c.rank];
      const list = byVal.get(v) ?? [];
      list.push(c);
      byVal.set(v, list);
    }

    const uniqueVals = [...byVal.keys()].sort((a, b) => b - a);
    if (uniqueVals.length < reqLen) continue;

    // Find longest descending chain with adjacent diffs in [1, maxStep]
    let bestChain: number[] = [];
    let curChain: number[] = [uniqueVals[0]!];
    for (let i = 1; i < uniqueVals.length; i++) {
      const prev = uniqueVals[i - 1]!;
      const cur = uniqueVals[i]!;
      if (prev - cur >= 1 && prev - cur <= maxStep) {
        curChain.push(cur);
      } else {
        if (curChain.length > bestChain.length) bestChain = curChain;
        curChain = [cur];
      }
    }
    if (curChain.length > bestChain.length) bestChain = curChain;

    if (bestChain.length >= reqLen) {
      const valSet = new Set(bestChain);
      return nonStone.filter((c) => {
        const v = c.rank === "A" ? aceVal : RANK_ORDER[c.rank];
        return valSet.has(v);
      });
    }
  }
  return null;
}

function isRoyalStraightFlush(straightCards: PlayingCard[]): boolean {
  // All cards in the straight must be >= 10 (10, J, Q, K, A; Ace counts as 14)
  return straightCards.every((c) => RANK_ORDER[c.rank] >= 10);
}

export function evaluatePokerHand(played: PlayingCard[], opts: HandEvalOptions): HandEvaluation {
  if (played.length === 0) {
    throw new Error("Cannot evaluate empty hand");
  }

  const reqFlushStraight = opts.fourFingers ? 4 : 5;
  const nonStone = played.filter((c) => c.enhancement !== "Stone");

  // Group non-stone cards by rank
  const rankGroupsMap = new Map<Rank, PlayingCard[]>();
  for (const c of nonStone) {
    const list = rankGroupsMap.get(c.rank) ?? [];
    list.push(c);
    rankGroupsMap.set(c.rank, list);
  }
  // Sort rank groups by count desc, then rank value desc
  const rankGroups = [...rankGroupsMap.entries()].sort((a, b) => {
    if (b[1].length !== a[1].length) return b[1].length - a[1].length;
    return RANK_ORDER[b[0]] - RANK_ORDER[a[0]];
  });

  const flushCards = findFlush(played, reqFlushStraight, opts.smeared);
  const straightCards = findStraight(played, reqFlushStraight, opts.shortcut);

  const maxOfKind = rankGroups[0]?.[1].length ?? 0;
  const secondOfKind = rankGroups[1]?.[1].length ?? 0;

  const hasFive = maxOfKind >= 5;
  const hasFour = maxOfKind >= 4;
  const hasThree = maxOfKind >= 3;
  const hasPair = maxOfKind >= 2;
  // Distinct rank requirement per Poker Rogue rules!
  const hasTwoPair = maxOfKind >= 2 && secondOfKind >= 2;
  const hasFullHouse = maxOfKind >= 3 && secondOfKind >= 2;
  const hasFlush = flushCards !== null;
  const hasStraight = straightCards !== null;
  const hasStraightFlush = hasFlush && hasStraight;
  const hasFlushHouse = hasFlush && hasFullHouse;
  const hasFlushFive = hasFlush && hasFive;

  // Build exact `contains` set
  const contains = new Set<PokerHandName>(["High Card"]);
  if (hasPair) contains.add("Pair");
  if (hasTwoPair) contains.add("Two Pair");
  if (hasThree) contains.add("Three of a Kind");
  if (hasStraight) contains.add("Straight");
  if (hasFlush) contains.add("Flush");
  if (hasFullHouse) contains.add("Full House");
  if (hasFour) contains.add("Four of a Kind");
  if (hasStraightFlush) contains.add("Straight Flush");
  if (hasFive) contains.add("Five of a Kind");
  if (hasFlushHouse) contains.add("Flush House");
  if (hasFlushFive) contains.add("Flush Five");

  // Pick highest priority hand & its core scoring cards
  let handName: PokerHandName = "High Card";
  let displayName: string = "High Card";
  let coreScoringSet = new Set<string>();

  if (hasFlushFive) {
    handName = "Flush Five";
    displayName = "Flush Five";
    for (const c of rankGroups[0]![1]) coreScoringSet.add(c.uid);
  } else if (hasFlushHouse) {
    handName = "Flush House";
    displayName = "Flush House";
    for (const c of [...rankGroups[0]![1], ...rankGroups[1]![1]]) coreScoringSet.add(c.uid);
  } else if (hasFive) {
    handName = "Five of a Kind";
    displayName = "Five of a Kind";
    for (const c of rankGroups[0]![1]) coreScoringSet.add(c.uid);
  } else if (hasStraightFlush) {
    handName = "Straight Flush";
    displayName = isRoyalStraightFlush(straightCards!) ? "Royal Flush" : "Straight Flush";
    // Union of straight cards & flush cards (matters with Four Fingers!)
    for (const c of [...straightCards!, ...flushCards!]) coreScoringSet.add(c.uid);
  } else if (hasFour) {
    handName = "Four of a Kind";
    displayName = "Four of a Kind";
    for (const c of rankGroups[0]![1]) coreScoringSet.add(c.uid);
  } else if (hasFullHouse) {
    handName = "Full House";
    displayName = "Full House";
    for (const c of [...rankGroups[0]![1], ...rankGroups[1]![1]]) coreScoringSet.add(c.uid);
  } else if (hasFlush) {
    handName = "Flush";
    displayName = "Flush";
    for (const c of flushCards!) coreScoringSet.add(c.uid);
  } else if (hasStraight) {
    handName = "Straight";
    displayName = "Straight";
    for (const c of straightCards!) coreScoringSet.add(c.uid);
  } else if (hasThree) {
    handName = "Three of a Kind";
    displayName = "Three of a Kind";
    for (const c of rankGroups[0]![1]) coreScoringSet.add(c.uid);
  } else if (hasTwoPair) {
    handName = "Two Pair";
    displayName = "Two Pair";
    for (const c of [...rankGroups[0]![1], ...rankGroups[1]![1]]) coreScoringSet.add(c.uid);
  } else if (hasPair) {
    handName = "Pair";
    displayName = "Pair";
    for (const c of rankGroups[0]![1]) coreScoringSet.add(c.uid);
  } else {
    handName = "High Card";
    displayName = "High Card";
    if (nonStone.length > 0) {
      let highest = nonStone[0]!;
      for (const c of nonStone) {
        if (RANK_ORDER[c.rank] > RANK_ORDER[highest.rank]) {
          highest = c;
        }
      }
      coreScoringSet.add(highest.uid);
    }
  }

  // Always include Stone cards and (if Splash) all played cards, preserving played left-to-right order
  const scoringCards = played.filter(
    (c) => opts.splash || c.enhancement === "Stone" || coreScoringSet.has(c.uid),
  );

  return {
    handName,
    displayName,
    scoringCards,
    contains,
  };
}

/** Sort cards in hand by Rank (A..2, tie-break Spades > Hearts > Clubs > Diamonds) or by Suit */
const SUIT_SORT_ORDER: Record<Suit, number> = {
  Spades: 0,
  Hearts: 1,
  Clubs: 2,
  Diamonds: 3,
};

export function sortPlayingCards(cards: PlayingCard[], mode: "rank" | "suit"): PlayingCard[] {
  return [...cards].sort((a, b) => {
    // Stone cards sort to the right
    if (a.enhancement === "Stone" && b.enhancement !== "Stone") return 1;
    if (b.enhancement === "Stone" && a.enhancement !== "Stone") return -1;
    if (mode === "rank") {
      if (RANK_ORDER[b.rank] !== RANK_ORDER[a.rank]) {
        return RANK_ORDER[b.rank] - RANK_ORDER[a.rank];
      }
      return SUIT_SORT_ORDER[a.suit] - SUIT_SORT_ORDER[b.suit];
    } else {
      if (SUIT_SORT_ORDER[a.suit] !== SUIT_SORT_ORDER[b.suit]) {
        return SUIT_SORT_ORDER[a.suit] - SUIT_SORT_ORDER[b.suit];
      }
      return RANK_ORDER[b.rank] - RANK_ORDER[a.rank];
    }
  });
}
