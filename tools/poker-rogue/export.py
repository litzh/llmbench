"""Rebuild the paired public baselines from a local engine and its sample players.

uv run --no-project tools/poker-rogue/export.py [--engine <engine-root>] [--check]
"""

import argparse
import json
import re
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

# Export only localized names and curated summaries of player-visible events.
BOSSES = {
    3: "每手随机弃两张",
    4: "常用牌型清空资金",
    5: "起手暗牌",
    6: "目标分提高",
    7: "发牌时有七分之一的基础概率为暗牌",
    8: "打出的牌型降级",
    9: "梅花失效",
    10: "出牌后暗抽",
    11: "必须出五张",
    12: "黑桃失效",
    13: "禁止弃牌",
    14: "方块失效",
    15: "手牌上限减一",
    16: "本轮重复牌型不得分",
    17: "锁定首手牌型",
    18: "人头牌失效",
    19: "每次补三张",
    20: "本底注打过的牌失效",
    21: "仅能出一手",
    22: "红桃失效",
    23: "每出一张扣一元",
    24: "基础筹码与倍率减半",
    25: "人头牌暗抽",
    26: "小丑牌翻面并打乱",
    27: "卖出一张小丑牌前所有手牌失效",
    28: "六倍目标分",
    29: "起手及每次出牌后随机禁用一张小丑牌",
    30: "每次发牌后随机强制选中一张牌",
}
SUITS = {"Clubs": "梅花", "Diamonds": "方块", "Hearts": "红桃", "Spades": "黑桃"}
EDITIONS = {"Foil": "闪箔", "Holographic": "全息", "Polychrome": "多彩", "Negative": "负片"}
ENHANCEMENTS = {
    "Bonus": "奖励", "Mult": "倍率", "Wild": "万能", "Glass": "玻璃",
    "Steel": "钢铁", "Stone": "石头", "Gold": "黄金", "Lucky": "幸运",
}
SEALS = {"Gold": "金色", "Red": "红色", "Blue": "蓝色", "Purple": "紫色"}
KINDS = {"Tarot": "塔罗牌", "Planet": "星球牌", "Spectral": "幻灵牌"}
# Pack hands disappear when the last choice is used. Preserve the confirmed
# change separately from the pre-action snapshot, even if no next hand exists.
APPLIED = {
    "c_heirophant": {"enhancement": "Bonus"},
    "c_empress": {"enhancement": "Mult"},
    "c_lovers": {"enhancement": "Wild"},
    "c_justice": {"enhancement": "Glass"},
    "c_chariot": {"enhancement": "Steel"},
    "c_tower": {"enhancement": "Stone"},
    "c_devil": {"enhancement": "Gold"},
    "c_magician": {"enhancement": "Lucky"},
    "c_talisman": {"seal": "Gold"},
    "c_deja_vu": {"seal": "Red"},
    "c_trance": {"seal": "Blue"},
    "c_medium": {"seal": "Purple"},
}
TARGET_EFFECTS = {
    "c_chariot": "变为钢铁牌", "c_deja_vu": "加盖红色蜡封", "c_empress": "变为倍率牌",
    "c_heirophant": "变为奖励牌", "c_justice": "变为玻璃牌", "c_lovers": "变为万能牌",
    "c_magician": "变为幸运牌", "c_star": "转为方块", "c_world": "转为黑桃",
    "c_moon": "转为梅花", "c_sun": "转为红桃", "c_strength": "点数提升一级",
    "c_devil": "变为黄金牌", "c_tower": "变为石头牌", "c_talisman": "加盖金色蜡封",
    "c_trance": "加盖蓝色蜡封", "c_medium": "加盖紫色蜡封",
}
HANDS = {
    "High Card": "高牌",
    "Pair": "一对",
    "Two Pair": "两对",
    "Three of a Kind": "三条",
    "Straight": "顺子",
    "Flush": "同花",
    "Full House": "葫芦",
    "Four of a Kind": "四条",
    "Straight Flush": "同花顺",
    "Five of a Kind": "五条",
    "Flush House": "同花葫芦",
    "Flush Five": "同花五条",
}


