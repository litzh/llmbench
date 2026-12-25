import { consumableTargets, getActiveHand } from "../core/consumables.ts";
import { selectionProblem, step } from "../core/engine.ts";
import { getDebtLimit } from "../core/pricing.ts";
import type { Action, Phase, RunState, StepResult } from "../core/types.ts";
import { getGameData } from "../data/loader.ts";
import { fields, GameError, object, requireParam } from "./errors.ts";

type ActionType = Action["type"];
type SelectionType = "PLAY_HAND" | "DISCARD";
type TargetedAction = Extract<Action, { type: "USE_CONSUMABLE" | "PICK_PACK_CHOICE" }>;

export interface Selection {
  type: SelectionType;
  minCards: number;
  maxCards: number;
  availableIndices: number[];
  requiredIndices: number[];
  orderMatters: true;
}

const byPhase: Record<Phase, ActionType[]> = {
  BLIND_SELECT: ["SELECT_BLIND", "SKIP_BLIND", "REROLL_BOSS"],
  PLAYING_BLIND: ["PLAY_HAND", "DISCARD", "SORT_HAND", "MOVE_HAND"],
  CASH_OUT: ["CASH_OUT"],
  SHOP: ["BUY_SHOP_CARD", "BUY_SHOP_PACK", "BUY_VOUCHER", "REROLL_SHOP", "NEXT_ROUND"],
  BOOSTER_PACK: ["PICK_PACK_CHOICE", "SKIP_PACK", "MOVE_HAND"],
  WIN_PROMPT: ["CONTINUE_ENDLESS", "END_RUN"],
  GAME_OVER: [],
};

const inventory: ActionType[] = ["USE_CONSUMABLE", "SELL_CONSUMABLE", "MOVE_JOKER", "SELL_JOKER"];

function phaseActions(phase: Phase) {
  return phase === "GAME_OVER" || phase === "WIN_PROMPT" ? byPhase[phase] : [...byPhase[phase], ...inventory];
}

const actionFields: Record<ActionType, string[]> = {
  SELECT_BLIND: [], SKIP_BLIND: [], REROLL_BOSS: [],
  PLAY_HAND: ["indices"], DISCARD: ["indices"], SORT_HAND: ["mode"],
  MOVE_HAND: ["from", "to"], MOVE_JOKER: ["from", "to"], CASH_OUT: [],
  BUY_SHOP_CARD: ["index"], BUY_SHOP_PACK: ["index"], BUY_VOUCHER: ["index"],
  REROLL_SHOP: [], NEXT_ROUND: [], SELL_JOKER: ["index"], SELL_CONSUMABLE: ["index"],
  USE_CONSUMABLE: ["index", "targets"], PICK_PACK_CHOICE: ["index", "targets"],
  SKIP_PACK: [], CONTINUE_ENDLESS: [], END_RUN: [],
  CHEAT_ADD_JOKER: ["jokerId", "edition", "stickers"],
  CHEAT_ADD_CONSUMABLE: ["consumableId", "edition"],
  CHEAT_ADD_MONEY: ["amount"], CHEAT_ADD_VOUCHER: ["voucherId"],
  CHEAT_SET_ENHANCEMENT: ["handIndex", "enhancement"],
  CHEAT_SET_EDITION: ["handIndex", "edition"],
  CHEAT_SET_SEAL: ["handIndex", "seal"],
};

function knownType(value: unknown): value is ActionType {
  return typeof value === "string" && Object.hasOwn(actionFields, value);
}

function valid(condition: unknown, message: string): asserts condition {
  if (!condition) throw new GameError("INVALID_ACTION", message);
}

function allowed(condition: unknown, message: string): asserts condition {
  if (!condition) throw new GameError("ACTION_NOT_ALLOWED", message);
}

const index = (i: unknown): i is number => typeof i === "number" && Number.isSafeInteger(i) && i >= 0;
const editions = ["Base", "Foil", "Holographic", "Polychrome"];

