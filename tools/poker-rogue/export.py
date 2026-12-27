"""Rebuild the paired public baselines from a local engine and its sample players.

uv run --no-project tools/poker-rogue/export.py [--engine <engine-root>] [--check]
"""

import argparse
import json
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

OUT = Path(__file__).resolve().parents[2] / "content/benchmarks/poker-rogue/baselines"
PLAYERS = ("random", "greedy")
CONFIG = {
    "deck": "b_red",
    "stake": "stake_white",
    "challenge": None,
    "observation": "player",
    "unlocks": "all",
    "maxSteps": 10000,
    "allowCheats": False,
    "allowSimulation": False,
    "persist": False,
    "endless": False,
}

def render(**request):
    """Use the game package's player-visible renderer and the platform score checks."""
    command = ["node", str(Path(__file__).with_name("replays.mjs"))]
    result = subprocess.run(command, input=json.dumps(request), text=True, capture_output=True)
    if result.returncode:
        raise ValueError(result.stderr.strip())
    return json.loads(result.stdout)


def measure(engine, server, workers):
    # Only the local client and its reference policies are imported at export time.
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(engine / "examples/python"))
    from benchmark import seeds
    from client import GameClient
    from play import play

    class Meter(GameClient):
        def reset(self, **config):
            self.peak = 1
            return super().reset(**config)

        def step(self, action):
            transition = super().step(action)
            # Some purchases reduce the current ante. A win increments it past 8.
            self.peak = max(self.peak, min(8, transition["stats"]["ante"]))
            return transition

    def play_one(client, name, seed):
        row = play(client, name, seed, CONFIG)
        stats = row["stats"]
        if row["status"] not in ("win", "loss") or stats["seed"] != seed:
            raise ValueError(f"{seed} {name} 运行异常，取消导出。{row['status']}")
        return {
            "seed": seed,
            "status": row["status"],
            "peakAnte": client.peak,
            "round": stats["round"],
            "steps": stats["steps"],
            "bestHandScore": stats["bestHandScore"],
            "bossesDefeated": stats["bossesDefeated"],
            "invalidActions": stats["invalidActions"],
        }

    def batch(group):
        with Meter(server) as client:
            return [{name: play_one(client, name, seed) for name in PLAYERS} for seed in group]

    suite = list(seeds("TEST1234", 1000))
    length = (len(suite) + workers - 1) // workers
    with ThreadPoolExecutor(max_workers=workers) as pool:
        groups = pool.map(batch, (suite[i : i + length] for i in range(0, len(suite), length)))
        pairs = [pair for group in groups for pair in group]

    # First deal, best individual hand for each player, then furthest progress.
    selected = [
        pairs[0],
        *(max(pairs, key=lambda p: p[name]["bestHandScore"]) for name in PLAYERS),
        max(pairs, key=lambda p: (p["greedy"]["peakAnte"], p["greedy"]["round"])),
    ]
    recordings = {}
    with Meter(server) as client:
        for pair in selected:
            seed = pair["random"]["seed"]
            tracks = []
            for name in PLAYERS:
                if play_one(client, name, seed) != pair[name]:
                    raise ValueError(f"{seed} {name} 无法复现")
                tracks.append({
                    "strategy": name, "game": pair[name],
                    "actions": client.export_replay()["actions"],
                })
            recordings[seed] = tracks
    return pairs, render(pairs=recordings)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--engine", type=Path,
        help="引擎根目录。未指定时先读取 ENGINE_ROOT，再使用锁定依赖（首次使用时在本地编译）",
    )
    parser.add_argument("--out", type=Path)
    parser.add_argument("--run", type=Path, help="本地冻结实验目录，读取已核对的动作和正式成绩")
    parser.add_argument("--strategy-id", help="回放中的参赛方标识，默认使用实验目录名")
    parser.add_argument("--seeds", nargs="+", help="所选正式种子，与 --run 一起使用")
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--check", action="store_true", help="重新评测并核对现有文件，不写入")
    args = parser.parse_args()
    if args.workers < 1:
        parser.error("--workers 必须是正整数")
    command = ["node", str(Path(__file__).with_name("engine.mjs").resolve())]
    if args.engine:
        command.append(str(args.engine))
    resolved = subprocess.run(command, capture_output=True, text=True)
    if resolved.returncode:
        parser.error(resolved.stderr.strip())
    package = json.loads(resolved.stdout)
    engine, version = Path(package["root"]), package["version"]
    if not args.run and not (engine / "examples/python/play.py").is_file():
        parser.error(f"需要带有示例策略的 {version} 引擎")
    if bool(args.run) != bool(args.seeds):
        parser.error("--run 和 --seeds 须一起传入")
    if args.strategy_id and not args.run:
        parser.error("--strategy-id 需要 --run")
    if args.run and (args.strategy_id or args.run.name) in PLAYERS:
        parser.error("参赛方标识不可与基线同名")
    out = args.out or (OUT.parent / "runs" / args.run.name if args.run else OUT)
    if args.run:
        pairs = []
        replays = render(run=str(args.run.resolve()), seeds=args.seeds,
                         strategy=args.strategy_id or args.run.name, engine=str(engine))
    else:
        pairs, replays = measure(engine, package["server"], args.workers)
    files = {
        f"{name}.json": {
            "version": 1,
            "suite": "paired-1000-v1",
            "strategy": name,
            "engine": version,
            "games": [pair[name] for pair in pairs],
        }
        for name in (() if args.run else PLAYERS)
    }
    files.update({f"replays/{seed}.json": replay for seed, replay in replays.items()})
    for filename, data in files.items():
        path = out / filename
        if args.check:
            if json.loads(path.read_text(encoding="utf-8")) != data:
                parser.error(f"{filename} 与本地复测结果不一致")
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            text = json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
            path.write_text(text + "\n", encoding="utf-8")
        print(filename)


if __name__ == "__main__":
    main()