def joker_name(card, labels):
    return "?" if card["faceDown"] else labels[card["id"]]


def hand_modifiers(card):
    if card["faceDown"]:
        return None
    attrs = {k: card[k] for k in ("enhancement", "seal", "permaChips", "debuffed") if card.get(k)}
    if card["edition"] != "Base":
        attrs["edition"] = card["edition"]
    return attrs or None


def playing_card_name(card):
    if card["faceDown"]:
        return "暗牌"
    parts = [SUITS[card["suit"]] + " " + card["rank"]]
    if card["enhancement"]:
        parts.append(ENHANCEMENTS[card["enhancement"]] + "牌")
    if card["edition"] != "Base":
        parts.append(EDITIONS[card["edition"]] + "版")
    if card["seal"]:
        parts.append(SEALS[card["seal"]] + "蜡封")
    return " · ".join(parts)


def joker_hint(card):
    if card["faceDown"]:
        return None
    hints = []
    if card["debuffed"]:
        hints.append("当前失效")
    if card["edition"] != "Base":
        hints.append({
            "Foil": "闪箔 · 筹码加 50",
            "Holographic": "全息 · 倍率加 10",
            "Polychrome": "多彩 · 倍率乘 1.5",
            "Negative": "负片 · 小丑牌槽位加 1",
        }[card["edition"]])
    for key, label in (("mult", "倍率加"), ("xMult", "倍率乘"), ("chips", "筹码加"), ("handSize", "手牌上限加")):
        value = card["state"].get(key)
        if isinstance(value, (int, float)):
            hints.append(f"当前{label} {value:g}")
    return " · ".join(hints) or None


def replay_data(seed, traces, labels):
    # Include only the public guide entries for visible cards in this replay.
    visible = {name for trace in traces for f in trace["frames"] for name in f["jokers"]} - {"?"}
    guide = Path(__file__).parent / "kit/catalog/jokers.json"
    terms = {
        "效果牌": "小丑牌", "Eternal": "永恒", "Common": "普通", "Uncommon": "罕见",
        "Negative": "负片", "Base": "基础版", "SKIP_PACK": "跳过卡包", "tag_double": "双倍标签",
        "rotating.todoHand": "指定牌型", "rotating.mailRank": "指定点数",
        "rotating.ancientSuit": "指定花色", "rotating.castleSuit": "指定花色",
        "rotating.idolRank": "指定点数", "rotating.idolSuit": "指定花色",
        "Celestial": "星球", "price": "售价", "ID": "种类",
    }
    effects = {}
    for item in json.loads(guide.read_text(encoding="utf-8")):
        name = labels[item["id"]]
        if name not in visible:
            continue
        effect = item["effect"]
        if item["id"] == "j_stencil":
            effect = f"倍率乘以空小丑牌槽数，至少乘 1。每张{name}都算一个空槽，复制牌仍占槽。"
        elif item["id"] == "j_matador":
            effect = "出牌触发首领的拦截、资金清零、牌型降级、基础分减半或计分牌失效等指定限制时获得 8 元。每手至多一次。"
        elif item["id"] == "j_oops":
            effect = "明示概率翻倍，多张相乘，最高为必定触发。包括幸运牌、玻璃牌和命运之轮等概率判定。"
        else:
            effect = re.sub(r"[jc]_[a-z_]+", lambda m: labels[m[0]], effect)
        for token, text in terms.items():
            effect = effect.replace(token, text)
        effects[name] = {"trigger": item["trigger"].replace("效果牌", "小丑牌"), "effect": effect}
    if effects.keys() != visible:
        raise ValueError("回放中存在没有效果说明的小丑牌")
    return {"seed": seed, "jokerEffects": effects, "traces": traces}


