import { previewHand } from "../core/engine.ts";
import type { Action } from "../core/types.ts";
import { commitTransition, startSession } from "../profile/session.ts";
import type { PlayerProfile, Session } from "../profile/types.ts";
import { checkSelection, checkedStep, legalActions } from "./actions.ts";
import { catalog } from "./catalog.ts";
import { defaults, METHODS, parseConfig, PROTOCOL } from "./config.ts";
import { fields, GameError, object, requireParam } from "./errors.ts";
import { observe, visibleEvents } from "./observation.ts";
import { resample } from "./sample.ts";
import { initialStats, outcome, record } from "./stats.ts";
import { initialProfile, loadEpisode, saveEpisode, type Episode } from "./storage.ts";

export { GameError } from "./errors.ts";
export type { Config } from "./config.ts";

function status(ep: Episode) {
  return outcome(ep.session.run.state, ep.config, ep.stats);
}

function observation(ep: Episode) {
  return observe(ep.session.run.state, ep.config.observation, status(ep));
}

function statistics(ep: Episode) {
  const { ante, round, config } = ep.session.run.state;
  const result = status(ep);
  const seed = ep.config.observation === "player" && !result.terminal ? null : config.seed;
  return { seed, ante, round, ...ep.stats, ...result };
}

function active(ep: Episode) {
  if (status(ep).terminal) throw new GameError("TERMINAL", "Episode is over; reset or restore before acting");
}

function preview(ep: Episode, indices: unknown) {
  active(ep);
  const state = ep.session.run.state;
  const selection = checkSelection(state, indices);
  const p = previewHand(state, selection, ep.config.observation !== "player");
  if (p.hidden) return { hidden: true };
  const { handName, displayName, contains, scoringCards } = p.evaluation;
  const scoringIndices = scoringCards.map(c => state.roundState!.hand.findIndex(h => h.uid === c.uid));
  return { hidden: false, handName, displayName, baseChips: p.baseChips, baseMult: p.baseMult,
    level: p.level, scoringIndices, contains: [...contains] };
}

function transition(ep: Episode, action: unknown) {
  active(ep);
  const before = ep.session.run.state;
  const result = checkedStep(before, action, ep.config.allowCheats, ep.config.observation === "player");
  // Do not mutate live progress until a full transition and optional save succeed.
  const { run, profile } = ep.session;
  const session: Session = {
    profile: run.profileAtStart ? structuredClone(profile) : profile,
    run: { ...run, actions: run.actions.slice(), tracker: structuredClone(run.tracker) },
  };
  const input = structuredClone(action) as Action;
  const events = commitTransition(session, input, result);
  const stats = { ...ep.stats };
  record(stats, before, input, events);
  const next = { ...ep, session, stats };
  return { next, events: structuredClone(visibleEvents(events, before, result.state, ep.config.observation)) };
}

function allowBranching(ep: Episode) {
  if (!ep.config.allowSimulation) throw new GameError("SIMULATION_DISABLED", "Set allowSimulation on reset");
}

function history(ep: Episode, params: Record<string, unknown>) {
  fields(params, ["offset", "limit"]);
  const { offset = 0, limit = 1000 } = params;
  requireParam(typeof offset === "number" && Number.isSafeInteger(offset) && offset >= 0, "Invalid offset");
  requireParam(typeof limit === "number" && Number.isInteger(limit) && limit >= 1 && limit <= 10000, "Invalid limit");
  const list = ep.session.run.actions;
  const hasMore = offset + limit < list.length;
  return { actions: structuredClone(list.slice(offset, offset + limit)), hasMore, nextOffset: hasMore ? offset + limit : null };
}

/** One instance owns one active episode. A new reset also invalidates previous snapshot handles. */
export class GameEnvironment {
  private current?: Episode;
  private profiles = new Map<string, PlayerProfile>();
  private snapshots = new Map<string, Episode>();
  private serial = 0;

  private install(ep: Episode, reset = false, autoSave = true) {
    if (ep.config.persist && autoSave) saveEpisode(ep, "autosave");
    if (reset) this.snapshots.clear();
    if (ep.config.unlocks === "progressive") this.profiles.set(ep.config.profile, ep.session.profile);
    this.current = ep;
  }

