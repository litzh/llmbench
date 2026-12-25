import { createRun, replayRun, step } from "../core/engine.ts";
import { normalizeSeed } from "../core/rng.ts";
import {
  CHALLENGE_IDS, DECK_IDS, STAKE_IDS, type Action, type GameEvent, type ReplayFile, type RunConfig, type StepResult,
} from "../core/types.ts";
import { updateProgress } from "./progress.ts";
import { createTracker, type PlayerProfile, type Session } from "./types.ts";

export type StartOptions = Partial<Omit<RunConfig, "unlocks">> & { unlockAll?: boolean; trackSeeded?: boolean };

export function validateStart(options: StartOptions) {
  const { deckId, stakeId, challengeId, seed } = options;
  if (deckId !== undefined && !DECK_IDS.includes(deckId)) throw new Error("Unknown deck: " + deckId);
  if (stakeId !== undefined && !STAKE_IDS.includes(stakeId)) throw new Error("Unknown stake: " + stakeId);
  if (challengeId != null && !CHALLENGE_IDS.includes(challengeId)) throw new Error("Unknown challenge: " + challengeId);
  if (seed !== undefined && !normalizeSeed(seed)) throw new Error("Empty or invalid seed");
}

export function startSession(source: PlayerProfile, options: StartOptions = {}, events: GameEvent[] = []): Session {
  validateStart(options);
  const profile = structuredClone(source);
  const sandbox = options.unlockAll || (options.seed !== undefined && !options.trackSeeded) || profile.unlockAll;
  const { deckId = "b_red", stakeId = "stake_white", challengeId } = options;
  const unlocked = profile.unlocked;
  if (!sandbox) {
    if (challengeId) {
      if (!unlocked.challenges.includes(challengeId)) throw new Error("Locked challenge: " + challengeId);
    } else {
      if (!unlocked.decks.includes(deckId)) throw new Error("Locked deck: " + deckId);
      const highest = profile.deckProgress[deckId]?.highestUnlockedStake ?? "stake_white";
      if (STAKE_IDS.indexOf(stakeId) > STAKE_IDS.indexOf(highest)) throw new Error("Locked stake: " + stakeId);
    }
  }
  const { jokers, vouchers, tags } = unlocked;
  const state = createRun({
    ...options, unlocks: sandbox ? undefined : { jokers, vouchers, tags },
  });
  const tracker = createTracker();
  if (!sandbox) {
    profile.statistics.runsStarted++;
    updateProgress(profile, tracker, state, undefined, undefined, events);
  }
  return {
    profile,
    run: {
      version: 2, profileName: profile.name, profileRevision: profile.revision,
      state, actions: [], tracker, profileAtStart: sandbox ? null : structuredClone(profile),
    },
  };
}

export function isTracking(session: Session): boolean {
  return session.run.profileAtStart !== null && !session.run.actions.some(a => a.type.startsWith("CHEAT_"));
}

// Explicit continuation counts as a discovery once, independent of gameplay undo.
export function resume(session: Session, events: GameEvent[]) {
  const { run, profile } = session;
  if (run.tracker.resumed || run.state.phase === "GAME_OVER" || !isTracking(session)) return;
  run.tracker.resumed = true;
  updateProgress(profile, run.tracker, run.state, undefined, undefined, events);
}

export function advance(session: Session, action: Action): GameEvent[] {
  return commitTransition(session, action, step(session.run.state, action));
}

/** Accept a transition computed once by the environment's checked step. */
export function commitTransition(session: Session, action: Action, result: StepResult): GameEvent[] {
  const { run, profile } = session;
  const before = run.state;
  if (!result) throw new Error("Unknown action type");
  run.state = result.state;
  run.actions.push(action);
  if (isTracking(session)) updateProgress(profile, run.tracker, run.state, before, action, result.events);
  return result.events;
}

export function rewind(session: Session, count: number): number {
  if (!Number.isSafeInteger(count) || count < 1) throw new Error("Usage: undo [n]");
  const { run, profile } = session;
  const removed = Math.min(count, run.actions.length);
  if (!removed) return 0;
  const retained = run.actions.slice(0, -removed);
  const resumed = run.tracker.resumed;
  const restored = structuredClone(run.profileAtStart ?? profile);
  restored.revision = profile.revision;
  const rebuilt = {
    profile: restored,
    run: { ...run, state: createRun(run.state.config), tracker: createTracker(), actions: [] },
  };
  if (run.profileAtStart) rebuilt.run.tracker.maxJokers = rebuilt.run.state.jokers.length;
  if (resumed) resume(rebuilt, []);
  for (const action of retained) advance(rebuilt, action);
  Object.assign(session, rebuilt);
  return removed;
}

export function replaySession(profile: PlayerProfile, replay: ReplayFile): Session {
  const { state } = replayRun(replay);
  return {
    profile,
    run: {
      version: 2, profileName: profile.name, profileRevision: profile.revision,
      state, actions: [...replay.actions], tracker: createTracker(), profileAtStart: null,
    },
  };
}
