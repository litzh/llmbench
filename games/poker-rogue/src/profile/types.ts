import type { DeckId, SaveFile, StakeId } from "../core/types.ts";

export function createTracker() {
  return {
    maxJokers: 0, oneHandWinStreak: 0, maxInterestStreak: 0,
    heartsPlayedThisRound: [] as string[], vouchersRedeemed: 0, resumed: false,
  };
}

export type RunTracker = ReturnType<typeof createTracker>;

function emptyStatistics() {
  return {
    runsStarted: 0, runsWon: 0, runsLost: 0, roundsWon: 0, handsPlayed: 0,
    cardsPlayed: 0, cardsDiscarded: 0, faceCardsPlayed: 0,
    jokersSold: 0, cardsSold: 0, shopRerolls: 0, moneySpentInShop: 0,
    blankVouchersRedeemed: 0, tarotPackUses: 0, celestialPlanetUses: 0,
    tarotsBought: 0, planetsBought: 0, playingCardsBought: 0,
  };
}

export type UnlockGroup = "jokers" | "vouchers" | "decks" | "tags" | "challenges";
export type DiscoveryGroup = "jokers" | "tarots" | "planets" | "spectrals" | "vouchers" |
  "editions" | "blinds" | "tags" | "enhancements" | "seals" | "boosters";

export interface PlayerProfile {
  version: 1;
  name: string;
  revision: number;
  unlockAll: boolean;
  unlocked: Record<UnlockGroup, string[]>;
  discovered: Record<DiscoveryGroup, string[]>;
  statistics: ReturnType<typeof emptyStatistics>;
  records: { bestHandScore: number; highestAnte: number; highestRound: number; mostMoney: number };
  deckProgress: Partial<Record<DeckId, {
    highestUnlockedStake: StakeId;
    wins: Partial<Record<StakeId, number>>;
  }>>;
  completedChallenges: string[];
}

export function createProfile(name = "default"): PlayerProfile {
  return {
    version: 1, name, revision: 0, unlockAll: false,
    unlocked: { jokers: [], vouchers: [], decks: ["b_red"], tags: [], challenges: [] },
    discovered: {
      jokers: [], tarots: [], planets: [], spectrals: [], vouchers: [],
      editions: [], blinds: [], tags: [], enhancements: [], seals: [], boosters: [],
    },
    statistics: emptyStatistics(),
    records: { bestHandScore: 0, highestAnte: 0, highestRound: 0, mostMoney: 0 },
    deckProgress: {},
    completedChallenges: [],
  };
}

export interface SavedRun extends SaveFile {
  profileName: string;
  profileRevision: number;
  // The baseline includes the initial deal. Undo replays only retained actions.
  profileAtStart: PlayerProfile | null;
  tracker: RunTracker;
}

export interface Session {
  profile: PlayerProfile;
  run: SavedRun;
}
