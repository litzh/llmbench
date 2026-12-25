import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { decode, encode, replace, validateProfile, validateRun } from "../profile/storage.ts";
import { createProfile, type PlayerProfile, type Session } from "../profile/types.ts";
import { parseConfig, type Config } from "./config.ts";
import { GameError, object, slotName } from "./errors.ts";
import { initialStats, type Counters } from "./stats.ts";

export interface Episode {
  config: Config;
  session: Session;
  stats: Counters;
}

function root() {
  return resolve(process.env.POKER_ROGUE_SAVE_DIR || "saves");
}

export function initialProfile(config: Config, profiles: Map<string, PlayerProfile>) {
  const { profile, unlocks } = config;
  if (unlocks === "all" || unlocks === "fresh") return createProfile(profile);
  if (unlocks === "progressive" && profiles.has(profile)) return profiles.get(profile)!;
  const path = join(root(), profile, "profile.json");
  if (!existsSync(path)) {
    if (unlocks === "progressive") return createProfile(profile);
    throw new GameError("NOT_FOUND", "Unknown fixed profile");
  }
  try {
    const p: PlayerProfile = decode(readFileSync(path, "utf8"), path);
    validateProfile(p, profile);
    return p;
  } catch {
    throw new GameError("INVALID_SAVE", "Cannot read profile");
  }
}

// Only named experiment slots. Never pass a client path to the CLI/profile writer.
function pathFor(name: unknown) {
  return join(root(), "experiments", "slots", slotName(name) + ".json");
}

export function saveEpisode(ep: Episode, name: unknown) {
  const path = pathFor(name);
  try {
    replace(path, encode({ version: 1, ...ep }), true);
  } catch {
    throw new GameError("SAVE_FAILED", "Cannot write experiment slot");
  }
  return { name };
}

function validCounters(input: unknown, steps: number): input is Counters {
  if (!object(input) || input.steps !== steps) return false;
  const expected = initialStats();
  if (Object.keys(input).length !== Object.keys(expected).length) return false;
  return Object.keys(expected).every(key => {
    const value = input[key];
    if (key === "won") return typeof value === "boolean";
    if (typeof value !== "number" || value < 0) return false;
    if (key === "bestHandScore") return !Number.isNaN(value);
    return key === "moneySpent" ? Number.isFinite(value) : Number.isSafeInteger(value);
  });
}

export function loadEpisode(name: unknown): Episode {
  const path = pathFor(name);
  if (!existsSync(path)) throw new GameError("NOT_FOUND", "Unknown experiment slot");
  try {
    const payload = decode(readFileSync(path, "utf8"), path);
    if (payload.version !== 1) throw new Error();
    const config = parseConfig(payload.config);
    const { session, stats } = payload as Episode;
    validateProfile(session.profile, config.profile);
    validateRun(session.run, session.profile);
    if (!validCounters(stats, session.run.actions.length)) throw new Error();
    return { config, session, stats };
  } catch {
    throw new GameError("INVALID_SAVE", "Invalid experiment slot");
  }
}
