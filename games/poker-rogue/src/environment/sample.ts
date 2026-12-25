import { randomUUID } from "node:crypto";
import { isFaceCard } from "../core/hands.ts";
import { hasActiveJoker } from "../core/jokers.ts";
import { KeyedRng } from "../core/rng.ts";
import type { PlayingCard, RunState } from "../core/types.ts";

// Only called on a private simulation branch. Canonicalize unknown identities
// before sampling so a fixed sampleSeed cannot expose the actual draw order.
export function resample(state: RunState, sampleSeed?: string) {
  const seed = "sample:" + (sampleSeed ?? randomUUID());
  const rng = new KeyedRng(seed, {});
  state.config.seed = seed;
  state.rngState = {};
  const byUid = (a: { uid: string }, b: { uid: string }) => a.uid.localeCompare(b.uid);
  const hidden = state.jokers.filter(j => j.faceDown).sort(byUid);
  const reordered = rng.shuffle("jokers", hidden);
  state.jokers = state.jokers.map(j => j.faceDown ? reordered.pop()! : j);
  const round = state.roundState;
  if (!round) return;
  const unknown = [...round.drawPile, ...round.hand.filter(c => c.faceDown), ...round.discardPile.filter(c => c.faceDown)];
  const pool = rng.shuffle("unknown", unknown.sort(byUid));
  const mark = round.blind.id === "bl_mark" && !round.blind.disabled && !state.challengeRules?.xrayChance;
  const faces = hasActiveJoker(state, "j_pareidolia");
  function sample(card: PlayingCard) {
    if (!card.faceDown) return card;
    const index = mark ? pool.findIndex(c => isFaceCard(c, faces)) : 0;
    const replacement = pool.splice(Math.max(0, index), 1)[0]!;
    return { ...replacement, faceDown: true, forceSelected: card.forceSelected };
  }
  round.hand = round.hand.map(sample);
  round.discardPile = round.discardPile.map(sample);
  round.drawPile = pool.map(c => ({ ...c, faceDown: false, forceSelected: false }));
}