def use_effect(key, state, action, transition, events, labels):
    after = transition["observation"]
    if key == "c_black_hole":
        return "全部牌型升一级"
    if upgrade := events.get("LEVEL_UP"):
        return f"{HANDS[upgrade['handName']]}升级至 {upgrade['newLevel']} 级"
    if key in TARGET_EFFECTS:
        return f"{len(action['targets'])} 张手牌" + TARGET_EFFECTS[key]
    if key in ("c_emperor", "c_high_priestess", "c_fool"):
        # The used slot is freed before generation. A full inventory may limit the draw.
        kept = len(state["consumables"]) - int(action["type"] == "USE_CONSUMABLE")
        added = [labels[c["id"]] for c in after["consumables"][kept:]]
        return "生成 " + " · ".join(added) if added else "未生成新牌"
    gain = after["money"] - state["money"]
    if key in ("c_hermit", "c_temperance"):
        return f"获得 {gain} 元"
    destroyed = sum(e["type"] == "CARD_DESTROYED" for e in transition["events"])
    if "CONSUMABLE_USED" not in events:
        # Destruction events are also redacted when there are face-down cards.
        if key == "c_hanged_man":
            destroyed = len(action["targets"])
        elif key == "c_immolate":
            destroyed = min(5, len(state["hand"]))
        elif key in ("c_incantation", "c_familiar", "c_grim"):
            destroyed = 1
    if key == "c_hanged_man":
        return f"销毁 {destroyed} 张手牌"
    if key == "c_immolate":
        return f"销毁 {destroyed} 张手牌 · 获得 {gain} 元"
    if key in ("c_incantation", "c_familiar", "c_grim"):
        cards = {"c_incantation": "4 张增强数字牌", "c_familiar": "3 张增强人头牌", "c_grim": "2 张增强尖牌"}
        return f"销毁 {destroyed} 张手牌 · 加入 " + cards[key]
    if key in ("c_judgement", "c_soul", "c_wraith"):
        text = "生成 " + joker_name(after["jokers"][-1], labels)
        return text + " · 资金归零" if key == "c_wraith" else text
    if key == "c_wheel_of_fortune":
        for old, new in zip(state["jokers"], after["jokers"]):
            if not old["faceDown"] and not new["faceDown"] and old["edition"] != new["edition"]:
                return joker_name(new, labels) + "变为" + EDITIONS[new["edition"]] + "版"
        return "未生效"
    return {
        "c_death": "将右侧选牌复制到左侧选牌", "c_cryptid": "加入所选手牌的两张复制品",
        "c_aura": "改变所选手牌的版本", "c_sigil": "全部手牌转为相同花色",
        "c_ouija": "全部手牌变为相同点数 · 手牌上限减一",
        "c_ectoplasm": "一张小丑牌变为负片 · 降低手牌上限",
        "c_hex": "一张小丑牌变为多彩 · 销毁其余可销毁的小丑牌",
        "c_ankh": "复制一张小丑牌 · 销毁其余可销毁的小丑牌",
    }[key]


def consumable_use(state, action, transition, events, labels):
    # The player view omits free-text use events whenever any card is face down.
    # Read the successful action and the visible item, never a private event log.
    if action["type"] == "USE_CONSUMABLE":
        card = state["consumables"][action["index"]]
        key, source = card["id"], "库存"
    elif action["type"] == "PICK_PACK_CHOICE":
        card = state["boosterPack"]["choices"][action["index"]]
        if card["kind"] not in KINDS:
            return None
        key, source = card["itemId"], "卡包"
    else:
        return None
    used = {
        "name": labels[key], "kind": KINDS[card["kind"]], "source": source,
        "effect": use_effect(key, state, action, transition, events, labels),
    }
    if key in APPLIED:
        used["applied"] = APPLIED[key]
    return used


