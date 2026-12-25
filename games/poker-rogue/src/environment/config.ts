import { normalizeSeed } from "../core/rng.ts";
import { CHALLENGE_IDS, DECK_IDS, STAKE_IDS, type ChallengeId, type DeckId, type StakeId } from "../core/types.ts";
import { fields, requireParam, slotName } from "./errors.ts";

export const PROTOCOL = "1.0";
export const METHODS = [
  "hello", "reset", "observe", "legal_actions", "validate", "step", "preview",
  "snapshot", "restore", "simulate", "save", "load", "history", "export_replay", "catalog", "stats", "close",
] as const;

export type Visibility = "player" | "omniscient" | "debug";
export interface Config {
  seed?: string;
  deck: DeckId;
  stake: StakeId;
  challenge: ChallengeId | null;
  profile: string;
  unlocks: "all" | "fresh" | "fixed" | "progressive";
  observation: Visibility;
  persist: boolean;
  allowCheats: boolean;
  allowSimulation: boolean;
  endless: boolean;
  maxSteps: number;
}

export const defaults: Config = {
  deck: "b_red", stake: "stake_white", challenge: null, profile: "default",
  unlocks: "all", observation: "player", persist: false, allowCheats: false,
  allowSimulation: false, endless: false, maxSteps: 10000,
};

export function parseConfig(input: Record<string, unknown>): Config {
  fields(input, ["seed", ...Object.keys(defaults)]);
  const config = { ...defaults, ...input } as Config;
  requireParam(DECK_IDS.includes(config.deck), "Unknown deck");
  requireParam(STAKE_IDS.includes(config.stake), "Unknown stake");
  requireParam(config.challenge === null || CHALLENGE_IDS.includes(config.challenge), "Unknown challenge");
  requireParam(["player", "debug", "omniscient"].includes(config.observation), "Invalid observation mode");
  requireParam(["all", "fresh", "fixed", "progressive"].includes(config.unlocks), "Invalid unlocks mode");
  requireParam(Number.isSafeInteger(config.maxSteps) && config.maxSteps >= 1, "maxSteps must be a positive integer");
  for (const key of ["allowCheats", "allowSimulation", "persist", "endless"] as const) {
    requireParam(typeof config[key] === "boolean", key + " must be a boolean");
  }
  slotName(config.profile);
  if (config.seed !== undefined) {
    requireParam(typeof config.seed === "string" && /^[a-z0-9]{1,8}$/i.test(config.seed), "Expected 1-8 alphanumeric seed characters");
    config.seed = normalizeSeed(config.seed);
  }
  return config;
}
