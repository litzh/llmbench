// Full Replica 7-Phase Poker Rogue Scoring & Retrigger Pipeline
// Integrates all 150 Jokers, all 30 Blinds (incl. Matador, Ox, Tooth, Hook, Arm, Flint),
// Lucky Cat scaling, Double or Nothing, Rich get Richer, Plasma Deck, and Glass shatter.

import { getGameData } from "../data/loader.ts";
import { applyBlindDebuffs, checkBlindHandRestriction } from "./blinds.ts";
import {
  createConsumableInstance,
  getEffectiveConsumableSlots,
  notifyPlayingCardDestroyed,
} from "./consumables.ts";
import { cardBaseChips, evaluatePokerHand, isFaceCard } from "./hands.ts";
import {
  findRaisedFistTargetUid,
  getHandEvalOptions,
  getProbabilityMultiplier,
  JOKER_REGISTRY,
  resolveEffectiveJoker,
  type JokerContext,
  type ScoreContribution,
} from "./jokers.ts";
import type { KeyedRng } from "./rng.ts";
import type { GameEvent, PlayingCard, PokerHandName, RunState } from "./types.ts";

export function cardShortLabel(card: PlayingCard): string {
  if (card.faceDown) return "[??]";
  const suitSym: Record<string, string> = {
    Spades: "S",
    Hearts: "H",
    Clubs: "C",
    Diamonds: "D",
  };
  let s = card.enhancement === "Stone" ? "[Stone]" : `${card.rank}${suitSym[card.suit] ?? card.suit[0]}`;
  if (card.enhancement && card.enhancement !== "Stone") s += `(${card.enhancement})`;
  if (card.edition !== "Base") s += `[${card.edition}]`;
  if (card.seal) s += `{${card.seal}Seal}`;
  if (card.permaChips > 0) s += `(+${card.permaChips}c)`;
  if (card.debuffed) s += "[DEBUFF]";
  if (card.forceSelected) s += "[FORCED]";
  return s;
}

export function getHandBaseScore(
  state: RunState,
  handName: PokerHandName,
): { chips: number; mult: number; level: number } {
  const def = getGameData().pokerHandsByName[handName];
  const hl = state.handLevels[handName];
  return {
    level: hl.level,
    chips: def.base_chips + (hl.level - 1) * def.level_chips,
    mult: def.base_mult + (hl.level - 1) * def.level_mult,
  };
}

export interface PlayHandScoreResult {
  handScore: number;
  chips: number;
  mult: number;
  handName: PokerHandName;
  displayName: string;
  blocked: boolean;
  destroyedUids: string[];
}

