"""Paired measurements. One base example per shape, skill and input format."""

from collections import Counter, defaultdict
from itertools import combinations

from .config import LEVELS
from .evaluator import FAILURES, VALID, _match, _reconstruct, _wilson
from .geometry import canonical_key
from .voxlang import parse_voxlang

MODALITIES = ("png", "svg", "voxlang", "coordinates")
PASS_LEVEL = 0.7


def _counts(rows):
    correct = sum(r["correct"] for r in rows)
    return dict(
        total=len(rows),
        valid=sum(r["valid"] for r in rows),
        correct=correct,
        accuracy=correct / len(rows),
    )


def _groups(rows, *keys):
    groups = defaultdict(list)
    for row in rows:
        groups[tuple(row[k] for k in keys)].append(row)
    return groups


def _threshold(key, rows):
    ability, modality, difficulty = key
    stats = _counts(rows)
    chance = rows[0]["chance"]
    if any(row["chance"] != chance for row in rows):
        raise ValueError("同一能力的猜测概率不一致")
    if len({row["shape_id"] for row in rows}) != len(rows):
        raise ValueError("同一门槛分组存在重复基准结构")

    def adjust(value):
        return (value - chance) / (1 - chance)

    lo, hi = map(adjust, _wilson(stats["correct"], len(rows)))
    verdict = "uncertain"
    if len(rows) >= 8 and any(
        r.get("status") not in ("api_error", "timeout", "missing_response") for r in rows
    ):
        if lo >= PASS_LEVEL:
            verdict = "pass"
        elif hi < PASS_LEVEL:
            verdict = "fail"
    return dict(
        ability=ability,
        modality=modality,
        difficulty=difficulty,
        **stats,
        chance=chance,
        adjusted=adjust(stats["accuracy"]),
        ci95=[lo, hi],
        verdict=verdict,
    )


def _pair_stats(pairs, changed=False):
    n = len(pairs)
    return dict(
        total=n,
        both_correct_rate=sum(a["correct"] and b["correct"] for a, b in pairs) / n,
        consistency=sum(
            a["valid"] and b["valid"] and ((a["selected_key"] != b["selected_key"]) == changed)
            for a, b in pairs
        )
        / n,
        delta=sum(b["correct"] - a["correct"] for a, b in pairs) / n,
    )


def _four_way(groups, expected):
    n = len(groups)
    aligned = sum(
        all(r["valid"] for r in g) and len({r["selected_key"] for r in g}) == expected
        for g in groups
    )
    return dict(
        total=n,
        all_correct_rate=sum(all(r["correct"] for r in g) for g in groups) / n if n else None,
        consistency=aligned / n if n else None,
    )


def _similarity(rows, field):
    """Fixed bins, on baseline discrimination items only, within each input format."""
    groups = defaultdict(list)
    for r in rows:
        if r["ability"] != "discrimination" or field not in r:
            continue
        score = r[field]
        label = (
            "< 50%"
            if score < 0.5
            else "50–<70%"
            if score < 0.7
            else "70–<85%"
            if score < 0.85
            else "≥ 85%"
        )
        groups[r["modality"] + " · " + label].append(r)
    return {
        k: _counts(v)
        for k, v in sorted(
            groups.items(), key=lambda p: (p[1][0]["modality"], min(r[field] for r in p[1]))
        )
    }


def profile(details):
    """Compare only observed pairs. A missing variant is not a failed response."""
    if not details:
        raise ValueError("没有诊断明细")
    base = []
    by_group = defaultdict(dict)
    for row in details:
        entry = by_group[row["group_id"]]
        key = (row["modality"], row["variant"])
        if key in entry:
            raise ValueError("题组内表征与变体重复")
        entry[key] = row
        if row["variant"] == "base":
            base.append(row)
    variants, transfer = defaultdict(list), defaultdict(list)
    permutations, targets = [], []
    for entry in by_group.values():
        for (modality, variant), row in entry.items():
            original = entry.get((modality, "base"))
            if not original:
                continue
            if variant != "base":
                variants[variant].append((original, row))
            else:
                group = [
                    entry.get((modality, v)) for v in ("base", "permute1", "permute2", "permute3")
                ]
                if all(group):
                    permutations.append(group)
                group = [
                    entry.get((modality, v)) for v in ("base", "mirror", "edit", "mirror_edit")
                ]
                if all(group):
                    targets.append(group)
        for a, b in combinations(MODALITIES, 2):
            if (a, "base") in entry and (b, "base") in entry:
                transfer[f"{a}→{b}"].append((entry[a, "base"], entry[b, "base"]))
    result = _counts(details)
    for field in ("symmetry", "mirror_similarity", "edit_iou"):
        result[f"by_{field}"] = _similarity(base, field)
    for field in ("ability", "difficulty", "modality", "variant", "type"):
        result[f"by_{field}"] = {k: _counts(rows) for (k,), rows in _groups(details, field).items()}
    thresholds = _groups(base, "ability", "modality", "difficulty")
    result.update(
        thresholds=[
            _threshold(k, thresholds[k])
            for k in sorted(thresholds, key=lambda k: (k[0], k[1], list(LEVELS).index(k[2])))
        ],
        pairs={
            k: _pair_stats(v, k in ("mirror", "edit", "mirror_edit")) for k, v in variants.items()
        },
        transfer={k: _pair_stats(v) for k, v in transfer.items()},
        all_permutations=_four_way(permutations, 1),
        all_targets=_four_way(targets, 4),
    )
    return result


def diagnostic_score(items, predictions, diff_dir):
    details = []
    for item in items:
        row = {
            key: item[key]
            for key in (
                "id",
                "shape_id",
                "difficulty",
                "type",
                "ability",
                "modality",
                "variant",
                "group_id",
                "cube_count",
                "segment_count",
                "branch_count",
                "answer",
                "symmetry",
                "mirror_similarity",
                "edit_iou",
            )
        }
        pred = predictions.get(item["id"], {})
        response = pred.get("response") or ""
        row["chance"] = {"binary": 0.5, "choice": 0.25, "reconstruct": 0.0}[row["type"]]
        if pred.get("status") in FAILURES:
            row["status"] = pred["status"]
        elif not response.strip():
            row["status"] = "missing_response"
        elif row["type"] == "reconstruct":
            row.update(_reconstruct(item, response, diff_dir))
        else:
            row.update(_match(item, response))
        row["correct"] = row["status"] in ("correct", "exact_match")
        row["valid"] = row["status"] in VALID
        row["selected_key"] = None
        if row["valid"]:
            if row["type"] == "reconstruct":
                row["selected_key"] = repr(canonical_key(parse_voxlang(response).pts))
            elif row["type"] == "binary":
                row["selected_key"] = row["predicted"][0]
            else:
                row["selected_key"] = next(
                    o["key"] for o in item["options"] if o["label"] == row["predicted"][0]
                )
        details.append(row)
    status = dict(Counter(r["status"] for r in details))
    stats = profile(details)
    stats["valid_accuracy"] = stats["correct"] / stats["valid"] if stats["valid"] else None
    recon = [r for r in details if r["type"] == "reconstruct"]
    if recon:
        stats["mean_3d_iou"] = sum(r.get("iou", 0) for r in recon) / len(recon)
        stats["exact_match_rate"] = _counts(recon)["accuracy"]
    return dict(task="diagnostic", **stats, status_counts=status, details=details)
