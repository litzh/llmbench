import { readFileSync } from "node:fs";
import { getGameData } from "../data/loader.ts";
import { fields, GameError, requireParam } from "./errors.ts";

function buildCatalog() {
  const d = getGameData();
  const raw = (file: string) => JSON.parse(readFileSync(new URL("../../data/" + file + ".json", import.meta.url), "utf8"));
  const modifiers: Record<string, Record<string, unknown>[]> = raw("modifiers");
  return {
    jokers: d.jokers,
    consumables: Object.values(d.consumablesById),
    blinds: d.blinds,
    decks: d.decks,
    stakes: raw("stakes") as { id: string }[],
    vouchers: d.vouchers,
    tags: d.tags,
    challenges: raw("challenges") as { id: string }[],
    poker_hands: d.pokerHands.map(h => ({ ...h, id: h.name_en })),
    booster_packs: d.boosterPacks.map(p => ({ ...p, id: p.category + ":" + p.size })),
    modifiers: Object.entries(modifiers).flatMap(([group, items]) => items.map(item => ({ ...item, group, id: item.id }))),
  };
}

let data: ReturnType<typeof buildCatalog> | undefined;
export function catalog(params: Record<string, unknown>) {
  fields(params, ["category", "id"]);
  data ??= buildCatalog();
  const { category, id } = params;
  if (category === undefined && id === undefined) return { categories: Object.keys(data) };
  requireParam(typeof category === "string" && Object.hasOwn(data, category), "Expected a catalog category");
  requireParam(id === undefined || typeof id === "string", "Expected string id");
  const items = data[category as keyof typeof data];
  const selected = id === undefined ? items : items.filter(item => item.id === id);
  if (!selected.length) throw new GameError("NOT_FOUND", "Unknown catalog entry");
  return { category, items: structuredClone(selected) };
}
