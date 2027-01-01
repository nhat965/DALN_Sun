"""Sensor0 projectability and image changes on the two *separate* Site03 presentations."""
import argparse
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

import numpy as np

from packages.calibration.camera_models import CameraModelError, Polynomial8Model
from packages.calibration.geometry import RigidTransform
from packages.spatial_foundation.dt02_ground import ground
from scripts.site03_public_prepare import CFG, MANIFEST, REPO, check, safe, verify

SCALE = 81 / 28
STEP, WIDTH, HEIGHT = 15, 896, 672
BOUNDS = [-6, -3, 3, 10]
RULE = {"cellSide": 0.5, "anchor": "CENTER", "z": 0, "sensor": 0, "stride": STEP,
        "patchSide": 9, "changeThreshold": 8, "grayLevels": 256}
GRID = [(i/2 - 5.75, j/2 - 2.75, 0.) for j in range(26) for i in range(18)]
MANIFEST_SHA = "63c04ba70c5867a63b171001500c6ce59667a4e5f7de73261246425b322d091d"
CFG_SHA = "e512c418807a2bc1b424a96a2a8fe3cde9a73492ec02e8849e8adc1712454f8f"


def timeout():
    end = os.getenv("RETAIL_JOB_END")
    if not end:
        return 45
    remaining = (dt.datetime.fromisoformat(end)-dt.datetime.now(dt.timezone.utc)).total_seconds() - 5
    check(remaining >= 1, "Time limit")
    return min(45, remaining)


def read_json(file, sha):
    verify(safe(file), sha)
    return json.loads(file.read_bytes())


def source(existing, stage, role):
    """Qualify raw clock, scene and cameras independently, with no annotations or history joins."""
    for name, expected in [("configs/research/site03-replay-continuity-1.json", CFG_SHA),
                           ("datasets/manifests/perceive-site03-scenario007.json", MANIFEST_SHA)]:
        check(hashlib.sha256((REPO / name).read_bytes().replace(b"\r\n", b"\n")).hexdigest() == expected,
              "Unregistered source")
    check(role in {"reference", "secondary"} and CFG["license"] == MANIFEST["license"] == "CC-BY-NC-4.0"
          and CFG["use"] == "NON_COMMERCIAL_RESEARCH_ONLY" and CFG["coordinateFrame"] == "dataset_world"
          and CFG["reference"] == MANIFEST["session_id"] and CFG["secondary"] == "006_site03_tracks"
          and CFG["revision"] == "6cf0e1066653f7efe1d0aae5c49860b19ef9a6e5", "Source scope changed")
    check(safe(existing).name == "perceive" and safe(stage).name == "Perceive-Site03", "Wrong public roots")
    session = CFG[role]

    def locate(name):
        file = safe(existing / "testcases" / session / name)
        return safe(stage / name) if role == "secondary" and not file.exists() else file

    manifest = read_json(locate("manifest.json"), CFG[role+"Manifest"])
    check(manifest["type"] == "SceneManifest" and manifest["scene-key"] == CFG["scene"] == MANIFEST["scene_id"]
          and manifest["epoch"] == CFG["epoch"] and [v["camera"] for v in manifest["videos"]] == CFG["order"],
          "Wrong presentation scope or camera order")
    scene = read_json(existing / MANIFEST["scene_calibration_file"], CFG["sceneSha256"])
    check(scene["scene-key"] == CFG["sceneRevision"] and scene["bcam-keys"] == CFG["order"]
          and scene["hist-aabb"] == BOUNDS and scene["global-transformation"].get("scale", 1) == 1,
          "Invalid scene geometry")
    calibration = []
    assets = []
    for i, (entry, clip, camera) in enumerate(zip(MANIFEST["cameras"], manifest["videos"], CFG["order"], strict=True)):
        check(entry["id"] == camera and clip["file"] == camera+".mp4" and clip["fps"] == STEP
              and clip["timestamp"] == manifest["epoch"], "Camera manifest changed")
        sha = CFG["calibration"][i]
        asset = read_json(existing / entry["calibration"], sha)
        check(asset["camera-id"] == CFG["calibrationAliases"].get(camera, camera), "Unmatched binocular asset")
        calibration.append({"camera_id": camera, "payload": asset, "sha256": sha})
        video = locate(clip["file"])
        digest = entry["sha256"] if role == "reference" else CFG["secondarySha256"][i]
        verify(video, digest, None if role == "reference" else CFG["secondaryBytes"][i])
        assets.append((camera, video, digest))
    # Session-local input to the published ray model, never the other session's results.
    return {"contract_version": "1.0.0", "scene": {"payload": scene, "sha256": CFG["sceneSha256"]},
            "calibrations": calibration, "session": session}, assets


