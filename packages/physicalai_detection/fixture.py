"""Explicit synthetic fixture tooling; never loads a model or reads NVIDIA images/GT."""

import json
import sys
from pathlib import Path

import numpy as np

from .authority import FIXTURE_SCOPE, SOURCE, fixture_context
from .metrics import canonical
from .producer import resolved_detector_config, write_bundle


class StubDetector:
    def __init__(self):
        self.calls = 0

    def infer(self, rgb):
        from packages.person_detection.core import canonicalize_box, preprocess_sensor_rgb

        _, metadata = preprocess_sensor_rgb(rgb, resolved_detector_config())
        # Predetermined model-free outputs; no GT is passed to this producer.
        detections = (
            [{"bounding_box": canonicalize_box([0, 0, 10, 10], 1920, 1080), "score": 0.9}]
            if self.calls < 3
            else []
        )
        self.calls += 1
        return detections, {"preprocessing": metadata}


def create_fixture(parent, name="predictions"):
    parent = Path(parent)
    parent.mkdir(parents=True, exist_ok=True)
    selection = {
        "kind": "FIXTURE",
        "camera_ids": SOURCE["camera_ids"][:2],
        "start": 0,
        "end_exclusive": 3,
        "stride": 1,
    }
    rgb = np.zeros((1080, 1920, 3), dtype=np.uint8)
    observations = (
        {"context": fixture_context(c, f), "rgb": rgb}
        for c in selection["camera_ids"]
        for f in range(3)
    )
    write_bundle(parent / name, observations, StubDetector(), selection)
    images = []
    for ci, c in enumerate(selection["camera_ids"]):
        for f in range(3):
            rows = (
                []
                if f < 2
                else [
                    {
                        "object_id": i + 1,
                        "line": (1 if ci == 0 else i + 2),
                        "xywh": [i * 20, 0, 10, 10],
                    }
                    for i in range(1 if ci == 0 else 9)
                ]
            )
            images.append({"camera_id": c, "source_frame_index": f, "eligible": f >= 2, "gt": rows})
    gt = {
        "schema_version": "1.0.0",
        "evidence_class": "SYNTHETIC_FIXTURE",
        "dataset_scope": FIXTURE_SCOPE,
        "images": images,
    }
    gtpath = parent / "fixture-gt.json"
    gtpath.write_bytes(canonical(gt) + b"\n")
    return {"bundle": str(parent / name), "gt": str(gtpath)}


if __name__ == "__main__":
    print(json.dumps(create_fixture(sys.argv[1])))
