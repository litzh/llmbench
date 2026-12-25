"""Bounded one-step baseline using public previews, without simulation or hidden state."""

from itertools import combinations, islice

# A few generally useful early purchases. Ties favor cheaper cards.
PREFERRED = {
    "j_stuntman", "j_cavendish", "j_ice_cream", "j_gros_michel", "j_abstract",
    "j_misprint", "j_popcorn", "j_half", "j_joker", "j_green_joker",
}


def selections(rule):
    """One ascending ordering for each allowed subset, including forced cards."""
    required = rule["requiredIndices"]
    optional = [i for i in rule["availableIndices"] if i not in required]
    for n in range(rule["maxCards"], max(rule["minCards"], len(required)) - 1, -1):
        for others in combinations(optional, n - len(required)):
            yield sorted([*required, *others])


def estimate(hand, preview):
    # Deliberately ignores Joker synergies, random effects and retriggers.
    if preview["hidden"]:
        return 0
    chips, mult = preview["baseChips"], preview["baseMult"]
    for index in preview["scoringIndices"]:
        card = hand[index]
        if card.get("debuffed") or card.get("faceDown"):
            continue
        enhancement, edition = card.get("enhancement"), card.get("edition")
        rank = card.get("rank")
        if enhancement == "Stone":
            chips += 50
        elif rank is not None:
            chips += 11 if rank == "A" else 10 if rank in ("J", "Q", "K") else int(rank)
        chips += card.get("permaChips", 0)
        if enhancement == "Bonus":
            chips += 30
        elif enhancement == "Mult":
            mult += 4
        elif enhancement == "Glass":
            mult *= 2
        if edition == "Foil":
            chips += 50
        elif edition == "Holographic":
            mult += 10
        elif edition == "Polychrome":
            mult *= 1.5
    return chips * mult


class GreedyAgent:
    def __init__(self, preview_many):
        self.preview_many = preview_many

    def _play(self, state, play, discard):
        # Limit work on unusually large hands. One request covers all 218
        # unordered 1-5 card subsets of an ordinary eight-card hand.
        hands = list(islice(selections(play), 1000))
        previews = self.preview_many(hands)
        blind = state["activeBlind"]
        boss = None if blind["disabled"] else blind["id"]
        played = state["playedHands"]

        def value(pair):
            indices, preview = pair
            if boss == "bl_psychic" and len(indices) < 5:
                return -1
            if boss == "bl_eye" and preview.get("handName") in played:
                return -1
            if boss == "bl_mouth" and played and not preview["hidden"] and preview["handName"] != played[0]:
                return -1
            return estimate(state["hand"], preview)

        best, preview = max(zip(hands, previews, strict=True), key=value)
        # Preserve cards that actually score. Replace kickers if the estimated
        # score would miss the per-hand pace needed to defeat this blind.
        target = blind["targetScore"]
        if discard and isinstance(target, (int, float)):
            needed = target - state["roundScore"]
            if value((best, preview)) * state["handsLeft"] < needed:
                keep = preview.get("scoringIndices", []) if value((best, preview)) >= 0 else []
                indices = list(discard["requiredIndices"])
                for i in reversed(discard["availableIndices"]):
                    if len(indices) >= discard["maxCards"]:
                        break
                    if i not in indices and i not in keep:
                        indices.append(i)
                if len(indices) >= discard["minCards"]:
                    return {"type": "DISCARD", "indices": indices}
        return {"type": "PLAY_HAND", "indices": best}

    def decide(self, state: dict, actions: list[dict]) -> dict:
        by_type = {}
        for action in actions:
            by_type.setdefault(action["type"], []).append(action)
        if "PLAY_HAND" in by_type:
            return self._play(state, by_type["PLAY_HAND"][0], by_type.get("DISCARD", [None])[0])

        if state["phase"] == "SHOP":
            shop = state["shop"]
            jokers = [
                a for a in by_type.get("BUY_SHOP_CARD", [])
                if shop["cards"][a["index"]]["kind"] == "Joker"
            ]
            if jokers:
                def priority(a):
                    offer = shop["cards"][a["index"]]
                    return offer["itemId"] in PREFERRED, -offer["price"]
                return max(jokers, key=priority)
            for category in ("Buffoon", "Celestial"):
                for action in by_type.get("BUY_SHOP_PACK", []):
                    if shop["packs"][action["index"]]["category"] == category:
                        return action

        if "PICK_PACK_CHOICE" in by_type:
            choices = state["boosterPack"]["choices"]
            return max(by_type["PICK_PACK_CHOICE"], key=lambda a: choices[a["index"]]["itemId"] in PREFERRED)
        for kind in ("SELECT_BLIND", "CASH_OUT", "NEXT_ROUND", "SKIP_PACK", "END_RUN"):
            if kind in by_type:
                return by_type[kind][0]
        raise RuntimeError(f'No progression action in {state["phase"]}')
