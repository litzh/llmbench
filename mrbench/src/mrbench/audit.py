"""Answer-blind, target-blind baselines for four-way choice problems."""

from collections import Counter
from math import sqrt

import numpy as np

from .renderer import panel_boxes


def extract_features(image, size):
    features = []
    for _, box in panel_boxes("choice", size)[1][1:]:
        panel = image.crop(box)
        colors = sorted(
            ((n, c) for n, c in panel.getcolors(size * size) if 120 <= c[0] < 246), reverse=True
        )[:3]
        data = np.asarray(panel)
        mask = data[:, :, 0] < 215
        yy, xx = np.nonzero(mask)
        if not len(xx) or not colors:
            raise ValueError("选项图像没有可辨认的物体")
        features.append(
            {
                "colors": colors,
                "area": int(mask.sum()),
                "brightness": float(data[mask].mean()),
                "box": int((np.ptp(xx) + 1) * (np.ptp(yy) + 1)),
            }
        )
    return features


def audit(examples):
    """Use the opposite half as an unlabeled reference palette. Split ties fairly."""
    n = len(examples)
    if not n:
        return {}
    metrics = Counter()
    cut = n // 2
    for training, test in ((examples[:cut], examples[cut:]), (examples[cut:], examples[:cut])):
        freq = Counter(c for features, _ in training for opt in features for _, c in opt["colors"])
        for features, letter in test:
            i = "ABCD".index(letter)

            def credit(name, values, i=i):
                best = max(values)
                metrics[name] += float(values[i] == best) / values.count(best)

            def novelty(option, freq=freq):
                colors = option["colors"]
                return sum(k for k, c in colors if freq[c] < 2) / sum(k for k, _ in colors)

            credit("color", [novelty(f) for f in features])
            for feature in ("area", "brightness", "box"):
                values = [o[feature] for o in features]
                credit(feature + "_max", values)
                credit(feature + "_min", [-x for x in values])
    metrics["position"] = max(Counter(letter for _, letter in examples).values())
    scores = {key: round(v / n, 6) for key, v in metrics.items()}
    limit = 0.25 + 3 * sqrt(0.25 * 0.75 / n)
    return {
        "count": n,
        "chance": 0.25,
        "accuracy": scores,
        "alert_threshold": round(limit, 6),
        "alerts": [k for k, v in scores.items() if v > limit],
        "small_sample": n < 40,
    }
