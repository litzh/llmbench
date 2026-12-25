import type { Action, GameEvent, RunState } from "../core/types.ts";
import type { Config } from "./config.ts";
import type { Outcome } from "./observation.ts";

export function initialStats() {
  return {
    steps: 0, handsPlayed: 0, cardsPlayed: 0, cardsDiscarded: 0, bossesDefeated: 0,
    bestHandScore: 0, moneySpent: 0, shopRerolls: 0, invalidActions: 0, won: false,
  };
}
export type Counters = ReturnType<typeof initialStats>;

export function record(stats: Counters, before: RunState, action: Action, events: GameEvent[]) {
  stats.steps++;
  if (action.type === "PLAY_HAND") {
    stats.handsPlayed++;
    stats.cardsPlayed += action.indices.length;
  }
  if (action.type === "DISCARD") stats.cardsDiscarded += action.indices.length;
  for (const e of events) {
    switch (e.type) {
      case "HAND_SCORED": stats.bestHandScore = Math.max(e.handScore, stats.bestHandScore); break;
      case "RUN_WON": stats.won = true; break;
      case "ROUND_WON": if (before.roundState?.blind.slot === 2) stats.bossesDefeated++; break;
      case "ITEM_BOUGHT": stats.moneySpent += e.cost; break;
      case "SHOP_REROLLED": stats.shopRerolls++; stats.moneySpent += e.cost; break;
    }
  }
}

export function outcome(state: RunState, config: Config, stats: Counters): Outcome {
  const { steps, won } = stats;
  let reason: Outcome["terminationReason"] = null;
  if (state.phase === "GAME_OVER") reason = won ? "ENDED" : "BLIND_FAILED";
  else if (state.phase === "WIN_PROMPT" && !config.endless) reason = "WON";
  else if (steps >= config.maxSteps) reason = "MAX_STEPS";
  return { steps, won, terminal: reason !== null, terminationReason: reason };
}