export function executeScoringPipeline(
  state: RunState,
  playedCards: PlayingCard[],
  rng: KeyedRng,
  events: GameEvent[],
): PlayHandScoreResult {
  const rs = state.roundState!;
  const data = getGameData();
  const evalOpts = getHandEvalOptions(state);
  const probMultiplier = getProbabilityMultiplier(state);
  const blindDef = data.blindsById[rs.blind.id];
  let bossTriggeredThisHand = false;

  // Reveal played cards & mark playedThisAnte (for The Pillar)
  for (const c of playedCards) {
    c.faceDown = false;
    c.forceSelected = false;
    c.playedThisAnte = true;
    const fd = state.fullDeck.find((x) => x.uid === c.uid);
    if (fd) fd.playedThisAnte = true;
  }

  // Evaluate Poker Hand
  const evaluation = evaluatePokerHand(playedCards, evalOpts);
  const hl = state.handLevels[evaluation.handName];

  // Phase 0: Check Boss Blind hand restrictions
  const blockReason = checkBlindHandRestriction(state, playedCards, evaluation.handName);
  if (blockReason) {
    bossTriggeredThisHand = Boolean(blindDef?.matador_compatible);
    events.push({
      type: "HAND_BLOCKED",
      blindName: rs.blind.name,
      reason: blockReason,
    });
    // Matador still pays $8 when a hand is blocked by Psychic / Eye / Mouth!
    if (bossTriggeredThisHand) {
      const resolvedSlots = state.jokers.map((_j, idx) => resolveEffectiveJoker(state.jokers, idx));
      for (let i = 0; i < state.jokers.length; i++) {
        const res = resolvedSlots[i];
        if (res && res.target.id === "j_matador") {
          state.money += 8;
          events.push({ type: "JOKER_TRIGGERED", jokerName: data.jokersById[state.jokers[i]!.id]?.name_en ?? "Matador", phase: "Independent", moneyDelta: 8 });
        }
      }
    }
    return {
      handScore: 0,
      chips: 0,
      mult: 0,
      handName: evaluation.handName,
      displayName: evaluation.displayName,
      blocked: true,
      destroyedUids: [],
    };
  }

  // Record played hand stats & unlock secret hands
  hl.unlocked = true;
  hl.playedCount += 1;
  state.totalHandsPlayed += 1;
  rs.playedHandTypesThisRound.push(evaluation.handName);
  if (rs.firstHandTypeThisRound === null) {
    rs.firstHandTypeThisRound = evaluation.handName;
  }

  // Phase 1: Boss Blind Pre-Scoring Effects
  if (!rs.blind.disabled) {
    if (rs.blind.id === "bl_ox" && evaluation.handName === state.anteMostPlayedHand) {
      state.money = 0;
      bossTriggeredThisHand = true;
      events.push({
        type: "BOSS_TRIGGERED",
        blindName: rs.blind.name,
        detail: `Played most-played hand (${state.anteMostPlayedHand}); money set to $0`,
      });
    }
    if (rs.blind.id === "bl_tooth") {
      state.money -= playedCards.length;
      events.push({
        type: "BOSS_TRIGGERED",
        blindName: rs.blind.name,
        detail: `Lost $${playedCards.length} ($1 per card played)`,
      });
    }
    if (rs.blind.id === "bl_arm") {
      bossTriggeredThisHand = true;
      if (hl.level > 1) {
        hl.level -= 1;
        events.push({
          type: "BOSS_TRIGGERED",
          blindName: rs.blind.name,
          detail: `Decreased ${evaluation.handName} to Level ${hl.level}`,
        });
      }
    }
    if (rs.blind.id === "bl_hook") {
      const toDiscard = Math.min(2, rs.hand.length);
      for (let i = 0; i < toDiscard; i++) {
        const idx = rng.nextInt(`hook_ante${state.ante}`, 0, rs.hand.length - 1);
        const [removed] = rs.hand.splice(idx, 1);
        if (removed) {
          removed.forceSelected = false;
          rs.discardPile.push(removed);
          events.push({
            type: "BOSS_TRIGGERED",
            blindName: rs.blind.name,
            detail: `Discarded ${cardShortLabel(removed)} from hand`,
          });
          // Purple Seal triggers on The Hook discard!
          if (!removed.debuffed && removed.seal === "Purple") {
            if (state.consumables.length < getEffectiveConsumableSlots(state)) {
              const pool = data.consumables.tarot.filter(
                (t) => !state.challengeRules?.bannedConsumables.includes(t.id),
              );
              const picked = pool.length > 0 ? rng.pick("hook_purple", pool).id : "c_strength";
              state.consumables.push(createConsumableInstance(state, picked));
              events.push({ type: "INFO", message: `Purple Seal created ${data.consumablesById[picked]?.name_en ?? picked}` });
            }
          }
        }
      }
    }
  }

  // Snapshot Blueprint/Brainstorm resolution before Phase 2
  const resolvedSlots = state.jokers.map((_j, idx) => resolveEffectiveJoker(state.jokers, idx));

  // Phase 2: 'On Played' Jokers
  for (let i = 0; i < state.jokers.length; i++) {
    const resolved = resolvedSlots[i];
    if (!resolved) continue;
    const behavior = JOKER_REGISTRY[resolved.target.id];
    if (!behavior?.onPlayed) continue;
    const def = data.jokersById[state.jokers[i]!.id];
    const ctx: JokerContext = {
      state,
      rng,
      events,
      evalOptions: evalOpts,
      probMultiplier,
      playedCards,
      evaluation,
      isCopy: resolved.isCopy,
      slotIndex: i,
      sourceLabel: def?.name_en ?? state.jokers[i]!.id,
    };
    behavior.onPlayed(resolved.target, ctx);
  }

  // Load Base Chips & Mult (after The Arm / Space Joker)
  let { chips, mult, level } = getHandBaseScore(state, evaluation.handName);

  // The Flint halves base Chips & Mult (rounded up, min 1)
  if (!rs.blind.disabled && rs.blind.id === "bl_flint") {
    bossTriggeredThisHand = true;
    chips = Math.max(1, Math.ceil(chips / 2));
    mult = Math.max(1, Math.ceil(mult / 2));
    events.push({
      type: "BOSS_TRIGGERED",
      blindName: rs.blind.name,
      detail: `Halved base score to ${chips} Chips x ${mult} Mult`,
    });
  }

  events.push({
    type: "HAND_EVALUATED",
    handName: evaluation.handName,
    displayName: evaluation.displayName,
    level,
    baseChips: chips,
    baseMult: mult,
    scoringCardUids: evaluation.scoringCards.map((c) => c.uid),
  });

  const applyContrib = (c: ScoreContribution | void): { dc: number; dm: number; xm: number; d$: number } => {
    let dc = 0;
    let dm = 0;
    let xm = 1;
    let d$ = 0;
    if (!c) return { dc, dm, xm, d$ };
    if (c.chips) {
      chips += c.chips;
      dc += c.chips;
    }
    if (c.mult) {
      mult += c.mult;
      dm += c.mult;
    }
    if (c.xMult && c.xMult !== 1) {
      mult *= c.xMult;
      xm *= c.xMult;
    }
    if (c.money) {
      state.money += c.money;
      d$ += c.money;
    }
    return { dc, dm, xm, d$ };
  };

  const firstScoredCardUid = evaluation.scoringCards[0]?.uid ?? null;
  const firstScoredFaceUid =
    evaluation.scoringCards.find(
      (c) => !c.debuffed && isFaceCard(c, Boolean(evalOpts.pareidolia)),
    )?.uid ?? null;

  // Phase 3: Played & Scored Cards (left to right) + additive retriggers
  const scoredGlassCards: PlayingCard[] = [];

  for (const card of evaluation.scoringCards) {
    if (card.debuffed) {
      if (!rs.blind.disabled && blindDef?.matador_compatible) {
        bossTriggeredThisHand = true;
      }
      events.push({
        type: "CARD_SCORED",
        cardLabel: cardShortLabel(card),
        triggerIndex: 1,
        chipsDelta: 0,
        multDelta: 0,
        multFactor: 1,
        moneyDelta: 0,
        note: "Debuffed (skipped)",
      });
      continue;
    }

    if (card.enhancement === "Glass") {
      scoredGlassCards.push(card);
    }

    let totalTriggers = 1;
    if (card.seal === "Red") totalTriggers += 1;

    for (let i = 0; i < state.jokers.length; i++) {
      const resolved = resolvedSlots[i];
      if (!resolved) continue;
      const behavior = JOKER_REGISTRY[resolved.target.id];
      if (!behavior?.queryScoredRetriggers) continue;
      const ctx: JokerContext = {
        state,
        rng,
        events,
        evalOptions: evalOpts,
        probMultiplier,
        playedCards,
        evaluation,
        firstScoredCardUid,
        firstScoredFaceUid,
        isCopy: resolved.isCopy,
        slotIndex: i,
        sourceLabel: data.jokersById[state.jokers[i]!.id]?.name_en ?? state.jokers[i]!.id,
      };
      totalTriggers += behavior.queryScoredRetriggers(resolved.target, card, ctx);
    }

    for (let trig = 1; trig <= totalTriggers; trig++) {
      let dc = 0;
      let dm = 0;
      let xm = 1;
      let d$ = 0;
      const notes: string[] = [];

      // 3.1 Base Chips (+ Hiker permaChips)
      const baseC = cardBaseChips(card) + card.permaChips;
      chips += baseC;
      dc += baseC;

      // 3.2 Card Modifiers: Enhancement -> Seal (Gold) -> Edition
      if (card.enhancement === "Bonus") {
        chips += 30;
        dc += 30;
      } else if (card.enhancement === "Mult") {
        mult += 4;
        dm += 4;
      } else if (card.enhancement === "Glass") {
        mult *= 2;
        xm *= 2;
      } else if (card.enhancement === "Lucky") {
        let luckyHit = false;
        if (rng.rollListed("lucky_mult", 1, 5, probMultiplier)) {
          mult += 20;
          dm += 20;
          notes.push("Lucky +20 Mult");
          luckyHit = true;
        }
        if (rng.rollListed("lucky_money", 1, 15, probMultiplier)) {
          state.money += 20;
          d$ += 20;
          notes.push("Lucky +$20");
          luckyHit = true;
        }
        if (luckyHit) {
          for (const j of state.jokers) {
            if (!j.debuffed && j.id === "j_lucky_cat") {
              const cur = typeof j.state["xMult"] === "number" ? j.state["xMult"] : 1;
              j.state["xMult"] = Math.round((cur + 0.25) * 100) / 100;
              events.push({ type: "JOKER_TRIGGERED", jokerName: "Lucky Cat", phase: "OnScored", note: `Scaled to X${j.state["xMult"]} Mult` });
            }
          }
        }
      }

      if (card.seal === "Gold") {
        state.money += 3;
        d$ += 3;
      }

      if (card.edition === "Foil") {
        chips += 50;
        dc += 50;
      } else if (card.edition === "Holographic") {
        mult += 10;
        dm += 10;
      } else if (card.edition === "Polychrome") {
        mult *= 1.5;
        xm *= 1.5;
      }

      events.push({
        type: "CARD_SCORED",
        cardLabel: cardShortLabel(card),
        triggerIndex: trig,
        chipsDelta: dc,
        multDelta: dm,
        multFactor: xm,
        moneyDelta: d$,
        note: notes.length > 0 ? notes.join(", ") : undefined,
      });

      // 3.3 'On Scored' Jokers (left to right)
      for (let i = 0; i < state.jokers.length; i++) {
        const resolved = resolvedSlots[i];
        if (!resolved) continue;
        const behavior = JOKER_REGISTRY[resolved.target.id];
        if (!behavior?.onCardScored) continue;
        const jName = data.jokersById[state.jokers[i]!.id]?.name_en ?? state.jokers[i]!.id;
        const ctx: JokerContext = {
          state,
          rng,
          events,
          evalOptions: evalOpts,
          probMultiplier,
          playedCards,
          evaluation,
          card,
          firstScoredCardUid,
          firstScoredFaceUid,
          isCopy: resolved.isCopy,
          slotIndex: i,
          sourceLabel: jName,
        };
        const res = behavior.onCardScored(resolved.target, ctx);
        const applied = applyContrib(res);
        if (applied.dc || applied.dm || applied.xm !== 1 || applied.d$ || res?.note) {
          events.push({
            type: "JOKER_TRIGGERED",
            jokerName: jName,
            phase: "OnScored",
            chipsDelta: applied.dc || undefined,
            multDelta: applied.dm || undefined,
            multFactor: applied.xm !== 1 ? applied.xm : undefined,
            moneyDelta: applied.d$ || undefined,
            note: res?.note,
          });
        }
      }
    }

    // Double or Nothing challenge: scored card becomes permanently debuffed
    if (state.challengeRules?.doubleOrNothing) {
      card.permanentlyDebuffed = true;
      card.debuffed = true;
      const fd = state.fullDeck.find((x) => x.uid === card.uid);
      if (fd) {
        fd.permanentlyDebuffed = true;
        fd.debuffed = true;
      }
    }
  }

  // Phase 4: Held-in-Hand Cards (left to right) + additive retriggers
  applyBlindDebuffs(state);
  const raisedFistTargetUid = findRaisedFistTargetUid(rs.hand);

  for (const card of rs.hand) {
    if (card.debuffed) continue;

    let totalTriggers = 1;
    if (card.seal === "Red") totalTriggers += 1;
    for (let i = 0; i < state.jokers.length; i++) {
      const resolved = resolvedSlots[i];
      if (!resolved) continue;
      const behavior = JOKER_REGISTRY[resolved.target.id];
      if (!behavior?.queryHeldRetriggers) continue;
      const ctx: JokerContext = {
        state,
        rng,
        events,
        evalOptions: evalOpts,
        probMultiplier,
        playedCards,
        evaluation,
        isCopy: resolved.isCopy,
        slotIndex: i,
        sourceLabel: data.jokersById[state.jokers[i]!.id]?.name_en ?? state.jokers[i]!.id,
      };
      totalTriggers += behavior.queryHeldRetriggers(resolved.target, card, ctx);
    }

    for (let trig = 1; trig <= totalTriggers; trig++) {
      if (card.enhancement === "Steel") {
        mult *= 1.5;
        events.push({
          type: "CARD_HELD_TRIGGERED",
          cardLabel: cardShortLabel(card),
          triggerIndex: trig,
          multDelta: 0,
          multFactor: 1.5,
          moneyDelta: 0,
          note: "Steel",
        });
      }

      for (let i = 0; i < state.jokers.length; i++) {
        const resolved = resolvedSlots[i];
        if (!resolved) continue;
        const behavior = JOKER_REGISTRY[resolved.target.id];
        if (!behavior?.onCardHeld) continue;
        const jName = data.jokersById[state.jokers[i]!.id]?.name_en ?? state.jokers[i]!.id;
        const ctx: JokerContext = {
          state,
          rng,
          events,
          evalOptions: evalOpts,
          probMultiplier,
          playedCards,
          evaluation,
          card,
          raisedFistTargetUid,
          isCopy: resolved.isCopy,
          slotIndex: i,
          sourceLabel: jName,
        };
        const res = behavior.onCardHeld(resolved.target, ctx);
        const applied = applyContrib(res);
        if (applied.dc || applied.dm || applied.xm !== 1 || applied.d$) {
          events.push({
            type: "JOKER_TRIGGERED",
            jokerName: jName,
            phase: "OnHeld",
            chipsDelta: applied.dc || undefined,
            multDelta: applied.dm || undefined,
            multFactor: applied.xm !== 1 ? applied.xm : undefined,
            moneyDelta: applied.d$ || undefined,
          });
        }
      }
    }
  }

  // Phase 5: Joker Editions & Independent Jokers (left to right)
  for (let i = 0; i < state.jokers.length; i++) {
    const joker = state.jokers[i]!;
    const jName = data.jokersById[joker.id]?.name_en ?? joker.id;

    if (!joker.debuffed) {
      if (joker.edition === "Foil") {
        chips += 50;
        events.push({ type: "JOKER_TRIGGERED", jokerName: jName, phase: "Edition", chipsDelta: 50, note: "Foil" });
      } else if (joker.edition === "Holographic") {
        mult += 10;
        events.push({ type: "JOKER_TRIGGERED", jokerName: jName, phase: "Edition", multDelta: 10, note: "Holographic" });
      }

      const resolved = resolvedSlots[i];
      if (resolved) {
        const behavior = JOKER_REGISTRY[resolved.target.id];
        if (behavior?.onIndependent) {
          const ctx: JokerContext = {
            state,
            rng,
            events,
            evalOptions: evalOpts,
            probMultiplier,
            playedCards,
            evaluation,
            bossTriggeredThisHand,
            isCopy: resolved.isCopy,
            slotIndex: i,
            sourceLabel: jName,
          };
          const res = behavior.onIndependent(resolved.target, ctx);
          const applied = applyContrib(res);
          if (applied.dc || applied.dm || applied.xm !== 1 || applied.d$) {
            events.push({
              type: "JOKER_TRIGGERED",
              jokerName: jName,
              phase: "Independent",
              chipsDelta: applied.dc || undefined,
              multDelta: applied.dm || undefined,
              multFactor: applied.xm !== 1 ? applied.xm : undefined,
              moneyDelta: applied.d$ || undefined,
            });
          }
        }
      }
    }

    // 5.3 On Other Jokers (Baseball Card triggers even if `joker` is debuffed)
    for (let k = 0; k < state.jokers.length; k++) {
      const otherResolved = resolvedSlots[k];
      if (!otherResolved) continue;
      const otherBehavior = JOKER_REGISTRY[otherResolved.target.id];
      if (!otherBehavior?.onOtherJoker) continue;
      const kName = data.jokersById[state.jokers[k]!.id]?.name_en ?? state.jokers[k]!.id;
      const ctx: JokerContext = {
        state,
        rng,
        events,
        evalOptions: evalOpts,
        probMultiplier,
        playedCards,
        evaluation,
        otherJoker: joker,
        isCopy: otherResolved.isCopy,
        slotIndex: k,
        sourceLabel: kName,
      };
      const res = otherBehavior.onOtherJoker(otherResolved.target, ctx);
      const applied = applyContrib(res);
      if (applied.xm !== 1) {
        events.push({
          type: "JOKER_TRIGGERED",
          jokerName: kName,
          phase: "OnOtherJoker",
          multFactor: applied.xm,
          note: `on ${jName}`,
        });
      }
    }

    // 5.4 Post-edition: Polychrome
    if (!joker.debuffed && joker.edition === "Polychrome") {
      mult *= 1.5;
      events.push({ type: "JOKER_TRIGGERED", jokerName: jName, phase: "Edition", multFactor: 1.5, note: "Polychrome" });
    }
  }

  // Phase 6: Consumables (Observatory Voucher)
  if (state.vouchers.includes("v_observatory")) {
    const planetName = data.pokerHandsByName[evaluation.handName].planet;
    for (const cons of state.consumables) {
      if (cons.kind !== "Planet") continue;
      const cDef = data.consumablesById[cons.id];
      if (cDef && cDef.name_en === planetName) {
        mult *= 1.5;
        events.push({ type: "CONSUMABLE_SCORED", name: cDef.name_en, multFactor: 1.5 });
      }
    }
  }

  // Rich get Richer challenge: Chips cannot exceed current $
  if (state.challengeRules?.chipsCappedByMoney) {
    chips = Math.min(chips, Math.max(0, state.money));
  }

  // Phase 7: Final Score & Plasma Deck Balance
  let handScore: number;
  if (state.config.deckId === "b_plasma") {
    const balanced = Math.floor((chips + mult) / 2);
    events.push({ type: "PLASMA_BALANCED", beforeChips: chips, beforeMult: mult, balanced });
    chips = balanced;
    mult = balanced;
    handScore = balanced * balanced;
  } else {
    handScore = Math.floor(chips * mult);
  }

  rs.roundScore += handScore;
  events.push({
    type: "HAND_SCORED",
    chips,
    mult,
    handScore,
    roundScore: rs.roundScore,
    targetScore: rs.blind.targetScore,
  });

  // Phase 8: Post-score Glass Shatter + After-Hand Joker decay (Ice Cream, Seltzer, Sixth Sense)
  const destroyedUids: string[] = [];
  for (const glassCard of scoredGlassCards) {
    if (rng.rollListed(`glass_${glassCard.uid}`, 1, 4, probMultiplier)) {
      destroyedUids.push(glassCard.uid);
      notifyPlayingCardDestroyed(state, glassCard, false, events);
      events.push({
        type: "CARD_DESTROYED",
        cardLabel: cardShortLabel(glassCard),
        reason: "Glass card shattered (1 in 4)",
      });
    }
  }

  const destroyedJokerUids = new Set<string>();
  for (let i = 0; i < state.jokers.length; i++) {
    const j = state.jokers[i]!;
    if (j.debuffed) continue;
    const beh = JOKER_REGISTRY[j.id];
    if (!beh?.onAfterHand) continue;
    const res = beh.onAfterHand(j, {
      state,
      rng,
      events,
      evalOptions: evalOpts,
      probMultiplier,
      playedCards,
      evaluation,
      isCopy: false,
      slotIndex: i,
      sourceLabel: data.jokersById[j.id]?.name_en ?? j.id,
    });
    if (res?.destroy && !j.stickers.includes("Eternal")) {
      destroyedJokerUids.add(j.uid);
    }
  }
  if (destroyedJokerUids.size > 0) {
    state.jokers = state.jokers.filter((j) => !destroyedJokerUids.has(j.uid));
  }

  return {
    handScore,
    chips,
    mult,
    handName: evaluation.handName,
    displayName: evaluation.displayName,
    blocked: false,
    destroyedUids,
  };
}
