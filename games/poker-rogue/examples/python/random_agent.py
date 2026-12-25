"""A reproducible baseline. Its randomness is independent of the game engine."""

from random import Random


class RandomAgent:
    def __init__(self, policy_seed: str):
        self.rng = Random(policy_seed)

    def decide(self, observation: dict, actions: list[dict]) -> dict:
        # Sample a top-level action type first. A consumable with many target
        # combinations should not dominate the probability of playing a hand.
        groups = {}
        for action in actions:
            kind = action["type"]
            if kind not in {"MOVE_HAND", "MOVE_JOKER", "SORT_HAND"}:
                groups.setdefault(kind, []).append(action)
        choices = self.rng.choice(list(groups.values()))
        action = self.rng.choice(choices)
        if "availableIndices" not in action:
            return action
        required = action["requiredIndices"]
        optional = [i for i in action["availableIndices"] if i not in required]
        count = self.rng.randint(max(len(required), action["minCards"]), action["maxCards"])
        indices = required + self.rng.sample(optional, count - len(required))
        self.rng.shuffle(indices)
        return {"type": action["type"], "indices": indices}
