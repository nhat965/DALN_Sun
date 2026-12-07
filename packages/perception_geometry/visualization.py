"""Actual P1-06 world-space visualization using only generated observations."""
from __future__ import annotations

import json
import sys
from itertools import pairwise
from pathlib import Path

import cv2
import numpy as np

COLORS = {"C0001055_v4": (30, 150, 255), "C0001056_v2": (70, 210, 80)}


def _write_png(target: Path, image: np.ndarray) -> None:
    ok, encoded = cv2.imencode(".png", image)
    if not ok:
        raise RuntimeError(f"PNG encoding failed for {target.name}")
    encoded.tofile(target)


def _canvas() -> tuple[np.ndarray, callable]:
    image = np.full((780, 620, 3), 250, np.uint8)
    def point(x: float, y: float) -> tuple[int, int]:
        return (int(70 + (x + 6) / 9 * 500), int(700 - (y + 3) / 13 * 650))
    cv2.rectangle(image, point(-6, 10), point(3, -3), (40, 40, 40), 2)
    cv2.putText(image, "dataset_world XY (metres); publisher bounds", (32, 30), 0, .55, (20,20,20), 1, cv2.LINE_AA)
    return image, point


def run(req: dict) -> dict:
    output = Path(req["output_root"]); output.mkdir(parents=True, exist_ok=True)
    valid = [x for x in req["outcomes"] if x["localization_status"] == "VALID_INTERSECTION"]
    scatter, project = _canvas()
    for item in valid:
        x, y, _ = item["position"]; color = COLORS.get(item["frame"]["camera_id"], (180,80,180))
        cv2.circle(scatter, project(x, y), 3, color, -1, cv2.LINE_AA)
    for item in valid:
        origin = item["world_ray"]["origin"]
        cv2.drawMarker(scatter, project(origin[0], origin[1]), COLORS.get(item["frame"]["camera_id"], (0,0,0)), cv2.MARKER_TRIANGLE_UP, 14, 2)
    scatter_path = output / "world-space-scatter.png"; _write_png(scatter_path, scatter)

    trajectory, project2 = _canvas()
    grouped: dict[str, list] = {}
    for item in valid:
        ident = item["local_track_identity"]
        key = f'{item["frame"]["camera_id"]}/{item["frame"]["sensor_id"]}/{ident["local_track_id"]}'
        grouped.setdefault(key, []).append(item)
    palette = [(230,60,60),(60,180,60),(60,80,230),(200,80,180),(20,170,200),(140,100,20),(80,80,80)]
    for index, (key, items) in enumerate(sorted(grouped.items())):
        items.sort(key=lambda x: x["frame"]["source_frame_index"]); color = palette[index % len(palette)]
        for left, right in pairwise(items):
            if right["frame"]["source_frame_index"] == left["frame"]["source_frame_index"] + 1:
                cv2.line(trajectory, project2(*left["position"][:2]), project2(*right["position"][:2]), color, 2, cv2.LINE_AA)
        for item in items: cv2.circle(trajectory, project2(*item["position"][:2]), 3, color, -1)
        cv2.putText(trajectory, key, (20, 55 + index*19), 0, .4, color, 1, cv2.LINE_AA)
    trajectory_path = output / "local-trajectories.png"; _write_png(trajectory_path, trajectory)

    examples = []
    by_key = {(x["frame"]["camera_id"], x["frame"]["source_frame_index"]): x for x in valid}
    for source in req.get("source_visualizations", []):
        name = Path(source).stem
        match = next((x for (camera, frame), x in by_key.items() if camera in name and f"{frame:06d}" in name), None)
        if not match or len(examples) >= 4: continue
        raw = np.fromfile(source, dtype=np.uint8); image = cv2.imdecode(raw, cv2.IMREAD_COLOR)
        if image is None: continue
        u, v = match["source_pixel"]; cv2.drawMarker(image, (round(u), round(v)), (0,0,255), cv2.MARKER_CROSS, 18, 2)
        x, y, _ = match["position"]
        cv2.putText(image, f"bottom-center ({u:.1f},{v:.1f}) -> world ({x:.2f},{y:.2f}) m", (15,30), 0, .55, (0,0,255), 2, cv2.LINE_AA)
        target = output / f"image-to-world-{len(examples)+1}.png"; _write_png(target, image); examples.append(str(target))
    return {"world_space_scatter": str(scatter_path), "local_trajectories": str(trajectory_path), "image_to_world_examples": examples}


if __name__ == "__main__": json.dump(run(json.load(sys.stdin)), sys.stdout, separators=(",", ":"))