def describe(state, action, events, blind, labels):
    kind = action["type"]
    index = action.get("index")
    if kind == "PLAY_HAND":
        if "HAND_BLOCKED" in events:
            return "出牌被首领拦截"
        text = "打出" + HANDS[events["HAND_EVALUATED"]["handName"]]
        if (
            "ROUND_WON" in events
            and events["ROUND_WON"]["roundScore"] < state["activeBlind"]["targetScore"]
        ):
            text += " · 保命生效"
        return text
    if kind == "DISCARD":
        text = f"弃掉 {len(action['indices'])} 张牌"
        if upgrade := events.get("LEVEL_UP"):
            text += f" · {HANDS[upgrade['handName']]}升级至 {upgrade['newLevel']} 级"
        return text
    if kind == "SELECT_BLIND":
        return "进入" + blind
    if kind == "SKIP_BLIND":
        return "跳过" + blind
    if kind in ("MOVE_JOKER", "MOVE_HAND"):
        card = "手牌" if kind == "MOVE_HAND" else joker_name(state["jokers"][action["from"]], labels)
        return f"移动{card} · 第 {action['from'] + 1} 位到第 {action['to'] + 1} 位"
    if kind == "BUY_VOUCHER":
        return "兑换" + labels.get(state["shop"]["vouchers"][index]["id"], "优惠券")
    if kind == "SELL_CONSUMABLE":
        return "出售" + labels[state["consumables"][index]["id"]]
    if kind == "BUY_SHOP_CARD":
        offer = state["shop"]["cards"][index]
        if offer["kind"] == "PlayingCard":
            return "购买" + playing_card_name(offer["playingCard"])
        return "购买" + labels.get(offer["itemId"], "消耗牌")
    if kind == "BUY_SHOP_PACK":
        category = state["shop"]["packs"][index]["category"]
        return "购买" + {
            "Celestial": "星球包", "Buffoon": "小丑包", "Arcana": "塔罗包",
            "Spectral": "幻灵包", "Standard": "标准包",
        }.get(category, "卡包")
    if kind == "PICK_PACK_CHOICE":
        choice = state["boosterPack"]["choices"][index]
        if choice["kind"] == "PlayingCard":
            return "选择" + playing_card_name(choice["playingCard"])
        return "选择" + labels.get(choice.get("itemId"), "游戏牌")
    if kind == "SELL_JOKER":
        return "出售" + joker_name(state["jokers"][index], labels)
    return {
        "NEXT_ROUND": "离开商店",
        "REROLL_SHOP": "刷新商店",
        "REROLL_BOSS": "重新选择首领",
        "CASH_OUT": "领取结算",
        "SKIP_PACK": "跳过卡包",
    }[kind]


def frame(state, action, transition, labels, *, breakdown=False):
    events = {event["type"]: event for event in transition["events"]}
    blind = state["activeBlind"]
    if state["phase"] == "BLIND_SELECT":
        blind = next(b for b in state["blinds"] if b["status"] == "Current")
    name = ("小盲注", "大盲注", "首领关")[blind["slot"]] if blind else ""
    used = consumable_use(state, action, transition, events, labels)
    if used:
        verb = "开包使用" if used["source"] == "卡包" else "使用"
        detail = verb + used["kind"] + " · " + used["name"]
    else:
        detail = describe(state, action, events, name, labels)
    selected = action.get("indices", action.get("targets", []))
    if action["type"] == "MOVE_HAND":
        selected = [action["from"]]
    data = {
        "ante": state["ante"],
        "round": state["round"],
        "phase": state["phase"],
        "blind": name,
        "score": state["roundScore"],
        "target": blind["targetScore"] if blind else 0,
        "money": state["money"],
        "handsLeft": state["handsLeft"],
        "discardsLeft": state["discardsLeft"],
        "hand": ["?" if c["faceDown"] else c["rank"] + c["suit"][0] for c in state["hand"]],
        "handModifiers": [hand_modifiers(c) for c in state["hand"]],
        "jokers": [joker_name(c, labels) for c in state["jokers"]],
        "consumables": [labels[c["id"]] for c in state["consumables"]],
        "action": action["type"],
        "selected": selected,
        "detail": detail,
        "moneyAfter": transition["observation"]["money"],
    }
    hints = [joker_hint(c) for c in state["jokers"]]
    if any(hints):
        data["jokerHints"] = hints
    if used:
        data["used"] = used
    if "HAND_SCORED" in events:
        score = events["HAND_SCORED"]
        data["handScore"] = score["handScore"]
        if breakdown:
            data.update(chips=score["chips"], mult=score["mult"])
        if data["score"] + data["handScore"] != score["roundScore"]:
            raise ValueError("回放分数与计分事件不符")
    elif "HAND_BLOCKED" in events:
        data["handScore"] = 0
    if (
        action["type"] == "SELECT_BLIND"
        and blind["slot"] == 2
        and not blind["disabled"]
        and (rule := labels.get(blind["id"]))
    ):
        data["detail"] += " · " + rule
    return data


