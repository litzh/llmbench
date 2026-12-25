"""Run one reproducible game with a reference policy."""

import argparse
import json
import math
import re
import sys
from hashlib import sha256
from pathlib import Path
from time import perf_counter

if __package__:
    from .client import DEFAULT_ENGINE, GameClient, GameError, ProtocolError
    from .greedy_agent import GreedyAgent
    from .random_agent import RandomAgent
else:
    from client import DEFAULT_ENGINE, GameClient, GameError, ProtocolError
    from greedy_agent import GreedyAgent
    from random_agent import RandomAgent


# Register a factory once for both CLIs. Never pass the client or engine seed to a policy.
POLICIES = {
    "random": lambda policy_seed, preview_many: RandomAgent(policy_seed),
    "greedy": lambda policy_seed, preview_many: GreedyAgent(preview_many),
}


def seed_arg(value):
    if not re.fullmatch("[A-Za-z0-9]{1,8}", value):
        raise argparse.ArgumentTypeError("seed must be 1-8 ASCII letters or digits")
    return value.upper().replace("0", "O")


def positive_int(value):
    number = int(value)
    if number < 1:
        raise argparse.ArgumentTypeError("expected a positive integer")
    return number


def positive_float(value):
    number = float(value)
    if not math.isfinite(number) or number <= 0:
        raise argparse.ArgumentTypeError("expected a positive finite number")
    return number


def common_args(parser):
    parser.add_argument("--engine", type=Path, default=DEFAULT_ENGINE, help="path to the JSON Lines server entry file")
    parser.add_argument("--seed", type=seed_arg, default="TEST1234")
    parser.add_argument("--deck", default="b_red")
    parser.add_argument("--stake", default="stake_white")
    parser.add_argument("--challenge")
    parser.add_argument("--max-steps", type=positive_int, default=10000)
    parser.add_argument("--timeout", type=positive_float, default=10, help="seconds per server request")


def settings(args):
    return {
        "deck": args.deck, "stake": args.stake, "challenge": args.challenge,
        "observation": "player", "unlocks": "all", "persist": False,
        "allowCheats": False, "allowSimulation": False, "endless": False,
        "maxSteps": args.max_steps,
    }


def policy(name, seed, game):
    policy_seed = sha256(("policy:" + seed).encode()).hexdigest()
    return POLICIES[name](policy_seed, game.preview_many)


def play(game, name, seed, config, *, trace=False, trajectory=None):
    """Play once on a reusable client and report errors separately from losses."""
    stats = {}
    decision_time = 0.0
    decisions = 0
    result = {"agent": name, "seed": seed}
    stage = "reset"
    try:
        state = game.reset(seed=seed, **config)
        stage = "policy"
        agent = policy(name, seed, game)
        while not state["terminal"]:
            stage = "legal_actions"
            actions = game.legal_actions()
            stage = "decide"
            start = perf_counter()
            action = agent.decide(state, actions)
            decision_time += perf_counter() - start
            decisions += 1
            if trace:
                print(json.dumps({"phase": state["phase"], "action": action}), file=sys.stderr)
            stage = "step"
            if trajectory is not None:
                trajectory.append(action)
            transition = game.step(action)
            state, stats = transition["observation"], transition["stats"]
        if stats["terminationReason"] == "MAX_STEPS":
            result["status"] = "step_limit"
        else:
            result["status"] = "win" if state["won"] else "loss"
    except GameError as error:
        invalid = stage == "step" and error.code not in {"INTERNAL_ERROR", "SAVE_FAILED", "TERMINAL"}
        if invalid:
            stats["invalidActions"] = stats.get("invalidActions", 0) + 1
            result["action"] = action
        result.update(status="invalid_action" if invalid else "engine_error", stage=stage, error=error.error)
    except TimeoutError as error:
        result.update(status="timeout", stage=stage, error=str(error))
    except ProtocolError as error:
        result.update(status="protocol_error", stage=stage, error=str(error))
    except Exception as error:
        # An agent failure on one seed should not abort the rest of a benchmark.
        result.update(status="agent_error" if stage in {"policy", "decide"} else "client_error",
                      stage=stage, error=f"{type(error).__name__}: {error}")
    result.update(stats=stats, decisions=decisions, decisionMs=round(decision_time * 1000, 5))
    return result


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("x", encoding="utf-8") as file:
        json.dump(data, file, indent=2, ensure_ascii=False)
        file.write("\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    common_args(parser)
    parser.add_argument("--agent", choices=tuple(POLICIES), default="greedy")
    parser.add_argument("--trace", action="store_true", help="print decisions to stderr")
    parser.add_argument("--replay", type=Path, help="export a completed run to a new JSON file")
    args = parser.parse_args()
    try:
        with GameClient(args.engine, timeout=args.timeout) as game:
            report = play(game, args.agent, args.seed, settings(args), trace=args.trace)
            if args.replay and report["stats"].get("terminal"):
                write_json(args.replay, game.export_replay())
    except (OSError, ProtocolError, GameError, TimeoutError) as error:
        parser.error(str(error))
    print(json.dumps(report))
    if "error" in report:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
