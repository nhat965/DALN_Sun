"""Descriptive appearance-similarity heatmap; never an identity decision."""
from __future__ import annotations

import json
import sys
from pathlib import Path

import cv2
import numpy as np


def run(request: dict) -> dict:
    labels = request["labels"]
    matrix = np.asarray(request["matrix"], dtype=np.float32)
    if matrix.shape != (len(labels), len(labels)) or not np.isfinite(matrix).all():
        raise ValueError("Similarity matrix is invalid.")
    cell = 72
    image = np.full((130 + cell * len(labels), 160 + cell * len(labels), 3), 255, np.uint8)
    for row in range(len(labels)):
        for column in range(len(labels)):
            value = float(np.clip(matrix[row, column], -1, 1))
            intensity = round((value + 1) * 127.5)
            color = (255 - intensity, intensity, 80)
            x, y = 150 + column * cell, 80 + row * cell
            cv2.rectangle(image, (x, y), (x + cell, y + cell), color, -1)
            cv2.putText(image, f"{value:.3f}", (x + 8, y + 40), cv2.FONT_HERSHEY_SIMPLEX, .42, (0, 0, 0), 1, cv2.LINE_AA)
    for index, label in enumerate(labels):
        short = label.replace("/sensor0/", "/")
        cv2.putText(image, short, (5, 105 + index * cell), cv2.FONT_HERSHEY_SIMPLEX, .38, (0, 0, 0), 1, cv2.LINE_AA)
        cv2.putText(image, str(index + 1), (175 + index * cell, 65), cv2.FONT_HERSHEY_SIMPLEX, .45, (0, 0, 0), 1, cv2.LINE_AA)
    cv2.putText(image, "OSNet appearance cosine similarity - descriptive only, NOT identity matching", (8, 25), cv2.FONT_HERSHEY_SIMPLEX, .5, (0, 0, 180), 1, cv2.LINE_AA)
    target = Path(request["output_path"])
    target.parent.mkdir(parents=True, exist_ok=True)
    ok, encoded = cv2.imencode(".png", image)
    if not ok:
        raise ValueError("Heatmap PNG encoding failed.")
    encoded.tofile(target)
    return {"similarity_heatmap": str(target)}


if __name__ == "__main__":
    json.dump(run(json.load(sys.stdin)), sys.stdout, separators=(",", ":"))
