import type { JokerDef, TagDef, VoucherDef } from "../data/loader.ts";
import type { RunConfig } from "./types.ts";

// The shop and the collection screen use the same permanent gates. Dynamic
// requirements (deck contents, Ante, prerequisites, bans) are checked later.
export function isUnlocked(item: JokerDef | VoucherDef | TagDef, unlocks: RunConfig["unlocks"]): boolean {
  if (!unlocks) return true;
  if ("unlocked_by_default" in item) return item.unlocked_by_default || unlocks.jokers.includes(item.id);
  if ("tier" in item) return item.tier === "Base" || unlocks.vouchers.includes(item.id);
  return item.unlock_requirement === "Available from start." || unlocks.tags.includes(item.id);
}