def sample_points(contract, camera):
    """Keep a center if the native P0-08 projection and the DT-02 ray/plane inverse agree."""
    scene = contract["scene"]["payload"]
    i = scene["bcam-keys"].index(camera)
    sensor = contract["calibrations"][i]["payload"]["sensor0"]
    model = Polynomial8Model.from_publisher_json(sensor)
    pose = scene["bcam-transforms"][i]
    global_pose = scene["global-transformation"]
    inverse = RigidTransform.from_quaternion_xyzw(
        "sensor0_optical", "scene", pose["rotation"], pose["translation"]
    ).then(RigidTransform.from_quaternion_xyzw(
        "scene", "dataset_world", global_pose["rotation"], global_pose["translation"]
    )).inverse()
    indexes, pixels, errors, invalid = [], [], [], {}
    for j, point in enumerate(GRID):
        if j % 32 == 0:
            timeout()
        try:
            native = model.project(inverse.transform_point(point))
        except CameraModelError as exc:
            invalid[exc.code] = invalid.get(exc.code, 0) + 1
            continue
        check(model.is_pixel_in_domain(native), "Projected center outside calibrated domain")
        encoded = native/SCALE
        back = ground(contract, camera, encoded.tolist())
        error = float(np.linalg.norm(np.array(back["world"])-point))
        check(error <= 1e-5 and np.linalg.norm(np.array(back["pixel"])-encoded) < 1e-3, "DT-02 inverse drift")
        indexes.append(j)
        pixels.append(encoded)
        errors.append(error)
    check(len(indexes) + sum(invalid.values()) == len(GRID) and indexes, "Grid accounting")
    return np.array(indexes), np.array(pixels), max(errors), invalid


def samples(video, frames):
    """One image per 15 presentation slots. Verify PTS before sampling by index."""
    command = ["ffprobe", "-v", "error", "-threads", "2", "-select_streams", "v:0", "-show_entries",
               "stream=width,height,time_base,r_frame_rate,start_pts:frame=pts,best_effort_timestamp",
               "-of", "json", video]
    data = json.loads(subprocess.check_output(command, timeout=timeout()))
    stream, = data["streams"]
    check([stream[k] for k in ("width", "height", "time_base", "r_frame_rate", "start_pts")] ==
          [2 * WIDTH, HEIGHT, "1/15360", "15/1", 0], "Presentation layout")
    check(len(data["frames"]) == frames and all(x["pts"] == x["best_effort_timestamp"] == j*1024
          for j, x in enumerate(data["frames"])), "Missing or misaligned signal")
    command = ["ffmpeg", "-nostdin", "-v", "error", "-xerror", "-threads", "2", "-i", video, "-map", "0:v:0",
               "-filter_threads", "1", "-vf", r"select=not(mod(n\,15)),crop=896:672:0:0,format=gray",
               "-fps_mode", "passthrough", "-f", "rawvideo", "-"]
    buf = subprocess.check_output(command, timeout=timeout())
    return np.frombuffer(buf, dtype=np.uint8).reshape(len(range(0, frames, STEP)), HEIGHT, WIDTH)


def masks(support, change):
    """Baseline and omissions, keeping the baseline observation domain fixed."""
    any_camera = support.any(axis=0)
    base = change.any(axis=0)
    out = []
    for skip in range(-1, len(support)):
        keep = np.arange(len(support)) != skip
        cameras = support[keep].sum(axis=0)
        observed = change[keep].any(axis=0)
        check(not (observed & (cameras == 0)).any() and not (observed & ~base).any(), "Invalid observation mask")
        lost = base & ~observed
        out.append({"excluded": None if skip == -1 else CFG["order"][skip],
                    "withSignal": int((cameras > 0).sum()), "twoOrMore": int((cameras >= 2).sum()),
                    "lostSignal": int((any_camera & (cameras == 0)).sum()), "changedCellIntervals": int(observed.sum()),
                    "withSignalNoChange": int(((cameras > 0) & ~observed).sum()),
                    "lostChangeNoSignal": int((lost & (cameras == 0)).sum()),
                    "lostChangeWithOtherSignal": int((lost & (cameras > 0)).sum())})
    return out


def evaluate(existing, stage, role):
    contract, assets = source(existing, stage, role)
    frames = 500 if role == "reference" else 400
    n = len(range(0, frames, STEP))
    support = np.zeros((len(assets), len(GRID)), dtype=bool)
    change = np.zeros((len(assets), n-1, len(GRID)), dtype=bool)
    audit = []
    cells = {}
    for i, (camera, video, digest) in enumerate(assets):
        indexes, pixels, peak, excluded = sample_points(contract, camera)
        cells[camera] = indexes.tolist()
        # A complete 9 x 9 patch inside sensor0 is required. No padding.
        x, y = np.rint(pixels).astype(int).T
        keep = (x >= 4) & (x < WIDTH-4) & (y >= 4) & (y < HEIGHT-4)
        valid = indexes[keep]
        support[i, valid] = True
        gray = samples(video, frames)
        off = np.arange(-4, 5)
        patches = gray[:, y[keep, None, None]+off[:, None], x[keep, None, None]+off]
        mad = np.abs(np.diff(patches.astype(np.int16), axis=0)).mean(axis=(-1, -2))
        change[i][:, valid] = mad >= RULE["changeThreshold"]
        audit.append({"camera": camera, "videoSha256": digest, "projectable": len(indexes),
                      "patches": len(valid), "rejected": excluded, "maxNumericRoundTrip": peak,
                      "changes": int(change[i].sum()), "patchSha256": hashlib.sha256(patches.tobytes()).hexdigest()})
        print(contract["session"], camera, "sampled", n, "presentations", file=sys.stderr, flush=True)
    return {"session": contract["session"], "manifestSha256": CFG[role+"Manifest"], "rule": RULE, "samples": n,
            "slots": frames, "grid": len(GRID), "outsideDomain": int((~support.any(axis=0)).sum()),
            "cameras": audit, "masks": masks(support, change), "cells": cells}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--existing", type=Path, required=True)
    parser.add_argument("--stage", type=Path, required=True)
    parser.add_argument("--role", choices=("reference", "secondary"), required=True)
    args = parser.parse_args()
    print(json.dumps(evaluate(args.existing, args.stage, args.role), allow_nan=False))
