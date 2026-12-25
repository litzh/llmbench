// Jokers #1 through #75 (100% aligned with data/jokers.json)

import { getGameData } from "../../data/loader.ts";
import {
  createJokerInstance,
  getEffectiveJokerSlots,
  notifyPlayingCardsAdded,
  notifyPlayingCardDestroyed,
  pickRandomPoolJoker,
} from "../consumables.ts";
import { cardBaseChips, cardMatchesSuit, isEvenRank, isFaceCard, isOddRank } from "../hands.ts";
import { calcSellValue, getDiscountPercent } from "../pricing.ts";
import { RANKS, SUITS, type PlayingCard } from "../types.ts";
import { getNumState, spawnRandomSpectralIfRoom, spawnRandomTarotIfRoom, type JokerBehavior } from "./types.ts";

export const JOKERS_PART_1: Record<string, JokerBehavior> = {
  // #1 Joker
  j_joker: {
    onIndependent: () => ({ mult: 4 }),
  },
  // #2 Greedy Joker
  j_greedy_joker: {
    onCardScored: (_j, ctx) =>
      ctx.card && cardMatchesSuit(ctx.card, "Diamonds", ctx.evalOptions.smeared) ? { mult: 3 } : undefined,
  },
  // #3 Lusty Joker
  j_lusty_joker: {
    onCardScored: (_j, ctx) =>
      ctx.card && cardMatchesSuit(ctx.card, "Hearts", ctx.evalOptions.smeared) ? { mult: 3 } : undefined,
  },
  // #4 Wrathful Joker
  j_wrathful_joker: {
    onCardScored: (_j, ctx) =>
      ctx.card && cardMatchesSuit(ctx.card, "Spades", ctx.evalOptions.smeared) ? { mult: 3 } : undefined,
  },
  // #5 Gluttonous Joker
  j_gluttenous_joker: {
    onCardScored: (_j, ctx) =>
      ctx.card && cardMatchesSuit(ctx.card, "Clubs", ctx.evalOptions.smeared) ? { mult: 3 } : undefined,
  },
  // #6 Jolly Joker
  j_jolly: {
    onIndependent: (_j, ctx) => (ctx.evaluation?.contains.has("Pair") ? { mult: 8 } : undefined),
  },
  // #7 Zany Joker
  j_zany: {
    onIndependent: (_j, ctx) => (ctx.evaluation?.contains.has("Three of a Kind") ? { mult: 12 } : undefined),
  },
  // #8 Mad Joker
  j_mad: {
    onIndependent: (_j, ctx) => (ctx.evaluation?.contains.has("Two Pair") ? { mult: 10 } : undefined),
  },
  // #9 Crazy Joker
  j_crazy: {
    onIndependent: (_j, ctx) => (ctx.evaluation?.contains.has("Straight") ? { mult: 12 } : undefined),
  },
  // #10 Droll Joker
  j_droll: {
    onIndependent: (_j, ctx) => (ctx.evaluation?.contains.has("Flush") ? { mult: 10 } : undefined),
  },
  // #11 Sly Joker
  j_sly: {
    onIndependent: (_j, ctx) => (ctx.evaluation?.contains.has("Pair") ? { chips: 50 } : undefined),
  },
  // #12 Wily Joker
  j_wily: {
    onIndependent: (_j, ctx) => (ctx.evaluation?.contains.has("Three of a Kind") ? { chips: 100 } : undefined),
  },
  // #13 Clever Joker
  j_clever: {
    onIndependent: (_j, ctx) => (ctx.evaluation?.contains.has("Two Pair") ? { chips: 80 } : undefined),
  },
  // #14 Devious Joker
  j_devious: {
    onIndependent: (_j, ctx) => (ctx.evaluation?.contains.has("Straight") ? { chips: 100 } : undefined),
  },
  // #15 Crafty Joker
  j_crafty: {
    onIndependent: (_j, ctx) => (ctx.evaluation?.contains.has("Flush") ? { chips: 80 } : undefined),
  },
  // #16 Half Joker
  j_half: {
    onIndependent: (_j, ctx) => ((ctx.playedCards?.length ?? 99) <= 3 ? { mult: 20 } : undefined),
  },
  // #17 Joker Stencil
  j_stencil: {
    onIndependent: (_j, ctx) => {
      const nonStencil = ctx.state.jokers.filter((j) => j.id !== "j_stencil").length;
      const mult = Math.max(1, getEffectiveJokerSlots(ctx.state) - nonStencil);
      return mult > 1 ? { xMult: mult } : undefined;
    },
  },
  // #18 Four Fingers (passive)
  j_four_fingers: {},
  // #19 Mime
  j_mime: {
    queryHeldRetriggers: () => 1,
  },
  // #20 Credit Card (passive)
  j_credit_card: {},
  // #21 Ceremonial Dagger
  j_ceremonial: {
    onBlindSelect: (joker, ctx) => {
      if (ctx.isCopy) return;
      const idx = ctx.state.jokers.findIndex((j) => j.uid === joker.uid);
      if (idx === -1 || idx + 1 >= ctx.state.jokers.length) return;
      const right = ctx.state.jokers[idx + 1]!;
      if (right.stickers.includes("Eternal")) return; // Cannot destroy Eternal
      const data = getGameData();
      const sellVal = calcSellValue({
        baseCost: data.jokersById[right.id]?.cost ?? 4,
        edition: right.edition,
        inflationCount: ctx.state.inflationCount,
        discountPercent: getDiscountPercent(ctx.state.vouchers),
        isRental: right.stickers.includes("Rental"),
        extraSellValue: right.extraSellValue,
      });
      ctx.state.jokers.splice(idx + 1, 1);
      const nextMult = getNumState(joker, "mult", 0) + sellVal * 2;
      joker.state["mult"] = nextMult;
      ctx.events.push({
        type: "JOKER_TRIGGERED",
        jokerName: ctx.sourceLabel,
        phase: "OnBlindSelect",
        note: `Destroyed ${data.jokersById[right.id]?.name_en ?? right.id}, Mult -> +${nextMult}`,
      });
    },
    onIndependent: (joker) => {
      const m = getNumState(joker, "mult", 0);
      return m > 0 ? { mult: m } : undefined;
    },
  },
  // #22 Banner
  j_banner: {
    onIndependent: (_j, ctx) => {
      const left = ctx.state.roundState?.discardsLeft ?? 0;
      return left > 0 ? { chips: 30 * left } : undefined;
    },
  },
  // #23 Mystic Summit
  j_mystic_summit: {
    onIndependent: (_j, ctx) => ((ctx.state.roundState?.discardsLeft ?? 1) === 0 ? { mult: 15 } : undefined),
  },
  // #24 Marble Joker
  j_marble: {
    onBlindSelect: (_j, ctx) => {
      const stone: PlayingCard = {
        uid: `c_${ctx.state.nextUid++}`,
        rank: ctx.rng.pick("marble_r", RANKS),
        suit: ctx.rng.pick("marble_s", SUITS),
        enhancement: "Stone",
        edition: "Base",
        seal: null,
        permaChips: 0,
        debuffed: false,
        permanentlyDebuffed: false,
        faceDown: false,
        forceSelected: false,
        playedThisAnte: false,
      };
      ctx.state.fullDeck.push(stone);
      if (ctx.state.roundState) ctx.state.roundState.drawPile.push({ ...stone });
      notifyPlayingCardsAdded(ctx.state, 1, ctx.events);
      ctx.events.push({ type: "JOKER_TRIGGERED", jokerName: ctx.sourceLabel, phase: "OnBlindSelect", note: "Added Stone card to deck" });
    },
  },
  // #25 Loyalty Card
  j_loyalty_card: {
    onIndependent: (joker, ctx) => {
      const rem = getNumState(joker, "remaining", 5);
      if (!ctx.isCopy) {
        if (rem <= 0) {
          joker.state["remaining"] = 5;
          return { xMult: 4 };
        }
        joker.state["remaining"] = rem - 1;
        return undefined;
      }
      // Copy checks if active right now (rem === 0 before decrement or just triggered -> rem === 5)
      return rem === 0 ? { xMult: 4 } : undefined;
    },
  },
  // #26 8 Ball
  j_8_ball: {
    onCardScored: (_j, ctx) => {
      if (!ctx.card || ctx.card.enhancement === "Stone" || ctx.card.rank !== "8") return;
      if (ctx.rng.rollListed("8_ball", 1, 4, ctx.probMultiplier)) {
        spawnRandomTarotIfRoom(ctx.state, ctx.rng, "8_ball_tarot", ctx.events, ctx.sourceLabel);
      }
    },
  },
  // #27 Misprint
  j_misprint: {
    onIndependent: (_j, ctx) => {
      const val = ctx.rng.nextInt("misprint", 0, 23);
      return val > 0 ? { mult: val } : undefined;
    },
  },
  // #28 Dusk
  j_dusk: {
    queryScoredRetriggers: (_j, _c, ctx) => ((ctx.state.roundState?.handsLeft ?? 1) === 0 ? 1 : 0),
  },
  // #29 Raised Fist
  j_raised_fist: {
    onCardHeld: (_j, ctx) => {
      if (!ctx.card || ctx.card.uid !== ctx.raisedFistTargetUid) return;
      return { mult: 2 * cardBaseChips(ctx.card) };
    },
  },
  // #30 Chaos the Clown (passive)
  j_chaos: {},
  // #31 Fibonacci
  j_fibonacci: {
    onCardScored: (_j, ctx) => {
      const c = ctx.card;
      if (!c || c.enhancement === "Stone") return;
      if (c.rank === "A" || c.rank === "2" || c.rank === "3" || c.rank === "5" || c.rank === "8") {
        return { mult: 8 };
      }
    },
  },
  // #32 Steel Joker
  j_steel_joker: {
    onIndependent: (_j, ctx) => {
      const count = ctx.state.fullDeck.filter((c) => c.enhancement === "Steel").length;
      const x = Math.round((1 + 0.2 * count) * 100) / 100;
      return x > 1 ? { xMult: x } : undefined;
    },
  },
  // #33 Scary Face
  j_scary_face: {
    onCardScored: (_j, ctx) =>
      ctx.card && isFaceCard(ctx.card, Boolean(ctx.evalOptions.pareidolia)) ? { chips: 30 } : undefined,
  },
  // #34 Abstract Joker
  j_abstract: {
    onIndependent: (_j, ctx) => ({ mult: 3 * ctx.state.jokers.length }),
  },
  // #35 Delayed Gratification
  j_delayed_grat: {
    onEndOfRoundCash: (_j, state) => {
      const rs = state.roundState;
      if (!rs || rs.discardsUsedThisRound > 0) return 0;
      return rs.discardsLeft * 2;
    },
  },
  // #36 Hack
  j_hack: {
    queryScoredRetriggers: (_j, card) => {
      if (card.enhancement === "Stone") return 0;
      return card.rank === "2" || card.rank === "3" || card.rank === "4" || card.rank === "5" ? 1 : 0;
    },
  },
  // #37 Pareidolia (passive)
  j_pareidolia: {},
  // #38 Gros Michel
  j_gros_michel: {
    onIndependent: () => ({ mult: 15 }),
    onEndOfRoundUpdate: (joker, state, rng, events) => {
      const probMult = Math.pow(2, state.jokers.filter((j) => j.id === "j_oops" && !j.debuffed).length);
      if (rng.rollListed(`gros_michel_${joker.uid}`, 1, 6, probMult)) {
        state.grosMichelExtinct = true;
        events.push({ type: "INFO", message: "Gros Michel went extinct! (1 in 6)" });
        return { destroy: true };
      }
      return {};
    },
  },
  // #39 Even Steven
  j_even_steven: {
    onCardScored: (_j, ctx) => (ctx.card && isEvenRank(ctx.card) ? { mult: 4 } : undefined),
  },
  // #40 Odd Todd
  j_odd_todd: {
    onCardScored: (_j, ctx) => (ctx.card && isOddRank(ctx.card) ? { chips: 31 } : undefined),
  },
  // #41 Scholar
  j_scholar: {
    onCardScored: (_j, ctx) =>
      ctx.card && ctx.card.enhancement !== "Stone" && ctx.card.rank === "A" ? { chips: 20, mult: 4 } : undefined,
  },
  // #42 Business Card
  j_business: {
    onCardScored: (_j, ctx) => {
      if (!ctx.card || !isFaceCard(ctx.card, Boolean(ctx.evalOptions.pareidolia))) return;
      if (ctx.rng.rollListed("business_card", 1, 2, ctx.probMultiplier)) {
        return { money: 2 };
      }
    },
  },
  // #43 Supernova
  j_supernova: {
    onIndependent: (_j, ctx) => {
      if (!ctx.evaluation) return;
      const cnt = ctx.state.handLevels[ctx.evaluation.handName].playedCount;
      return cnt > 0 ? { mult: cnt } : undefined;
    },
  },
  // #44 Ride the Bus
  j_ride_the_bus: {
    onPlayed: (joker, ctx) => {
      if (ctx.isCopy || !ctx.evaluation) return;
      const hasScoringFace = ctx.evaluation.scoringCards.some((c) =>
        isFaceCard(c, Boolean(ctx.evalOptions.pareidolia)),
      );
      if (hasScoringFace) {
        joker.state["mult"] = 0;
        ctx.events.push({ type: "JOKER_TRIGGERED", jokerName: ctx.sourceLabel, phase: "OnPlayed", note: "Reset to +0 Mult" });
      } else {
        const next = getNumState(joker, "mult", 0) + 1;
        joker.state["mult"] = next;
        ctx.events.push({ type: "JOKER_TRIGGERED", jokerName: ctx.sourceLabel, phase: "OnPlayed", note: `Scaled to +${next} Mult` });
      }
    },
    onIndependent: (joker) => {
      const m = getNumState(joker, "mult", 0);
      return m > 0 ? { mult: m } : undefined;
    },
  },
  // #45 Space Joker
  j_space: {
    onPlayed: (_j, ctx) => {
      if (!ctx.evaluation) return;
      if (ctx.rng.rollListed(`space_joker_${ctx.sourceLabel}`, 1, 4, ctx.probMultiplier)) {
        const hl = ctx.state.handLevels[ctx.evaluation.handName];
        hl.level += 1;
        ctx.events.push({ type: "LEVEL_UP", handName: ctx.evaluation.handName, newLevel: hl.level });
      }
    },
  },
  // #46 Egg
  j_egg: {
    onEndOfRoundUpdate: (joker, _s, _rng, events) => {
      joker.extraSellValue += 3;
      events.push({ type: "INFO", message: `Egg gained +$3 sell value` });
      return {};
    },
  },
  // #47 Burglar
  j_burglar: {
    onBlindSelect: (_j, ctx) => {
      if (!ctx.state.roundState) return;
      ctx.state.roundState.handsLeft += 3;
      ctx.state.roundState.discardsLeft = 0;
      ctx.events.push({ type: "JOKER_TRIGGERED", jokerName: ctx.sourceLabel, phase: "OnBlindSelect", note: "+3 Hands, 0 Discards" });
    },
  },
  // #48 Blackboard
  j_blackboard: {
    onIndependent: (_j, ctx) => {
      const hand = ctx.state.roundState?.hand ?? [];
      const allBlack = hand.every((c) => {
        if (c.enhancement === "Stone") return false;
        if (c.enhancement === "Wild" && !c.debuffed) return true;
        return c.suit === "Spades" || c.suit === "Clubs";
      });
      return allBlack ? { xMult: 3 } : undefined;
    },
  },
  // #49 Runner
  j_runner: {
    onPlayed: (joker, ctx) => {
      if (ctx.isCopy || !ctx.evaluation?.contains.has("Straight")) return;
      const next = getNumState(joker, "chips", 0) + 15;
      joker.state["chips"] = next;
      ctx.events.push({ type: "JOKER_TRIGGERED", jokerName: ctx.sourceLabel, phase: "OnPlayed", note: `Scaled to +${next} Chips` });
    },
    onIndependent: (joker) => {
      const c = getNumState(joker, "chips", 0);
      return c > 0 ? { chips: c } : undefined;
    },
  },
  // #50 Ice Cream
  j_ice_cream: {
    onIndependent: (joker) => {
      const c = getNumState(joker, "chips", 100);
      return c > 0 ? { chips: c } : undefined;
    },
    onAfterHand: (joker, ctx) => {
      if (ctx.isCopy) return;
      const next = getNumState(joker, "chips", 100) - 5;
      joker.state["chips"] = next;
      if (next <= 0) {
        ctx.events.push({ type: "INFO", message: "Ice Cream melted!" });
        return { destroy: true };
      }
    },
  },
  // #51 DNA
  j_dna: {
    onPlayed: (_j, ctx) => {
      const rs = ctx.state.roundState;
      if (!rs || rs.handsPlayedThisRound !== 1 || !ctx.playedCards || ctx.playedCards.length !== 1) return;
      const src = ctx.playedCards[0]!;
      const copy: PlayingCard = { ...src, uid: `c_${ctx.state.nextUid++}`, faceDown: false, forceSelected: false };
      ctx.state.fullDeck.push(copy);
      rs.hand.push({ ...copy });
      notifyPlayingCardsAdded(ctx.state, 1, ctx.events);
      ctx.events.push({ type: "JOKER_TRIGGERED", jokerName: ctx.sourceLabel, phase: "OnPlayed", note: `Copied ${src.rank} of ${src.suit}` });
    },
  },
  // #52 Splash (passive)
  j_splash: {},
  // #53 Blue Joker
  j_blue_joker: {
    onIndependent: (_j, ctx) => {
      const rem = ctx.state.roundState?.drawPile.length ?? 0;
      return rem > 0 ? { chips: 2 * rem } : undefined;
    },
  },
  // #54 Sixth Sense
  j_sixth_sense: {
    onAfterHand: (_j, ctx) => {
      const rs = ctx.state.roundState;
      if (ctx.isCopy || !rs || rs.handsPlayedThisRound !== 1 || !ctx.playedCards || ctx.playedCards.length !== 1) return;
      const c = ctx.playedCards[0]!;
      if (c.enhancement !== "Stone" && c.rank === "6") {
        ctx.state.fullDeck = ctx.state.fullDeck.filter((x) => x.uid !== c.uid);
        rs.discardPile = rs.discardPile.filter((x) => x.uid !== c.uid);
        notifyPlayingCardDestroyed(ctx.state, c, false, ctx.events);
        ctx.events.push({ type: "CARD_DESTROYED", cardLabel: `${c.rank}${c.suit[0]}`, reason: "Sixth Sense" });
        spawnRandomSpectralIfRoom(ctx.state, ctx.rng, "sixth_sense_sp", ctx.events, ctx.sourceLabel);
      }
    },
  },
  // #55 Constellation
  j_constellation: {
    onIndependent: (joker) => {
      const x = getNumState(joker, "xMult", 1);
      return x > 1 ? { xMult: x } : undefined;
    },
  },
  // #56 Hiker
  j_hiker: {
    onCardScored: (_j, ctx) => {
      if (!ctx.card) return;
      ctx.card.permaChips += 5;
      const fd = ctx.state.fullDeck.find((c) => c.uid === ctx.card!.uid);
      if (fd) fd.permaChips += 5;
      return { note: "+5 permanent Chips" };
    },
  },
  // #57 Faceless Joker
  j_faceless: {
    onDiscard: (_j, discarded, ctx) => {
      const faces = discarded.filter((c) => isFaceCard(c, Boolean(ctx.evalOptions.pareidolia))).length;
      if (faces >= 3) {
        ctx.state.money += 5;
        ctx.events.push({ type: "JOKER_TRIGGERED", jokerName: ctx.sourceLabel, phase: "OnDiscard", moneyDelta: 5 });
      }
    },
  },
  // #58 Green Joker
  j_green_joker: {
    onPlayed: (joker, ctx) => {
      if (ctx.isCopy) return;
      const next = getNumState(joker, "mult", 0) + 1;
      joker.state["mult"] = next;
      ctx.events.push({ type: "JOKER_TRIGGERED", jokerName: ctx.sourceLabel, phase: "OnPlayed", note: `Scaled to +${next} Mult` });
    },
    onDiscard: (joker, _d, ctx) => {
      if (ctx.isCopy) return;
      joker.state["mult"] = Math.max(0, getNumState(joker, "mult", 0) - 1);
    },
    onIndependent: (joker) => {
      const m = getNumState(joker, "mult", 0);
      return m > 0 ? { mult: m } : undefined;
    },
  },
  // #59 Superposition
  j_superposition: {
    onIndependent: (_j, ctx) => {
      if (!ctx.evaluation?.contains.has("Straight")) return;
      const hasAce = (ctx.playedCards ?? []).some((c) => c.enhancement !== "Stone" && c.rank === "A");
      if (hasAce) {
        spawnRandomTarotIfRoom(ctx.state, ctx.rng, "superposition", ctx.events, ctx.sourceLabel);
      }
    },
  },
  // #60 To Do List
  j_todo_list: {
    onPlayed: (_j, ctx) => {
      if (ctx.evaluation && ctx.evaluation.handName === ctx.state.rotating.todoHand) {
        ctx.state.money += 4;
        ctx.events.push({ type: "JOKER_TRIGGERED", jokerName: ctx.sourceLabel, phase: "OnPlayed", moneyDelta: 4 });
      }
    },
  },
  // #61 Cavendish
  j_cavendish: {
    onIndependent: () => ({ xMult: 3 }),
    onEndOfRoundUpdate: (joker, state, rng, events) => {
      const probMult = Math.pow(2, state.jokers.filter((j) => j.id === "j_oops" && !j.debuffed).length);
      if (rng.rollListed(`cavendish_${joker.uid}`, 1, 1000, probMult)) {
        events.push({ type: "INFO", message: "Cavendish went extinct! (1 in 1000)" });
        return { destroy: true };
      }
      return {};
    },
  },
  // #62 Card Sharp
  j_card_sharp: {
    onIndependent: (_j, ctx) => {
      const rs = ctx.state.roundState;
      if (!rs || !ctx.evaluation) return;
      // playedHandTypesThisRound already includes current hand, so count >= 2 means previously played this round
      const times = rs.playedHandTypesThisRound.filter((h) => h === ctx.evaluation!.handName).length;
      return times >= 2 ? { xMult: 3 } : undefined;
    },
  },
  // #63 Red Card
  j_red_card: {
    onPackSkipped: (joker, ctx) => {
      if (ctx.isCopy) return;
      const next = getNumState(joker, "mult", 0) + 3;
      joker.state["mult"] = next;
      ctx.events.push({ type: "JOKER_TRIGGERED", jokerName: ctx.sourceLabel, phase: "OnPackSkip", note: `Scaled to +${next} Mult` });
    },
    onIndependent: (joker) => {
      const m = getNumState(joker, "mult", 0);
      return m > 0 ? { mult: m } : undefined;
    },
  },
  // #64 Madness
  j_madness: {
    onBlindSelect: (joker, ctx) => {
      if (ctx.isCopy || !ctx.state.roundState || ctx.state.roundState.blind.slot === 2) return; // Small/Big only!
      const next = Math.round((getNumState(joker, "xMult", 1) + 0.5) * 100) / 100;
      joker.state["xMult"] = next;
      const destructible = ctx.state.jokers.filter((j) => j.uid !== joker.uid && !j.stickers.includes("Eternal"));
      if (destructible.length > 0) {
        const victim = ctx.rng.pick("madness_victim", destructible);
        ctx.state.jokers = ctx.state.jokers.filter((j) => j.uid !== victim.uid);
        ctx.events.push({
          type: "JOKER_TRIGGERED",
          jokerName: ctx.sourceLabel,
          phase: "OnBlindSelect",
          note: `Scaled to X${next} Mult & destroyed ${getGameData().jokersById[victim.id]?.name_en ?? victim.id}`,
        });
      } else {
        ctx.events.push({ type: "JOKER_TRIGGERED", jokerName: ctx.sourceLabel, phase: "OnBlindSelect", note: `Scaled to X${next} Mult` });
      }
    },
    onIndependent: (joker) => {
      const x = getNumState(joker, "xMult", 1);
      return x > 1 ? { xMult: x } : undefined;
    },
  },
  // #65 Square Joker
  j_square: {
    onPlayed: (joker, ctx) => {
      if (ctx.isCopy) return;
      if ((ctx.playedCards?.length ?? 0) === 4) {
        const next = getNumState(joker, "chips", 0) + 4;
        joker.state["chips"] = next;
        ctx.events.push({ type: "JOKER_TRIGGERED", jokerName: ctx.sourceLabel, phase: "OnPlayed", note: `Scaled to +${next} Chips` });
      }
    },
    onIndependent: (joker) => {
      const c = getNumState(joker, "chips", 0);
      return c > 0 ? { chips: c } : undefined;
    },
  },
  // #66 Séance
  j_seance: {
    onIndependent: (_j, ctx) => {
      if (ctx.evaluation?.handName === "Straight Flush") {
        spawnRandomSpectralIfRoom(ctx.state, ctx.rng, "seance", ctx.events, ctx.sourceLabel);
      }
    },
  },
  // #67 Riff-Raff
  j_riff_raff: {
    onBlindSelect: (_j, ctx) => {
      const cap = getEffectiveJokerSlots(ctx.state);
      const data = getGameData();
      for (let i = 0; i < 2; i++) {
        if (ctx.state.jokers.length >= cap) break;
        const jId = pickRandomPoolJoker(ctx.state, ctx.rng, "riff_raff", "Common");
        ctx.state.jokers.push(createJokerInstance(ctx.state, jId));
        ctx.events.push({
          type: "JOKER_TRIGGERED",
          jokerName: ctx.sourceLabel,
          phase: "OnBlindSelect",
          note: `Created Common Joker: ${data.jokersById[jId]?.name_en ?? jId}`,
        });
      }
    },
  },
  // #68 Vampire
  j_vampire: {
    onPlayed: (joker, ctx) => {
      if (ctx.isCopy || !ctx.evaluation) return;
      let drained = 0;
      for (const c of ctx.evaluation.scoringCards) {
        if (c.enhancement && !c.debuffed) {
          c.enhancement = null;
          const fd = ctx.state.fullDeck.find((x) => x.uid === c.uid);
          if (fd) fd.enhancement = null;
          drained += 1;
        }
      }
      if (drained > 0) {
        const next = Math.round((getNumState(joker, "xMult", 1) + drained * 0.1) * 100) / 100;
        joker.state["xMult"] = next;
        ctx.events.push({ type: "JOKER_TRIGGERED", jokerName: ctx.sourceLabel, phase: "OnPlayed", note: `Drained ${drained} card(s) -> X${next} Mult` });
      }
    },
    onIndependent: (joker) => {
      const x = getNumState(joker, "xMult", 1);
      return x > 1 ? { xMult: x } : undefined;
    },
  },
  // #69 Shortcut (passive)
  j_shortcut: {},
  // #70 Hologram
  j_hologram: {
    onIndependent: (joker) => {
      const x = getNumState(joker, "xMult", 1);
      return x > 1 ? { xMult: x } : undefined;
    },
  },
  // #71 Vagabond
  j_vagabond: {
    onIndependent: (_j, ctx) => {
      if (ctx.state.money <= 4) {
        spawnRandomTarotIfRoom(ctx.state, ctx.rng, "vagabond", ctx.events, ctx.sourceLabel);
      }
    },
  },
  // #72 Baron
  j_baron: {
    onCardHeld: (_j, ctx) =>
      ctx.card && ctx.card.enhancement !== "Stone" && ctx.card.rank === "K" ? { xMult: 1.5 } : undefined,
  },
  // #73 Cloud 9
  j_cloud_9: {
    onEndOfRoundCash: (_j, state) =>
      state.fullDeck.filter((c) => c.enhancement !== "Stone" && c.rank === "9").length,
  },
  // #74 Rocket
  j_rocket: {
    onEndOfRoundCash: (joker) => getNumState(joker, "payout", 1),
    onEndOfRoundUpdate: (joker, _s, _rng, events, wasBoss) => {
      if (wasBoss) {
        const next = getNumState(joker, "payout", 1) + 2;
        joker.state["payout"] = next;
        events.push({ type: "INFO", message: `Rocket payout increased to $${next}` });
      }
      return {};
    },
  },
  // #75 Obelisk
  j_obelisk: {
    onPlayed: (joker, ctx) => {
      if (ctx.isCopy || !ctx.evaluation) return;
      // playedCount was just incremented for current hand; compare pre-play counts!
      const curHand = ctx.evaluation.handName;
      const curPriorCount = ctx.state.handLevels[curHand].playedCount - 1;
      let maxPriorCount = 0;
      for (const [hName, hl] of Object.entries(ctx.state.handLevels)) {
        const prior = hName === curHand ? hl.playedCount - 1 : hl.playedCount;
        if (prior > maxPriorCount) maxPriorCount = prior;
      }
      if (maxPriorCount > 0 && curPriorCount >= maxPriorCount) {
        joker.state["xMult"] = 1;
        ctx.events.push({ type: "JOKER_TRIGGERED", jokerName: ctx.sourceLabel, phase: "OnPlayed", note: "Reset to X1 Mult" });
      } else {
        const next = Math.round((getNumState(joker, "xMult", 1) + 0.2) * 100) / 100;
        joker.state["xMult"] = next;
        ctx.events.push({ type: "JOKER_TRIGGERED", jokerName: ctx.sourceLabel, phase: "OnPlayed", note: `Scaled to X${next} Mult` });
      }
    },
    onIndependent: (joker) => {
      const x = getNumState(joker, "xMult", 1);
      return x > 1 ? { xMult: x } : undefined;
    },
  },
};
