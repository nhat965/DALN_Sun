"""Render actual local-track contact sheets from locally captured real frames."""

from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path
from typing import Any

import cv2
import numpy as np


def _color(track_id: str) -> tuple[int, int, int]:
    digest = hashlib.sha256(track_id.encode("utf-8")).digest()
    return tuple(int(70 + value % 170) for value in digest[:3])


def _render(image_path: Path, records: list[dict[str, Any]], frame: dict[str, Any]) -> np.ndarray:
    image = cv2.imdecode(np.frombuffer(image_path.read_bytes(), dtype=np.uint8), cv2.IMREAD_COLOR)
    if image is None:
        raise ValueError("Visualization source image cannot be read.")
    for record in records:
        payload = record["payload"]
        values = payload["bounding_box"]["values"]
        x1, y1, x2, y2 = (round(value) for value in values)
        color = _color(payload["local_track_id"])
        thickness = 2 if payload["observation_status"] == "OBSERVED" else 1
        cv2.rectangle(image, (x1, y1), (x2, y2), color, thickness)
        label = (
            f"L{payload['local_track_id']} {payload['track_state']} "
            f"{'OBS' if payload['observation_status'] == 'OBSERVED' else 'PRED'}"
        )
        cv2.putText(image, label, (x1, max(15, y1 - 5)), cv2.FONT_HERSHEY_SIMPLEX,
                    0.42, color, 1, cv2.LINE_AA)
    header = (
        f"{frame['camera_id']} {frame['sensor_id']} frame={frame['source_frame_index']} "
        "LOCAL IDs (camera/sensor scoped)"
    )
    cv2.rectangle(image, (0, 0), (image.shape[1], 26), (0, 0, 0), -1)
    cv2.putText(image, header, (7, 18), cv2.FONT_HERSHEY_SIMPLEX,
                0.43, (255, 255, 255), 1, cv2.LINE_AA)
    return image


def run(request: dict[str, Any]) -> dict[str, Any]:
    output_root = Path(request["output_root"])
    output_root.mkdir(parents=True, exist_ok=True)
    records_by_frame: dict[tuple[str, str, int], list[dict[str, Any]]] = {}
    for record in request["records"]:
        frame = record["frame"]
        key = (frame["camera_id"], frame["sensor_id"], frame["source_frame_index"])
        records_by_frame.setdefault(key, []).append(record)
    by_scope: dict[tuple[str, str], list[np.ndarray]] = {}
    paths: list[str] = []
    for item in request["frames"]:
        source = item.get("visualization_source_path")
        if not source or not item.get("frame"):
            continue
        frame = item["frame"]
        key = (frame["camera_id"], frame["sensor_id"], frame["source_frame_index"])
        rendered = _render(Path(source), records_by_frame.get(key, []), frame)
        target = output_root / (
            f"{frame['camera_id']}-{frame['sensor_id']}-frame-"
            f"{frame['source_frame_index']:06d}.png"
        )
        encoded, buffer = cv2.imencode(".png", rendered)
        if not encoded:
            raise ValueError("Could not write tracking visualization.")
        target.write_bytes(buffer.tobytes())
        paths.append(str(target))
        by_scope.setdefault(key[:2], []).append(rendered)
    contact_paths: list[str] = []
    for (camera_id, sensor_id), images in sorted(by_scope.items()):
        if not images:
            continue
        thumbnail_width = 448
        thumbnails = [
            cv2.resize(image, (thumbnail_width, int(image.shape[0] * thumbnail_width / image.shape[1])))
            for image in images[:12]
        ]
        rows = []
        for index in range(0, len(thumbnails), 3):
            row = thumbnails[index:index + 3]
            while len(row) < 3:
                row.append(np.zeros_like(thumbnails[0]))
            rows.append(np.hstack(row))
        sheet = np.vstack(rows)
        target = output_root / f"{camera_id}-{sensor_id}-contact-sheet.png"
        encoded, buffer = cv2.imencode(".png", sheet)
        if not encoded:
            raise ValueError("Could not write tracking contact sheet.")
        target.write_bytes(buffer.tobytes())
        contact_paths.append(str(target))
    return {"frame_visualizations": paths, "contact_sheets": contact_paths}


if __name__ == "__main__":
    try:
        json.dump(run(json.load(sys.stdin)), sys.stdout, separators=(",", ":"))
    except Exception as error:
        json.dump({"error_type": type(error).__name__, "message": str(error)}, sys.stderr)
        raise SystemExit(1) from error
