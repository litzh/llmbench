import {
  copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { DECK_IDS, STAKE_IDS, type GameEvent, type ReplayFile, type RunConfig } from "../core/types.ts";
import { resume, startSession, validateStart, type StartOptions } from "./session.ts";
import { createProfile, createTracker, type PlayerProfile, type SavedRun, type Session } from "./types.ts";

export interface OpenOptions extends StartOptions {
  profile?: string;
  savePath?: string;
  forceNew?: boolean;
  continueRun?: boolean;
  dryRun?: boolean;
  inspectOnly?: boolean;
}

// Preserve non-finite scores in endless runs. JSON.stringify otherwise silently writes null.
export function encode(value: unknown, indent = 2): string {
  return JSON.stringify(value, (_key, v) =>
    typeof v === "number" && !Number.isFinite(v) ? { $number: String(v) } : v, indent) + "\n";
}

export function decode(text: string, path: string) {
  try {
    return JSON.parse(text, (_key, v) => {
      if (v && typeof v === "object" && Object.keys(v).length === 1 &&
          ["NaN", "Infinity", "-Infinity"].includes(v.$number)) return Number(v.$number);
      return v;
    });
  } catch {
    throw new Error("Invalid JSON in " + path + ". Check the file or restore its .bak copy.");
  }
}

function load(path: string) {
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

// Resolve directory aliases, including for new files.
function canonical(path: string): string {
  const parent = dirname(path);
  if (existsSync(path)) return realpathSync.native(path);
  return parent === path ? path : join(canonical(parent), basename(path));
}

export function replace(path: string, contents: string, backup: boolean) {
  mkdirSync(dirname(path), { recursive: true });
  const temp = path + "." + randomUUID() + ".tmp";
  try {
    writeFileSync(temp, contents, { flag: "wx", flush: true });
    if (backup && existsSync(path)) {
      copyFileSync(path, temp + ".bak");
      renameSync(temp + ".bak", path + ".bak");
    }
    renameSync(temp, path);
  } finally {
    for (const file of [temp, temp + ".bak"]) if (existsSync(file)) unlinkSync(file);
  }
}

function matches(value: unknown, shape: unknown): boolean {
  if (Array.isArray(shape)) {
    return Array.isArray(value) && value.every(id => typeof id === "string") && new Set(value).size === value.length;
  }
  if (shape && typeof shape === "object") {
    return !!value && typeof value === "object" && !Array.isArray(value) &&
      Object.entries(shape).every(([k, v]) => matches(Reflect.get(value, k), v));
  }
  if (typeof shape === "number") return typeof value === "number" && value >= 0;
  return typeof shape === typeof value;
}

export function validateProfile(p: PlayerProfile, name: string) {
  if (p?.version !== 1 || p.name !== name || !matches(p, createProfile()) ||
      !Number.isSafeInteger(p.revision) || !p.unlocked.decks.includes("b_red") ||
      !Object.values(p.statistics).every(Number.isSafeInteger)) throw new Error("Invalid player profile for " + name);
  for (const [id, deck] of Object.entries(p.deckProgress)) {
    if (!DECK_IDS.some(d => id === d) || !deck || !STAKE_IDS.includes(deck.highestUnlockedStake) ||
        !deck.wins || typeof deck.wins !== "object" || Array.isArray(deck.wins) ||
        Object.entries(deck.wins).some(([k, n]) => !STAKE_IDS.some(s => s === k) || !Number.isSafeInteger(n) || n < 0)) {
      throw new Error("Invalid deck progress for " + id);
    }
  }
}

function validateHistory(config: RunConfig, actions: ReplayFile["actions"]) {
  if (!config?.seed || !config.deckId || !config.stakeId ||
      (config.unlocks !== undefined && !matches(config.unlocks, { jokers: [], vouchers: [], tags: [] })) ||
      !Array.isArray(actions) || !actions.every(a => typeof a?.type === "string")) {
    throw new Error("Invalid run configuration or history");
  }
  validateStart(config);
}

export function validateRun(run: SavedRun, profile: PlayerProfile) {
  const state = run?.state;
  if (run?.version !== 2 || run.profileName !== profile.name || !state ||
      !matches(run.tracker, createTracker()) ||
      !["BLIND_SELECT", "PLAYING_BLIND", "CASH_OUT", "SHOP", "BOOSTER_PACK", "WIN_PROMPT", "GAME_OVER"].includes(state.phase) ||
      !Array.isArray(state.fullDeck) || !Array.isArray(state.blindsInAnte) || state.blindsInAnte.length !== 3 ||
      !state.handLevels || !state.rngState || !Number.isFinite(state.money) ||
      ![state.jokers, state.consumables, state.vouchers, state.pendingTags].every(Array.isArray) ||
      (state.phase === "PLAYING_BLIND" && !Array.isArray(state.roundState?.hand)) ||
      (state.phase === "SHOP" && !state.shop) || (state.phase === "BOOSTER_PACK" && !state.boosterPack) ||
      (state.phase === "CASH_OUT" && !state.cashOut)) throw new Error("Invalid run save for " + profile.name);
  validateHistory(state.config, run.actions);
  if (run.profileAtStart !== null) {
    validateProfile(run.profileAtStart, profile.name);
    if (!state.config.unlocks || run.profileRevision !== profile.revision) {
      throw new Error("Run and profile revisions differ. Restore a matching pair or use --new.");
    }
  }
}

export function readReplay(path: string): ReplayFile {
  const replay: ReplayFile = decode(readFileSync(path, "utf8"), path);
  if (replay?.version !== 1) throw new Error("Invalid replay file");
  validateHistory(replay.config, replay.actions);
  return replay;
}

export function openGame(options: OpenOptions, events: GameEvent[] = []) {
  const name = options.profile ?? "default";
  if (!/^[\p{L}\p{N}_-]+$/u.test(name)) throw new Error("Invalid profile name");
  const root = resolve(process.env.POKER_ROGUE_SAVE_DIR || "saves");
  const folder = join(root, name);
  const rootPath = canonical(root);
  const reserved = (path: string) => {
    const resolved = canonical(path);
    return dirname(dirname(resolved)) === rootPath &&
      /^(?:(?:profile|run|sandbox)\.json(?:\.bak)?|\.writing)$/i.test(basename(resolved));
  };
  const profilePath = join(folder, "profile.json");
  let profileText = load(profilePath);
  const profile: PlayerProfile = profileText === null ? createProfile(name) : decode(profileText, profilePath);
  validateProfile(profile, name);
  const sandbox = Boolean(options.seed !== undefined || options.unlockAll || profile.unlockAll);
  const normalPath = join(folder, "run.json");
  const sandboxPath = join(folder, "sandbox.json");
  const savePath = options.savePath ? resolve(options.savePath) : sandbox ? sandboxPath : normalPath;
  if (reserved(savePath) && canonical(savePath) !== canonical(sandbox ? sandboxPath : normalPath)) {
    throw new Error("Reserved save path: " + savePath);
  }
  let runText = load(savePath);
  const newConfig = options.seed !== undefined || options.deckId || options.stakeId || options.challengeId;
  if (options.continueRun && (options.forceNew || newConfig)) throw new Error("Cannot combine --continue with new run parameters");
  if (options.continueRun && runText === null) throw new Error("No saved run at " + savePath);

  const fresh = !!(options.forceNew || newConfig || runText === null);
  let session: Session;
  if (fresh) {
    session = startSession(profile, options, options.inspectOnly ? [] : events);
    if (options.inspectOnly) session.profile = profile;
  } else {
    const run: SavedRun = decode(runText!, savePath);
    validateRun(run, profile);
    if (sandbox && run.profileAtStart !== null) throw new Error("Cannot open a normal save as a sandbox");
    session = { run, profile };
    if (options.continueRun) resume(session, events);
  }

  function exportReplay(current: Session, path: string) {
    const target = resolve(path);
    if (reserved(target) || canonical(target) === canonical(savePath) || canonical(target) === canonical(savePath + ".bak")) {
      throw new Error("Cannot overwrite an active save with a replay");
    }
    const replay: ReplayFile = { version: 1, config: current.run.state.config, actions: current.run.actions };
    if (!options.dryRun) replace(target, encode(replay), true);
  }

  // A single profile has one current tracked run. A stale CLI or REPL must never
  // overwrite newer progress. Sandbox runs have no write access to profile.json.
  function commit(current: Session) {
    if (options.dryRun || options.inspectOnly) return;
    const tracked = current.run.profileAtStart !== null;
    if (runText !== null && isDeepStrictEqual(current.run, decode(runText, savePath)) &&
        (!tracked || (profileText && isDeepStrictEqual(current.profile, decode(profileText, profilePath))))) return;
    const revision = current.profile.revision + 1;
    const nextProfile = tracked ? encode({ ...current.profile, revision }) : null;
    const nextRun = encode(tracked ? { ...current.run, profileRevision: revision } : current.run);
    const lock = tracked ? join(folder, ".writing") : savePath + ".writing";
    mkdirSync(dirname(lock), { recursive: true });
    writeFileSync(lock, String(process.pid), { flag: "wx" });
    try {
      if (load(savePath) !== runText || (tracked && load(profilePath) !== profileText)) {
        throw new Error("Save changed on disk. Reopen before writing.");
      }
      replace(savePath, nextRun, true);
      if (nextProfile !== null) {
        try {
          replace(profilePath, nextProfile, true);
        } catch (err) {
          if (runText === null) unlinkSync(savePath);
          else replace(savePath, runText, false);
          throw err;
        }
        current.profile.revision = current.run.profileRevision = revision;
        profileText = nextProfile;
      }
      runText = nextRun;
    } finally {
      unlinkSync(lock);
    }
  }

  return { session, profilePath, savePath, commit, exportReplay, fresh };
}