function parseAction(value: unknown, allowCheats: boolean): Action {
  valid(object(value) && knownType(value.type), "Unknown action type");
  const type = value.type;
  if (type.startsWith("CHEAT_") && !allowCheats) throw new GameError("CHEATS_DISABLED", "Cheats are disabled");
  const keys = actionFields[type];
  for (const key of Object.keys(value)) valid(key === "type" || keys.includes(key), "Unexpected field: " + key);
  for (const key of ["index", "from", "to", "handIndex"]) {
    if (keys.includes(key)) valid(index(value[key]), key + " must be a non-negative integer");
  }
  if (keys.includes("indices")) valid(Array.isArray(value.indices), "Expected an array of indices");
  if ("targets" in value) valid(Array.isArray(value.targets), "Expected an array of targets");
  switch (type) {
    case "SORT_HAND":
      valid(value.mode === "rank" || value.mode === "suit", "Invalid sort mode");
      break;
    case "CHEAT_ADD_JOKER":
      valid(typeof value.jokerId === "string" && Object.hasOwn(getGameData().jokersById, value.jokerId), "Invalid jokerId");
      if ("edition" in value) valid([...editions, "Negative"].includes(value.edition as string), "Invalid edition");
      if ("stickers" in value) {
        const s = value.stickers;
        valid(Array.isArray(s) && s.every(t => ["Eternal", "Perishable", "Rental"].includes(t))
          && s.length === new Set(s).size, "Invalid stickers");
      }
      break;
    case "CHEAT_ADD_CONSUMABLE":
      valid(typeof value.consumableId === "string" && Object.hasOwn(getGameData().consumablesById, value.consumableId), "Invalid consumableId");
      if ("edition" in value) valid(value.edition === "Base" || value.edition === "Negative", "Invalid edition");
      break;
    case "CHEAT_ADD_MONEY":
      valid(Number.isFinite(value.amount), "Expected a finite amount");
      break;
    case "CHEAT_ADD_VOUCHER":
      valid(typeof value.voucherId === "string" && Object.hasOwn(getGameData().vouchersById, value.voucherId), "Invalid voucherId");
      break;
    case "CHEAT_SET_ENHANCEMENT":
      valid(value.enhancement === null || ["Bonus", "Mult", "Wild", "Glass", "Steel", "Stone", "Gold", "Lucky"].includes(value.enhancement as string), "Invalid enhancement");
      break;
    case "CHEAT_SET_EDITION":
      valid(editions.includes(value.edition as string), "Invalid edition");
      break;
    case "CHEAT_SET_SEAL":
      valid(value.seal === null || ["Gold", "Red", "Blue", "Purple"].includes(value.seal as string), "Invalid seal");
      break;
  }
  return value as Action;
}

export function checkSelection(state: RunState, indices: unknown): number[] {
  const problem = selectionProblem(state, indices);
  if (problem) throw new GameError(problem.code, problem.message);
  return indices as number[];
}

function itemId(state: RunState, action: TargetedAction) {
  if (action.type === "USE_CONSUMABLE") return state.consumables[action.index]?.id;
  const choice = state.boosterPack?.choices[action.index];
  return choice?.picked ? undefined : choice?.itemId;
}

function checkTargets(state: RunState, action: TargetedAction, player: boolean) {
  const id = itemId(state, action);
  allowed(id, "No available item at this index");
  const [min, max] = consumableTargets(id);
  if (max === 0) {
    valid(action.targets === undefined, "This item takes no targets");
    if (player && ["c_ectoplasm", "c_hex", "c_wheel_of_fortune"].includes(id)) {
      allowed(state.jokers.some(j => !j.faceDown && j.edition === "Base"), "Requires a visible Base-edition Joker");
    }
    return;
  }
  const hand = getActiveHand(state);
  allowed(hand?.length, "This item requires cards in hand");
  const targets = action.targets ?? [];
  if (targets.length < min || targets.length > max) {
    throw new GameError("INVALID_CARD_COUNT", "Invalid number of targets", { min, max });
  }
  if (targets.some(i => !index(i) || i >= hand.length)) throw new GameError("INVALID_CARD_INDEX", "Invalid target index");
  if (new Set(targets).size !== targets.length) throw new GameError("DUPLICATE_CARD_INDEX", "Duplicate targets");
  if (id === "c_aura") {
    const card = hand[targets[0]!]!;
    allowed((!player || !card.faceDown) && card.edition === "Base", "Requires a visible Base-edition card");
  }
}

