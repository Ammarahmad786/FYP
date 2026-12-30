"""Scores background removal on photos with hand-made labels.

    uv run --group eval python -m eval.matte FOLDER    # FOLDER holds NAME_image.jpg + NAME_mask.png

A frame counts as correct when the person found and the labelled person overlap by at least 90%
(intersection over union). Label 0 is background; every other label is part of the person. The
second line leaves out bags in the hand (label 16 in this dataset): the model is meant to keep people,
not the things they carry.
"""

from __future__ import annotations

import sys
from pathlib import Path

import cv2
import numpy as np

from app import matte

CORRECT_IOU = 0.9
BAG = 16


def iou(found: np.ndarray, person: np.ndarray, count: np.ndarray) -> float:
    return float((found & person & count).sum() / max(1, ((found | person) & count).sum()))


def main() -> None:
    names, everything, no_bags = [], [], []
    for path in sorted(Path(sys.argv[1]).glob("*_image.*")):
        image = cv2.imread(str(path))
        label = cv2.imread(str(path.with_name(path.name.split("_image")[0] + "_mask.png")), cv2.IMREAD_GRAYSCALE)
        if image is None or label is None:
            continue
        rgb = cv2.cvtColor(image, cv2.COLOR_BGR2RGB)
        matter = matte.Matter()
        # The model settles over the first frames of a shot, as it does in a video.
        for _ in range(4):
            found = matter(rgb) > 127
        label = cv2.resize(label, (rgb.shape[1], rgb.shape[0]), interpolation=cv2.INTER_NEAREST)
        names.append(path.name)
        everything.append(iou(found, label > 0, np.ones_like(found)))
        no_bags.append(iou(found, label > 0, label != BAG))
    for title, values in (("with bags", np.array(everything)), ("without bags", np.array(no_bags))):
        print(f"{title}: images {len(values)}  mean IoU {values.mean():.3f}  correct (IoU >= {CORRECT_IOU}) {100 * (values >= CORRECT_IOU).mean():.1f}%")
    print("worst without bags:", ", ".join(f"{n} {v:.2f}" for v, n in sorted(zip(no_bags, names))[:6]))


if __name__ == "__main__":
    main()