  private reset(params: Record<string, unknown>) {
    const config = parseConfig(params);
    const profile = initialProfile(config, this.profiles);
    let session: Session;
    try {
      session = startSession(profile, {
        deckId: config.deck, stakeId: config.stake, challengeId: config.challenge, seed: config.seed,
        unlockAll: config.unlocks === "all", trackSeeded: true,
      });
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("Locked ")) throw new GameError("LOCKED", error.message);
      throw error;
    }
    const ep = { config, session, stats: initialStats() };
    const result = observation(ep);
    this.install(ep, true);
    return result;
  }

  request(method: string, params: Record<string, unknown> = {}): unknown {
    requireParam(object(params), "params must be an object");
    if (!METHODS.some(m => method === m)) throw new GameError("UNKNOWN_METHOD", "Unknown method");
    switch (method) {
      case "hello":
        fields(params, []);
        return { protocolVersion: PROTOCOL, methods: [...METHODS], defaults: { ...defaults }, indexBase: 0 };
      case "close":
        fields(params, []);
        this.current = undefined;
        this.snapshots.clear();
        this.profiles.clear();
        return { closed: true };
      case "catalog": return catalog(params);
      case "reset": return this.reset(params);
      case "load": {
        fields(params, ["name"]);
        const ep = loadEpisode(params.name);
        let result;
        try {
          result = observation(ep);
        } catch {
          throw new GameError("INVALID_SAVE", "Cannot read the saved state");
        }
        this.install(ep, true, false);
        return result;
      }
    }
    const ep = this.current;
    if (!ep) throw new GameError("NOT_INITIALIZED", "Call reset or load first");
    const { run } = ep.session;
    const player = ep.config.observation === "player";
    switch (method) {
      case "observe": fields(params, []); return observation(ep);
      case "stats": fields(params, []); return statistics(ep);
      case "legal_actions": return legalActions(run.state, params, player, status(ep).terminal);
      case "history": return history(ep, params);
      case "validate": {
        fields(params, ["action"]);
        try {
          active(ep);
          checkedStep(run.state, params.action, ep.config.allowCheats, player);
          return { valid: true };
        } catch (error) {
          if (error instanceof GameError) return { valid: false, error: error.toJSON() };
          throw error;
        }
      }
      case "preview": {
        fields(params, ["indices", "hands"]);
        if ("hands" in params) {
          const { hands } = params;
          requireParam(!("indices" in params) && Array.isArray(hands) && hands.length > 0 && hands.length <= 1000, "Expected 1..1000 hands");
          return { previews: hands.map(indices => preview(ep, indices)) };
        }
        return preview(ep, params.indices);
      }
      case "step": {
        fields(params, ["action"]);
        let change;
        try {
          change = transition(ep, params.action);
        } catch (error) {
          if (error instanceof GameError && error.code !== "TERMINAL") ep.stats.invalidActions++;
          throw error;
        }
        const { next, events } = change;
        const result = { observation: observation(next), events, stats: statistics(next) };
        this.install(next);
        return result;
      }
      case "snapshot": {
        fields(params, []);
        allowBranching(ep);
        const snapshotId = "s" + (++this.serial);
        if (this.snapshots.size >= 64) this.snapshots.delete(this.snapshots.keys().next().value!);
        this.snapshots.set(snapshotId, structuredClone(ep));
        return { snapshotId };
      }
      case "restore": {
        fields(params, ["snapshotId"]);
        allowBranching(ep);
        requireParam(typeof params.snapshotId === "string", "Expected snapshotId");
        const saved = this.snapshots.get(params.snapshotId);
        if (!saved) throw new GameError("NOT_FOUND", "Unknown or expired snapshot");
        const next = structuredClone(saved);
        this.install(next);
        return observation(next);
      }
      case "simulate": {
        fields(params, ["action", "actions", "sampleSeed"]);
        allowBranching(ep);
        requireParam(("action" in params) !== ("actions" in params), "Expected action or actions");
        const actions = "action" in params ? [params.action] : params.actions;
        requireParam(Array.isArray(actions) && actions.length > 0 && actions.length <= 100, "Expected 1..100 actions");
        const { sampleSeed } = params;
        requireParam(sampleSeed === undefined || (typeof sampleSeed === "string" && sampleSeed.length <= 128), "Invalid sampleSeed");
        let branch = structuredClone(ep);
        if (player) resample(branch.session.run.state, sampleSeed);
        const events: ReturnType<typeof visibleEvents> = [];
        for (const action of actions) {
          const change = transition(branch, action);
          events.push(...change.events);
          branch = change.next;
        }
        const stats = statistics(branch);
        // A sampled branch has no replayable game seed, even if it reached a terminal state.
        if (player) stats.seed = null;
        return { observation: observation(branch), events, stats };
      }
      case "save": fields(params, ["name"]); return saveEpisode(ep, params.name);
      case "export_replay":
        fields(params, []);
        if (player && !status(ep).terminal) throw new GameError("HIDDEN_INFORMATION", "Player replay requires a completed episode");
        return structuredClone({ version: 1, config: run.state.config, actions: run.actions });
    }
  }
}