function canMoveJoker(state: RunState, from: number, to: number, player: boolean) {
  const jokers = state.jokers;
  return from !== to && !!jokers[from] && !!jokers[to]
    && !(player && (jokers[from].faceDown || jokers[to].faceDown))
    && !jokers[from].pinned && !(to === 0 && jokers[0]?.pinned);
}

export function checkedStep(state: RunState, value: unknown, allowCheats: boolean, player: boolean): StepResult {
  if (state.phase === "GAME_OVER") throw new GameError("TERMINAL", "Game over");
  const action = parseAction(value, allowCheats);
  if (!action.type.startsWith("CHEAT_") && !phaseActions(state.phase).includes(action.type)) {
    throw new GameError("WRONG_PHASE", action.type + " is unavailable in " + state.phase);
  }
  switch (action.type) {
    case "PLAY_HAND":
    case "DISCARD":
      checkSelection(state, action.indices);
      break;
    case "USE_CONSUMABLE":
    case "PICK_PACK_CHOICE":
      checkTargets(state, action, player);
      break;
    case "MOVE_HAND":
      allowed(action.from !== action.to, "Choose different positions");
      break;
    case "MOVE_JOKER":
      allowed(canMoveJoker(state, action.from, action.to, player), "Cannot move this Joker");
      break;
    case "SELL_JOKER":
      allowed(!player || !state.jokers[action.index]?.faceDown, "Cannot sell a face-down Joker");
      break;
    case "CHEAT_ADD_MONEY":
      allowed(Number.isFinite(state.money + action.amount), "Amount would overflow");
      break;
  }
  try {
    return step(state, action);
  } catch (error) {
    throw new GameError("ACTION_NOT_ALLOWED", error instanceof Error ? error.message : "Action is not allowed");
  }
}

// A page may start millions of permutations into a large hand. Count matching
// suffixes so even a large offset does not require visiting the skipped tuples.
function suffixCount(n: number, slots: number, required: number, ordered: boolean) {
  if (slots < required || n < slots) return 0;
  let ways = 1;
  for (let i = 1; i <= slots - required; i++) ways = ways * (n - required - i + 1) / i;
  if (ordered) for (let i = 2; i <= slots; i++) ways *= i;
  return Math.round(ways);
}

function* selections(
  available: number[], min: number, max: number, required: number[],
  ordered: boolean, page: { skip: number },
): Generator<number[]> {
  const picked: number[] = [];
  function* visit(start: number, slots: number): Generator<number[]> {
    const missing = required.filter(i => !picked.includes(i));
    if (!ordered && missing.some(i => i < start)) return;
    const count = suffixCount(available.length - (ordered ? picked.length : start), slots, missing.length, ordered);
    if (page.skip >= count) {
      page.skip -= count;
      return;
    }
    if (!slots) {
      yield [...picked];
      return;
    }
    for (let i = start; i < available.length; i++) {
      if (ordered && picked.includes(available[i]!)) continue;
      picked.push(available[i]!);
      yield* visit(ordered ? 0 : i + 1, slots - 1);
      picked.pop();
    }
  }
  for (let size = min; size <= max; size++) yield* visit(0, size);
}

function selection(state: RunState, type: SelectionType): Selection | undefined {
  const rs = state.roundState;
  if (!rs?.hand.length) return;
  if (type === "PLAY_HAND" && rs.handsLeft <= 0) return;
  if (type === "DISCARD") {
    const cost = state.challengeRules?.discardCost ?? 0;
    if (rs.discardsLeft <= 0 || (cost > 0 && state.money - cost < getDebtLimit(state))) return;
  }
  const availableIndices = [...rs.hand.keys()];
  const requiredIndices = availableIndices.filter(i => rs.hand[i]!.forceSelected);
  const minCards = Math.max(1, requiredIndices.length), maxCards = Math.min(5, rs.hand.length);
  if (minCards > maxCards) return;
  return { type, minCards, maxCards, availableIndices, requiredIndices, orderMatters: true };
}

// Probe infrequent actions whose feasibility depends on core rules (e.g.
// voucher cost and inventory capacity). step works on a private copy of state.
function executable(state: RunState, action: Action, player: boolean) {
  try {
    checkedStep(state, action, false, player);
    return true;
  } catch (error) {
    if (error instanceof GameError) return false;
    throw error;
  }
}

