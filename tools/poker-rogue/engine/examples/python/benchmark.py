"""Compare policies on paired seeds. Each worker reuses one independent Node process."""

import argparse
import json
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from time import perf_counter

if __package__:
    from .client import GameClient, GameError, ProtocolError
    from .play import POLICIES, common_args, play, positive_int, settings, write_json
else:
    from client import GameClient, GameError, ProtocolError
    from play import POLICIES, common_args, play, positive_int, settings, write_json


def seeds(first, count):
    # Iterate without collisions in the engine's normalized 35-character alphabet.
    alphabet = "123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
    n = 0
    for c in first:
        n = n * len(alphabet) + alphabet.index(c)
    yield first
    for i in range(1, count):
        number = n + i
        chars = []
        for _ in range(8):
            number, digit = divmod(number, len(alphabet))
            chars.append(alphabet[digit])
        yield "".join(reversed(chars))


def run_worker(args, jobs):
    config = settings(args)
    results = []
    client = None
    try:
        for name, seed in jobs:
            if client is None:
                client = GameClient(args.engine, timeout=args.timeout)
            attempts = [] if args.save_failures else None
            row = play(client, name, seed, config, trajectory=attempts)
            results.append(row)
            if args.save_failures and row["status"] != "win":
                path = args.save_failures / f"{name}-{seed}.json"
                # If the process timed out, retain the seed and failure record.
                artifact = (client.export_replay() if row["stats"].get("terminal")
                            else {"config": config, "failure": row, "attemptedActions": attempts})
                write_json(path, artifact)
            if "error" in row:
                client.close()
                client = None
    finally:
        if client is not None:
            client.close()
    return results


def summarize(rows):
    statuses = Counter(row["status"] for row in rows)
    complete = [r["stats"] for r in rows if r["status"] in ("win", "loss")]
    decisions = sum(r["decisions"] for r in rows)
    return {
        "runs": len(rows), "completed": len(complete), "wins": statuses["win"],
        "winRate": statuses["win"] / len(rows),
        "meanAnte": sum(r["ante"] for r in complete) / len(complete) if complete else None,
        "meanRound": sum(r["round"] for r in complete) / len(complete) if complete else None,
        "meanDecisionMs": sum(r["decisionMs"] for r in rows) / decisions if decisions else None,
        "invalidActions": sum(r["stats"].get("invalidActions", 0) for r in rows),
        "timeouts": statuses["timeout"], "statuses": dict(statuses),
        "errors": [r for r in rows if "error" in r],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    common_args(parser)
    parser.add_argument("--agent", choices=(*POLICIES, "both"), nargs="+", default=["both"],
                        help="one or more policy names, or 'both' for random and greedy")
    parser.add_argument("--runs", type=positive_int, default=10, help="games per agent")
    parser.add_argument("--workers", type=positive_int, default=1)
    parser.add_argument("--save-failures", type=Path, help="export losses and errors to a new directory")
    args = parser.parse_args()
    names = ["random", "greedy"] if args.agent == ["both"] else args.agent
    if "both" in names or len(set(names)) != len(names):
        parser.error("list each policy once, or use --agent both by itself")
    suite = list(seeds(args.seed, args.runs))
    jobs = [(name, seed) for name in names for seed in suite]
    workers = min(args.workers, len(jobs))
    start = perf_counter()
    try:
        if args.save_failures:
            args.save_failures.mkdir(parents=True, exist_ok=False)
        with ThreadPoolExecutor(max_workers=workers) as executor:
            parts = [executor.submit(run_worker, args, jobs[i::workers]) for i in range(workers)]
            rows = [r for part in parts for r in part.result()]
    except (OSError, ProtocolError, GameError) as error:
        parser.error(str(error))
    agents = {name: summarize([r for r in rows if r["agent"] == name]) for name in names}
    print(json.dumps({
        "config": settings(args), "seeds": suite, "workers": workers, "agents": agents,
        "elapsedSeconds": round(perf_counter() - start, 4),
    }))
    if any(a["errors"] for a in agents.values()):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
