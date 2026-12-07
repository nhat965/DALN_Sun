"""OpenCV-only static evidence visualizations for P1-08."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import cv2
import numpy as np


def _write_png(file_path: Path, image: np.ndarray) -> None:
    ok, encoded = cv2.imencode(".png", image)
    if not ok:
        raise RuntimeError("PNG encoding failed.")
    file_path.write_bytes(encoded.tobytes())


def _short_track(key: str) -> str:
    parts = key.split("/")
    return f"{parts[2]}:{parts[-1]}"


def _matrix_image(tracklets: list[dict], candidates: list[dict]) -> np.ndarray:
    left = [item for item in tracklets if item["camera_id"] == "C0001055_v4"]
    right = [item for item in tracklets if item["camera_id"] == "C0001056_v2"]
    lookup = {(item["source_track_key"], item["target_track_key"]): item for item in candidates}
    cell_width, cell_height = 210, 130
    margin_left, margin_top = 180, 95
    shape = (margin_top + len(left) * cell_height + 60, margin_left + len(right) * cell_width + 20, 3)
    image = np.full(shape, 245, dtype=np.uint8)
    cv2.putText(image, "P1-08 candidate evidence: provisional cost, NOT identity probability", (20, 30), cv2.FONT_HERSHEY_SIMPLEX, 0.65, (20, 20, 20), 1, cv2.LINE_AA)
    cv2.putText(image, "Rows C0001055_v4; columns C0001056_v2", (20, 58), cv2.FONT_HERSHEY_SIMPLEX, 0.48, (50, 50, 50), 1, cv2.LINE_AA)
    for column, target in enumerate(right):
        cv2.putText(image, _short_track(target["track_key"]), (margin_left + column * cell_width + 20, margin_top - 20), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (20, 20, 20), 1, cv2.LINE_AA)
    for row, source in enumerate(left):
        cv2.putText(image, _short_track(source["track_key"]), (10, margin_top + row * cell_height + 55), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (20, 20, 20), 1, cv2.LINE_AA)
        for column, target in enumerate(right):
            candidate = lookup[(source["track_key"], target["track_key"])]
            x1, y1 = margin_left + column * cell_width, margin_top + row * cell_height
            x2, y2 = x1 + cell_width - 4, y1 + cell_height - 4
            cost = candidate.get("cost", {}).get("total")
            if cost is None:
                color, cost_text = (210, 210, 210), "cost: n/a"
            else:
                intensity = int(max(0, min(255, 255 * (1 - cost))))
                color, cost_text = (80, intensity, 255 - intensity // 2), f"cost: {cost:.3f}"
            cv2.rectangle(image, (x1, y1), (x2, y2), color, -1)
            cv2.rectangle(image, (x1, y1), (x2, y2), (80, 80, 80), 1)
            reason = candidate.get("decision_reason", candidate.get("rejection_reason", ""))
            short_reason = {
                "COMPETING_CANDIDATE_WITHIN_AMBIGUITY_MARGIN": "WITHIN AMBIGUITY MARGIN",
                "INSUFFICIENT_ALIGNED_OBSERVATIONS": "INSUFFICIENT ALIGNED OBS",
                "NO_COMPUTATIONAL_TIMELINE_OVERLAP": "NO TIMELINE OVERLAP",
                "GEOMETRY_DISTANCE_GATE_FAILED": "GEOMETRY GATE FAILED",
            }.get(reason, reason)
            lines = [cost_text, candidate["decision"], short_reason[:27], short_reason[27:54]]
            for line_index, text in enumerate(lines):
                cv2.putText(image, text, (x1 + 8, y1 + 24 + 24 * line_index), cv2.FONT_HERSHEY_SIMPLEX, 0.39, (20, 20, 20), 1, cv2.LINE_AA)
    return image


def _world_image(tracklets: list[dict], candidates: list[dict]) -> np.ndarray:
    width, height, margin, top_margin = 1100, 850, 80, 120
    image = np.full((height, width, 3), 250, dtype=np.uint8)
    x_min, x_max, y_min, y_max = -6.0, 3.0, -3.0, 10.0

    def pixel(point: list[float]) -> tuple[int, int]:
        x = margin + int((point[0] - x_min) / (x_max - x_min) * (width - 2 * margin))
        y = height - margin - int((point[1] - y_min) / (y_max - y_min) * (height - margin - top_margin))
        return x, y

    for x_value in range(-6, 4):
        x, _ = pixel([x_value, 0])
        cv2.line(image, (x, top_margin), (x, height - margin), (225, 225, 225), 1)
        cv2.putText(image, str(x_value), (x - 8, height - 45), cv2.FONT_HERSHEY_SIMPLEX, 0.4, (70, 70, 70), 1)
    for y_value in range(-3, 11):
        _, y = pixel([0, y_value])
        cv2.line(image, (margin, y), (width - margin, y), (225, 225, 225), 1)
        cv2.putText(image, str(y_value), (35, y + 4), cv2.FONT_HERSHEY_SIMPLEX, 0.4, (70, 70, 70), 1)
    colors = {"C0001055_v4": (210, 90, 30), "C0001056_v2": (30, 130, 230)}
    for tracklet in tracklets:
        points = sorted((int(frame), values) for frame, values in tracklet["spatial"].items())
        previous = None
        for frame_index, values in points:
            current = pixel(values)
            cv2.circle(image, current, 3, colors[tracklet["camera_id"]], -1)
            if previous is not None and frame_index == previous[0] + 1:
                cv2.line(image, previous[1], current, colors[tracklet["camera_id"]], 2)
            previous = (frame_index, current)
        if points:
            cv2.putText(image, _short_track(tracklet["track_key"]), pixel(points[0][1]), cv2.FONT_HERSHEY_SIMPLEX, 0.38, colors[tracklet["camera_id"]], 1, cv2.LINE_AA)
    matched_count = sum(candidate["decision"] == "MATCHED" for candidate in candidates)
    cv2.putText(image, "P1-08 dataset_world tracklets (metre)", (20, 30), cv2.FONT_HERSHEY_SIMPLEX, 0.68, (20, 20, 20), 1, cv2.LINE_AA)
    cv2.putText(image, f"Accepted cross-camera links: {matched_count}; physical synchronization UNVERIFIED", (20, 58), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (20, 20, 150), 1, cv2.LINE_AA)
    cv2.putText(image, "No smoothing, interpolation, surveyed floor or identity Ground Truth", (20, 82), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (50, 50, 50), 1, cv2.LINE_AA)
    return image


def render(request: dict) -> dict[str, str]:
    output = Path(request["output_root"])
    output.mkdir(parents=True, exist_ok=False)
    matrix_path = output / "candidate-evidence-matrix.png"
    world_path = output / "world-space-association.png"
    _write_png(matrix_path, _matrix_image(request["tracklets"], request["candidates"]))
    _write_png(world_path, _world_image(request["tracklets"], request["candidates"]))
    return {"candidate_evidence_matrix": str(matrix_path), "world_space_association": str(world_path)}


def main() -> None:
    try:
        json.dump(render(json.load(sys.stdin)), sys.stdout, separators=(",", ":"))
    except Exception as error:
        json.dump({"error_type": type(error).__name__, "message": str(error)}, sys.stderr)
        raise SystemExit(1) from error


if __name__ == "__main__":
    main()