function* candidates(
  state: RunState, types: ActionType[], player: boolean, expand: boolean,
  ordered: boolean, page: { skip: number },
): Generator<Action | Selection> {
  for (const type of types) {
    switch (type) {
      case "PLAY_HAND":
      case "DISCARD": {
        const spec = selection(state, type);
        if (!spec) break;
        if (!expand) yield spec;
        else {
          const { availableIndices, minCards, maxCards, requiredIndices } = spec;
          for (const indices of selections(availableIndices, minCards, maxCards, requiredIndices, ordered, page)) {
            const action: Action = { type, indices };
            yield action;
          }
        }
        break;
      }
      case "SORT_HAND":
        yield { type, mode: "rank" };
        yield { type, mode: "suit" };
        break;
      case "MOVE_HAND":
      case "MOVE_JOKER": {
        const n = type === "MOVE_HAND" ? getActiveHand(state)?.length ?? 0 : state.jokers.length;
        for (let from = 0; from < n; from++) {
          for (let to = 0; to < n; to++) {
            if (type === "MOVE_JOKER" ? canMoveJoker(state, from, to, player) : from !== to) yield { type, from, to };
          }
        }
        break;
      }
      case "SELL_JOKER":
        for (const [index, j] of state.jokers.entries()) {
          if (!(player && j.faceDown) && !j.stickers.includes("Eternal")) yield { type, index };
        }
        break;
      case "SELL_CONSUMABLE":
        for (const index of state.consumables.keys()) yield { type, index };
        break;
      case "USE_CONSUMABLE":
      case "PICK_PACK_CHOICE": {
        const items = type === "USE_CONSUMABLE" ? state.consumables : state.boosterPack!.choices;
        for (const index of items.keys()) {
          const action = { type, index };
          const id = itemId(state, action);
          if (!id) continue;
          const [min, max] = consumableTargets(id);
          if (!max) {
            if (executable(state, action, player)) yield action;
            continue;
          }
          const hand = getActiveHand(state) ?? [];
          const available = [...hand.keys()].filter(i => id !== "c_aura"
            || ((!player || !hand[i]!.faceDown) && hand[i]!.edition === "Base"));
          for (const targets of selections(available, min, max, [], false, page)) yield { type, index, targets };
        }
        break;
      }
      case "BUY_SHOP_CARD":
      case "BUY_SHOP_PACK":
      case "BUY_VOUCHER": {
        const shop = state.shop!;
        const offers = type === "BUY_SHOP_CARD" ? shop.cards : type === "BUY_SHOP_PACK" ? shop.packs : shop.vouchers;
        for (const index of offers.keys()) {
          if (executable(state, { type, index }, player)) yield { type, index };
        }
        break;
      }
      case "REROLL_BOSS":
      case "REROLL_SHOP":
        if (executable(state, { type }, player)) yield { type };
        break;
      case "SKIP_BLIND":
        if (state.blindsInAnte.some(b => b.status === "Current" && b.slot !== 2 && b.skipTagId)) yield { type };
        break;
      case "SELECT_BLIND": case "CASH_OUT": case "NEXT_ROUND": case "SKIP_PACK":
      case "CONTINUE_ENDLESS": case "END_RUN":
        yield { type };
        break;
    }
  }
}

export function legalActions(state: RunState, params: Record<string, unknown>, player: boolean, terminal = false) {
  fields(params, ["type", "expand", "ordered", "offset", "limit"]);
  const { type, expand = false, ordered = false, offset = 0, limit = 1000 } = params;
  requireParam(type === undefined || (knownType(type) && !type.startsWith("CHEAT_")), "Expected a game action type");
  requireParam(typeof expand === "boolean" && typeof ordered === "boolean", "expand and ordered must be boolean");
  requireParam(index(offset), "offset must be a non-negative integer");
  requireParam(index(limit) && limit >= 1 && limit <= 10000, "limit must be an integer between 1 and 10000");
  if (terminal) return { actions: [], hasMore: false, nextOffset: null };
  const types = phaseActions(state.phase).filter(t => !type || type === t);
  const page = { skip: offset };
  const actions: (Action | Selection)[] = [];
  for (const action of candidates(state, types, player, expand, ordered, page)) {
    if (page.skip) page.skip--;
    else if (actions.length === limit) return { actions, hasMore: true, nextOffset: offset + limit };
    else actions.push(action);
  }
  return { actions, hasMore: false, nextOffset: null };
}