def replay_labels(client):
    labels = {
        c["id"]: c["name_zh"]
        for group in ("jokers", "consumables", "vouchers")
        for c in client.catalog(category=group)["items"]
    }
    labels.update({
        b["id"]: BOSSES[b["number"]]
        for b in client.catalog(category="blinds")["items"] if b["number"] in BOSSES
    })
    return labels


def selected_replays(client, run, selected, strategy_id):
    from play import play

    def indexed(file):
        data = json.loads(file.read_text(encoding="utf-8"))
        return {g["seed"]: g for g in data["games"]}

    official = indexed(run / "paired/results.json")
    greedy = indexed(OUT / "greedy.json")
    labels = replay_labels(client)
    replays = {}
    for seed in selected:
        if seed not in greedy or seed not in official:
            raise ValueError("需要正式对照组中的种子")
        traces = []
        for name, expected in ((strategy_id, official[seed]), ("greedy", greedy[seed])):
            if name == "greedy":
                result = play(client, name, seed, CONFIG)
                if result["status"] != expected["status"]:
                    raise ValueError(f"{seed} 贪心策略复现失败")
                actions = client.export_replay()["actions"]
            else:
                actions = json.loads((run / "actions" / f"{seed}.json").read_text())
            state = client.reset(seed=seed, **CONFIG)
            frames = []
            for action in actions:
                transition = client.step(action)
                frames.append(frame(state, action, transition, labels, breakdown=True))
                state = transition["observation"]
            stats = client.stats()
            actual = {key: stats[key] for key in (
                "seed", "round", "steps", "bestHandScore", "bossesDefeated", "invalidActions"
            )}
            actual.update(peakAnte=client.peak, status="win" if state["won"] else "loss")
            if not state["terminal"] or actual != expected or len(frames) != actual["steps"]:
                raise ValueError(f"{name} {seed} 与正式成绩不符，停止导出")
            traces.append({"strategy": name, "game": actual, "frames": frames})
        replays[seed] = replay_data(seed, traces, labels)
    return replays


def measure(engine, server, workers, run=None, selected_seeds=None, strategy_id=None):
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

    if run:
        with Meter(server) as client:
            return [], selected_replays(client, run, selected_seeds, strategy_id or run.name)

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
    replays = {}
    with Meter(server) as client:
        labels = replay_labels(client)
        for pair in selected:
            seed = pair["random"]["seed"]
            traces = []
            for name in PLAYERS:
                if play_one(client, name, seed) != pair[name]:
                    raise ValueError(f"{seed} {name} 无法复现")
                actions = client.export_replay()["actions"]
                expected = client.stats()
                state = client.reset(seed=seed, **CONFIG)
                frames = []
                for action in actions:
                    transition = client.step(action)
                    frames.append(frame(state, action, transition, labels))
                    state = transition["observation"]
                if client.stats() != expected or len(frames) != expected["steps"]:
                    raise ValueError(f"{seed} {name} 重放统计不符")
                traces.append({"strategy": name, "game": pair[name], "frames": frames})
            replays[seed] = replay_data(seed, traces, labels)
    return pairs, replays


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
    if not (engine / "examples/python/play.py").is_file():
        parser.error(f"需要带有示例策略的 {version} 引擎")
    if bool(args.run) != bool(args.seeds):
        parser.error("--run 和 --seeds 须一起传入")
    if args.strategy_id and not args.run:
        parser.error("--strategy-id 需要 --run")
    if args.run and (args.strategy_id or args.run.name) in PLAYERS:
        parser.error("参赛方标识不可与基线同名")
    out = args.out or (OUT.parent / "runs" / args.run.name if args.run else OUT)
    pairs, replays = measure(
        engine, package["server"], args.workers, args.run, args.seeds, args.strategy_id
    )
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
