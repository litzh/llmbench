// Jokers #76 through #150 (100% aligned with data/jokers.json)

import { getGameData } from "../../data/loader.ts";
import { disableActiveBossBlind } from "../blinds.ts";
import {
  createConsumableInstance,
  notifyPlayingCardsAdded,
  notifyPlayingCardDestroyed,
} from "../consumables.ts";
import { cardMatchesSuit, evaluatePokerHand, isFaceCard } from "../hands.ts";
import { calcSellValue, getDiscountPercent } from "../pricing.ts";
import { RANKS, SUITS, type JokerInstance, type PlayingCard, type Seal } from "../types.ts";
import { getNumState, spawnRandomTarotIfRoom, type JokerBehavior } from "./types.ts";

const SEALS: Seal[] = ["Gold", "Red", "Blue", "Purple"];

export const JOKERS_PART_2: Record<string, JokerBehavior> = {
  // #76 Midas Mask
  j_midas_mask: {
    onPlayed: (_j, ctx) => {
      if (!ctx.evaluation) return;
      for (const c of ctx.evaluation.scoringCards) {
        if (!c.debuffed && isFaceCard(c, Boolean(ctx.evalOptions.pareidolia))) {
          c.enhancement = "Gold";
          const fd = ctx.state.fullDeck.find((x) => x.uid === c.uid);
          if (fd) fd.enhancement = "Gold";
        }
      }
    },
  },
  // #77 Luchador
  j_luchador: {
    onSelfSold: (_j, ctx) => {
      disableActiveBossBlind(ctx.state, ctx.events, "Luchador");
    },
  },
  // #78 Photograph
  j_photograph: {
    onCardScored: (_j, ctx) =>
      ctx.card && ctx.firstScoredFaceUid === ctx.card.uid ? { xMult: 2 } : undefined,
  },
  // #79 Gift Card
  j_gift: {
    onEndOfRoundUpdate: (_j, state, _rng, events) => {
      for (const j of state.jokers) j.extraSellValue += 1;
      for (const c of state.consumables) c.extraSellValue += 1;
      events.push({ type: "INFO", message: "Gift Card added +$1 sell value to all Jokers and Consumables" });
      return {};
    },
  },
  // #80 Turtle Bean
  j_turtle_bean: {
    onEndOfRoundUpdate: (joker, _s, _rng, events) => {
      const next = getNumState(joker, "handSize", 5) - 1;
      joker.state["handSize"] = next;
      if (next <= 0) {
        events.push({ type: "INFO", message: "Turtle Bean eaten!" });
        return { destroy: true };
      }
      return {};
    },
  },
  // #81 Erosion
  j_erosion: {
    onIndependent: (_j, ctx) => {
      const diff = ctx.state.startingDeckSize - ctx.state.fullDeck.length;
      return diff > 0 ? { mult: diff * 4 } : undefined;
    },
  },
  // #82 Reserved Parking
  j_reserved_parking: {
    onCardHeld: (_j, ctx) => {
      if (!ctx.card || !isFaceCard(ctx.card, Boolean(ctx.evalOptions.pareidolia))) return;
      if (ctx.rng.rollListed("reserved_parking", 1, 2, ctx.probMultiplier)) {
        return { money: 1 };
      }
    },
  },
  // #83 Mail-In Rebate
  j_mail: {
    onDiscard: (_j, discarded, ctx) => {
      const targetRank = ctx.state.rotating.mailRank;
      let earned = 0;
      for (const c of discarded) {
        if (!c.debuffed && c.enhancement !== "Stone" && c.rank === targetRank) {
          earned += 5;
        }
      }
      if (earned > 0) {
        ctx.state.money += earned;
        ctx.events.push({ type: "JOKER_TRIGGERED", jokerName: ctx.sourceLabel, phase: "OnDiscard", moneyDelta: earned });
      }
    },
  },
  // #84 To the Moon (handled in calcInterest)
  j_to_the_moon: {},
  // #85 Hallucination
  j_hallucination: {
    onPackOpened: (_j, ctx) => {
      if (ctx.rng.rollListed("hallucination", 1, 2, ctx.probMultiplier)) {
        spawnRandomTarotIfRoom(ctx.state, ctx.rng, "hallucination_tarot", ctx.events, ctx.sourceLabel);
      }
    },
  },
  // #86 Fortune Teller
  j_fortune_teller: {
    onIndependent: (_j, ctx) => (ctx.state.tarotsUsed > 0 ? { mult: ctx.state.tarotsUsed } : undefined),
  },
  // #87 Juggler (passive +1 hand size)
  j_juggler: {},
  // #88 Drunkard (passive +1 discard)
  j_drunkard: {},
  // #89 Stone Joker
  j_stone: {
    onIndependent: (_j, ctx) => {
      const count = ctx.state.fullDeck.filter((c) => c.enhancement === "Stone").length;
      return count > 0 ? { chips: 25 * count } : undefined;
    },
  },
  // #90 Golden Joker
  j_golden: {
    onEndOfRoundCash: () => 4,
  },
  // #91 Lucky Cat (scaled in scoring.ts when Lucky triggers)
  j_lucky_cat: {
    onIndependent: (joker) => {
      const x = getNumState(joker, "xMult", 1);
      return x > 1 ? { xMult: x } : undefined;
    },
  },
  // #92 Baseball Card
  j_baseball: {
    onOtherJoker: (_j, ctx) => {
      if (!ctx.otherJoker) return;
      const def = getGameData().jokersById[ctx.otherJoker.id];
      return def?.rarity === "Uncommon" ? { xMult: 1.5 } : undefined;
    },
  },
  // #93 Bull
  j_bull: {
    onIndependent: (_j, ctx) => (ctx.state.money > 0 ? { chips: 2 * ctx.state.money } : undefined),
  },
  // #94 Diet Cola
  j_diet_cola: {
    onSelfSold: (_j, ctx) => {
      ctx.state.pendingTags.push("tag_double");
      ctx.events.push({ type: "INFO", message: "Diet Cola created a Double Tag!" });
    },
  },
  // #95 Trading Card
  j_trading: {
    onDiscard: (_j, discarded, ctx) => {
      const rs = ctx.state.roundState;
      if (ctx.isCopy || !rs || rs.discardsUsedThisRound !== 1 || discarded.length !== 1) return;
      const victim = discarded[0]!;
      ctx.state.fullDeck = ctx.state.fullDeck.filter((c) => c.uid !== victim.uid);
      rs.discardPile = rs.discardPile.filter((c) => c.uid !== victim.uid);
      ctx.state.money += 3;
      notifyPlayingCardDestroyed(ctx.state, victim, false, ctx.events);
      ctx.events.push({ type: "CARD_DESTROYED", cardLabel: `${victim.rank}${victim.suit[0]}`, reason: "Trading Card (+$3)" });
    },
  },
  // #96 Flash Card
  j_flash: {
    onShopReroll: (joker, ctx) => {
      if (ctx.isCopy) return;
      const next = getNumState(joker, "mult", 0) + 2;
      joker.state["mult"] = next;
      ctx.events.push({ type: "JOKER_TRIGGERED", jokerName: ctx.sourceLabel, phase: "OnReroll", note: `Scaled to +${next} Mult` });
    },
    onIndependent: (joker) => {
      const m = getNumState(joker, "mult", 0);
      return m > 0 ? { mult: m } : undefined;
    },
  },
  // #97 Popcorn
  j_popcorn: {
    onIndependent: (joker) => {
      const m = getNumState(joker, "mult", 20);
      return m > 0 ? { mult: m } : undefined;
    },
    onEndOfRoundUpdate: (joker, _s, _rng, events) => {
      const next = getNumState(joker, "mult", 20) - 4;
      joker.state["mult"] = next;
      if (next <= 0) {
        events.push({ type: "INFO", message: "Popcorn eaten!" });
        return { destroy: true };
      }
      return {};
    },
  },
  // #98 Spare Trousers
  j_trousers: {
    onPlayed: (joker, ctx) => {
      if (ctx.isCopy || !ctx.evaluation?.contains.has("Two Pair")) return;
      const next = getNumState(joker, "mult", 0) + 2;
      joker.state["mult"] = next;
      ctx.events.push({ type: "JOKER_TRIGGERED", jokerName: ctx.sourceLabel, phase: "OnPlayed", note: `Scaled to +${next} Mult` });
    },
    onIndependent: (joker) => {
      const m = getNumState(joker, "mult", 0);
      return m > 0 ? { mult: m } : undefined;
    },
  },
  // #99 Ancient Joker
  j_ancient: {
    onCardScored: (_j, ctx) =>
      ctx.card && cardMatchesSuit(ctx.card, ctx.state.rotating.ancientSuit, ctx.evalOptions.smeared)
        ? { xMult: 1.5 }
        : undefined,
  },
  // #100 Ramen
  j_ramen: {
    onDiscard: (joker, discarded, ctx) => {
      if (ctx.isCopy) return;
      const next = Math.round((getNumState(joker, "xMult", 2) - 0.01 * discarded.length) * 100) / 100;
      joker.state["xMult"] = next;
      if (next <= 1 && !joker.stickers.includes("Eternal")) {
        ctx.state.jokers = ctx.state.jokers.filter((j) => j.uid !== joker.uid);
        ctx.events.push({ type: "INFO", message: "Ramen eaten!" });
      }
    },
    onIndependent: (joker) => {
      const x = getNumState(joker, "xMult", 2);
      return x > 1 ? { xMult: x } : undefined;
    },
  },
  // #101 Walkie Talkie
  j_walkie_talkie: {
    onCardScored: (_j, ctx) => {
      if (!ctx.card || ctx.card.enhancement === "Stone") return;
      if (ctx.card.rank === "10" || ctx.card.rank === "4") return { chips: 10, mult: 4 };
    },
  },
  // #102 Seltzer
  j_selzer: {
    queryScoredRetriggers: (joker) => (getNumState(joker, "handsLeft", 10) > 0 ? 1 : 0),
    onAfterHand: (joker, ctx) => {
      if (ctx.isCopy) return;
      const next = getNumState(joker, "handsLeft", 10) - 1;
      joker.state["handsLeft"] = next;
      if (next <= 0) {
        ctx.events.push({ type: "INFO", message: "Seltzer drank!" });
        return { destroy: true };
      }
    },
  },
  // #103 Castle
  j_castle: {
    onDiscard: (joker, discarded, ctx) => {
      if (ctx.isCopy) return;
      let matched = 0;
      for (const c of discarded) {
        if (!c.debuffed && cardMatchesSuit(c, ctx.state.rotating.castleSuit, ctx.evalOptions.smeared)) {
          matched += 1;
        }
      }
      if (matched > 0) {
        const next = getNumState(joker, "chips", 0) + matched * 3;
        joker.state["chips"] = next;
        ctx.events.push({ type: "JOKER_TRIGGERED", jokerName: ctx.sourceLabel, phase: "OnDiscard", note: `Scaled to +${next} Chips` });
      }
    },
    onIndependent: (joker) => {
      const c = getNumState(joker, "chips", 0);
      return c > 0 ? { chips: c } : undefined;
    },
  },
  // #104 Smiley Face
  j_smiley: {
    onCardScored: (_j, ctx) =>
      ctx.card && isFaceCard(ctx.card, Boolean(ctx.evalOptions.pareidolia)) ? { mult: 5 } : undefined,
  },
  // #105 Campfire
  j_campfire: {
    onCardSold: (joker, ctx) => {
      if (ctx.isCopy) return;
      const next = Math.round((getNumState(joker, "xMult", 1) + 0.25) * 100) / 100;
      joker.state["xMult"] = next;
      ctx.events.push({ type: "JOKER_TRIGGERED", jokerName: ctx.sourceLabel, phase: "OnSell", note: `Scaled to X${next} Mult` });
    },
    onIndependent: (joker) => {
      const x = getNumState(joker, "xMult", 1);
      return x > 1 ? { xMult: x } : undefined;
    },
    onEndOfRoundUpdate: (joker, _s, _rng, events, wasBoss) => {
      if (wasBoss && getNumState(joker, "xMult", 1) > 1) {
        joker.state["xMult"] = 1;
        events.push({ type: "INFO", message: "Campfire reset to X1 Mult" });
      }
      return {};
    },
  },
  // #106 Golden Ticket
  j_ticket: {
    onCardScored: (_j, ctx) => (ctx.card && ctx.card.enhancement === "Gold" ? { money: 4 } : undefined),
  },
  // #107 Mr. Bones (handled on defeat check in engine)
  j_mr_bones: {},
  // #108 Acrobat
  j_acrobat: {
    onIndependent: (_j, ctx) => ((ctx.state.roundState?.handsLeft ?? 1) === 0 ? { xMult: 3 } : undefined),
  },
  // #109 Sock and Buskin
  j_sock_and_buskin: {
    queryScoredRetriggers: (_j, card, ctx) => (isFaceCard(card, Boolean(ctx.evalOptions.pareidolia)) ? 1 : 0),
  },
  // #110 Swashbuckler
  j_swashbuckler: {
    onIndependent: (joker, ctx) => {
      const data = getGameData();
      const discount = getDiscountPercent(ctx.state.vouchers);
      let total = 0;
      for (const other of ctx.state.jokers) {
        if (other.uid === joker.uid) continue;
        total += calcSellValue({
          baseCost: data.jokersById[other.id]?.cost ?? 4,
          edition: other.edition,
          inflationCount: ctx.state.inflationCount,
          discountPercent: discount,
          isRental: other.stickers.includes("Rental"),
          extraSellValue: other.extraSellValue,
        });
      }
      return total > 0 ? { mult: total } : undefined;
    },
  },
  // #111 Troubadour (passive +2 hand size, -1 hand)
  j_troubadour: {},
  // #112 Certificate
  j_certificate: {
    onBlindSelect: (_j, ctx) => {
      const rs = ctx.state.roundState;
      if (!rs) return;
      const nc: PlayingCard = {
        uid: `c_${ctx.state.nextUid++}`,
        rank: ctx.rng.pick("cert_r", RANKS),
        suit: ctx.rng.pick("cert_s", SUITS),
        enhancement: null,
        edition: "Base",
        seal: ctx.rng.pick("cert_seal", SEALS),
        permaChips: 0,
        debuffed: false,
        permanentlyDebuffed: false,
        faceDown: false,
        forceSelected: false,
        playedThisAnte: false,
      };
      ctx.state.fullDeck.push(nc);
      rs.hand.push({ ...nc });
      notifyPlayingCardsAdded(ctx.state, 1, ctx.events);
      ctx.events.push({
        type: "JOKER_TRIGGERED",
        jokerName: ctx.sourceLabel,
        phase: "OnBlindSelect",
        note: `Added ${nc.rank}${nc.suit[0]} with ${nc.seal} Seal to hand`,
      });
    },
  },
  // #113 Smeared Joker (passive)
  j_smeared: {},
  // #114 Throwback
  j_throwback: {
    onIndependent: (_j, ctx) => {
      const x = Math.round((1 + 0.25 * ctx.state.blindsSkipped) * 100) / 100;
      return x > 1 ? { xMult: x } : undefined;
    },
  },
  // #115 Hanging Chad
  j_hanging_chad: {
    queryScoredRetriggers: (_j, card, ctx) => (ctx.firstScoredCardUid === card.uid ? 2 : 0),
  },
  // #116 Rough Gem
  j_rough_gem: {
    onCardScored: (_j, ctx) =>
      ctx.card && cardMatchesSuit(ctx.card, "Diamonds", ctx.evalOptions.smeared) ? { money: 1 } : undefined,
  },
  // #117 Bloodstone
  j_bloodstone: {
    onCardScored: (_j, ctx) => {
      if (!ctx.card || !cardMatchesSuit(ctx.card, "Hearts", ctx.evalOptions.smeared)) return;
      if (ctx.rng.rollListed("bloodstone", 1, 2, ctx.probMultiplier)) return { xMult: 1.5 };
    },
  },
  // #118 Arrowhead
  j_arrowhead: {
    onCardScored: (_j, ctx) =>
      ctx.card && cardMatchesSuit(ctx.card, "Spades", ctx.evalOptions.smeared) ? { chips: 50 } : undefined,
  },
  // #119 Onyx Agate
  j_onyx_agate: {
    onCardScored: (_j, ctx) =>
      ctx.card && cardMatchesSuit(ctx.card, "Clubs", ctx.evalOptions.smeared) ? { mult: 7 } : undefined,
  },
  // #120 Glass Joker
  j_glass: {
    onIndependent: (joker) => {
      const x = getNumState(joker, "xMult", 1);
      return x > 1 ? { xMult: x } : undefined;
    },
  },
  // #121 Showman (passive)
  j_ring_master: {},
  // #122 Flower Pot
  j_flower_pot: {
    onIndependent: (_j, ctx) => {
      const scoring = (ctx.evaluation?.scoringCards ?? []).filter((c) => !c.debuffed && c.enhancement !== "Stone");
      if (scoring.length < 4) return;
      // Backtracking assignment to verify 4 distinct scoring cards can cover Spades, Hearts, Clubs, Diamonds
      const req: ("Spades" | "Hearts" | "Clubs" | "Diamonds")[] = ["Spades", "Hearts", "Clubs", "Diamonds"];
      const used = new Set<number>();
      const dfs = (suitIdx: number): boolean => {
        if (suitIdx === 4) return true;
        const target = req[suitIdx]!;
        for (let i = 0; i < scoring.length; i++) {
          if (used.has(i)) continue;
          if (cardMatchesSuit(scoring[i]!, target, ctx.evalOptions.smeared)) {
            used.add(i);
            if (dfs(suitIdx + 1)) return true;
            used.delete(i);
          }
        }
        return false;
      };
      return dfs(0) ? { xMult: 3 } : undefined;
    },
  },
  // #123 Blueprint (copy resolver)
  j_blueprint: {},
  // #124 Wee Joker
  j_wee: {
    onCardScored: (joker, ctx) => {
      if (ctx.isCopy || !ctx.card || ctx.card.enhancement === "Stone" || ctx.card.rank !== "2") return;
      const next = getNumState(joker, "chips", 0) + 8;
      joker.state["chips"] = next;
      return { note: `Wee Joker -> +${next} Chips` };
    },
    onIndependent: (joker) => {
      const c = getNumState(joker, "chips", 0);
      return c > 0 ? { chips: c } : undefined;
    },
  },
  // #125 Merry Andy (passive +3 discards, -1 hand size)
  j_merry_andy: {},
  // #126 Oops! All 6s (passive)
  j_oops: {},
  // #127 The Idol
  j_idol: {
    onCardScored: (_j, ctx) => {
      if (!ctx.card || ctx.card.enhancement === "Stone") return;
      if (
        ctx.card.rank === ctx.state.rotating.idolRank &&
        cardMatchesSuit(ctx.card, ctx.state.rotating.idolSuit, ctx.evalOptions.smeared)
      ) {
        return { xMult: 2 };
      }
    },
  },
  // #128 Seeing Double
  j_seeing_double: {
    onIndependent: (_j, ctx) => {
      const scoring = (ctx.evaluation?.scoringCards ?? []).filter((c) => !c.debuffed && c.enhancement !== "Stone");
      let clubs = 0;
      let nonClubs = 0;
      let wilds = 0;
      for (const c of scoring) {
        if (c.enhancement === "Wild") {
          wilds += 1;
        } else if (cardMatchesSuit(c, "Clubs", ctx.evalOptions.smeared)) {
          clubs += 1;
          if (ctx.evalOptions.smeared) nonClubs += 1; // Spades/Clubs smeared counts as both per wiki
        } else {
          nonClubs += 1;
        }
      }
      const ok =
        (clubs >= 1 && nonClubs >= 1) ||
        (wilds >= 1 && (clubs >= 1 || nonClubs >= 1)) ||
        wilds >= 2;
      return ok ? { xMult: 2 } : undefined;
    },
  },
  // #129 Matador
  j_matador: {
    onIndependent: (_j, ctx) => (ctx.bossTriggeredThisHand ? { money: 8 } : undefined),
  },
  // #130 Hit the Road
  j_hit_the_road: {
    onDiscard: (joker, discarded, ctx) => {
      if (ctx.isCopy) return;
      const jacks = discarded.filter((c) => !c.debuffed && c.enhancement !== "Stone" && c.rank === "J").length;
      if (jacks > 0) {
        const next = Math.round((getNumState(joker, "xMult", 1) + jacks * 0.5) * 100) / 100;
        joker.state["xMult"] = next;
        ctx.events.push({ type: "JOKER_TRIGGERED", jokerName: ctx.sourceLabel, phase: "OnDiscard", note: `Scaled to X${next} Mult` });
      }
    },
    onIndependent: (joker) => {
      const x = getNumState(joker, "xMult", 1);
      return x > 1 ? { xMult: x } : undefined;
    },
    onEndOfRoundUpdate: (joker) => {
      joker.state["xMult"] = 1;
      return {};
    },
  },
  // #131 The Duo
  j_duo: {
    onIndependent: (_j, ctx) => (ctx.evaluation?.contains.has("Pair") ? { xMult: 2 } : undefined),
  },
  // #132 The Trio
  j_trio: {
    onIndependent: (_j, ctx) => (ctx.evaluation?.contains.has("Three of a Kind") ? { xMult: 3 } : undefined),
  },
  // #133 The Family
  j_family: {
    onIndependent: (_j, ctx) => (ctx.evaluation?.contains.has("Four of a Kind") ? { xMult: 4 } : undefined),
  },
  // #134 The Order
  j_order: {
    onIndependent: (_j, ctx) => (ctx.evaluation?.contains.has("Straight") ? { xMult: 3 } : undefined),
  },
  // #135 The Tribe
  j_tribe: {
    onIndependent: (_j, ctx) => (ctx.evaluation?.contains.has("Flush") ? { xMult: 2 } : undefined),
  },
  // #136 Stuntman
  j_stuntman: {
    onIndependent: () => ({ chips: 250 }),
  },
  // #137 Invisible Joker
  j_invisible: {
    onEndOfRoundUpdate: (joker) => {
      const next = Math.min(2, getNumState(joker, "rounds", 0) + 1);
      joker.state["rounds"] = next;
      return {};
    },
    onSelfSold: (joker, ctx) => {
      if (getNumState(joker, "rounds", 0) < 2) return;
      const others = ctx.state.jokers.filter((j) => j.uid !== joker.uid);
      if (others.length === 0) return;
      const target = ctx.rng.pick("invisible_copy", others);
      const copy: JokerInstance = structuredClone(target);
      copy.uid = `j_${ctx.state.nextUid++}`;
      if (copy.edition === "Negative") copy.edition = "Base";
      copy.pinned = false;
      ctx.state.jokers.push(copy);
      ctx.events.push({
        type: "INFO",
        message: `Invisible Joker duplicated ${getGameData().jokersById[copy.id]?.name_en ?? copy.id}!`,
      });
    },
  },
  // #138 Brainstorm (copy resolver)
  j_brainstorm: {},
  // #139 Satellite
  j_satellite: {
    onEndOfRoundCash: (_j, state) => state.uniquePlanetsUsed.length,
  },
  // #140 Shoot the Moon
  j_shoot_the_moon: {
    onCardHeld: (_j, ctx) =>
      ctx.card && ctx.card.enhancement !== "Stone" && ctx.card.rank === "Q" ? { mult: 13 } : undefined,
  },
  // #141 Driver's License
  j_drivers_license: {
    onIndependent: (_j, ctx) => {
      const enhancedCount = ctx.state.fullDeck.filter((c) => c.enhancement !== null).length;
      return enhancedCount >= 16 ? { xMult: 3 } : undefined;
    },
  },
  // #142 Cartomancer
  j_cartomancer: {
    onBlindSelect: (_j, ctx) => {
      spawnRandomTarotIfRoom(ctx.state, ctx.rng, "cartomancer", ctx.events, ctx.sourceLabel);
    },
  },
  // #143 Astronomer (passive shop override)
  j_astronomer: {},
  // #144 Burnt Joker
  j_burnt: {
    onDiscard: (_j, discarded, ctx) => {
      const rs = ctx.state.roundState;
      if (!rs || rs.discardsUsedThisRound !== 1 || discarded.length === 0) return;
      const ev = evaluatePokerHand(discarded, ctx.evalOptions);
      const hl = ctx.state.handLevels[ev.handName];
      hl.level += 1;
      ctx.events.push({ type: "LEVEL_UP", handName: ev.handName, newLevel: hl.level });
    },
  },
  // #145 Bootstraps
  j_bootstraps: {
    onIndependent: (_j, ctx) => {
      const units = Math.floor(Math.max(0, ctx.state.money) / 5);
      return units > 0 ? { mult: units * 2 } : undefined;
    },
  },
  // #146 Canio (Legendary; scaled in notifyPlayingCardDestroyed)
  j_caino: {
    onIndependent: (joker) => {
      const x = getNumState(joker, "xMult", 1);
      return x > 1 ? { xMult: x } : undefined;
    },
  },
  // #147 Triboulet (Legendary)
  j_triboulet: {
    onCardScored: (_j, ctx) => {
      if (!ctx.card || ctx.card.enhancement === "Stone") return;
      if (ctx.card.rank === "K" || ctx.card.rank === "Q") return { xMult: 2 };
    },
  },
  // #148 Yorick (Legendary)
  j_yorick: {
    onDiscard: (joker, discarded, ctx) => {
      if (ctx.isCopy) return;
      let rem = getNumState(joker, "discardsLeft", 23) - discarded.length;
      let x = getNumState(joker, "xMult", 1);
      while (rem <= 0) {
        rem += 23;
        x += 1;
        ctx.events.push({ type: "JOKER_TRIGGERED", jokerName: ctx.sourceLabel, phase: "OnDiscard", note: `Scaled to X${x} Mult` });
      }
      joker.state["discardsLeft"] = rem;
      joker.state["xMult"] = x;
    },
    onIndependent: (joker) => {
      const x = getNumState(joker, "xMult", 1);
      return x > 1 ? { xMult: x } : undefined;
    },
  },
  // #149 Chicot (Legendary)
  j_chicot: {
    onBlindSelect: (_j, ctx) => {
      disableActiveBossBlind(ctx.state, ctx.events, "Chicot");
    },
  },
  // #150 Perkeo (Legendary)
  j_perkeo: {
    onEndShop: (_j, ctx) => {
      if (ctx.state.consumables.length === 0) return;
      const target = ctx.rng.pick("perkeo_target", ctx.state.consumables);
      const negCopy = createConsumableInstance(ctx.state, target.id, "Negative");
      ctx.state.consumables.push(negCopy);
      ctx.events.push({
        type: "JOKER_TRIGGERED",
        jokerName: ctx.sourceLabel,
        phase: "EndShop",
        note: `Created Negative copy of ${getGameData().consumablesById[target.id]?.name_en ?? target.id}`,
      });
    },
  },
};
