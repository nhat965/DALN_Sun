"""E01. Phát lại các hộp tổng hợp, qua ByteTrack, Core 2.0 và ShopMap. Không đọc đáp án."""
import argparse
from collections import Counter
import json
from pathlib import Path
import subprocess

from scripts.core2 import runtime
runtime.bootstrap()
from packages.core2.guidance import Guidance
from packages.core2.observations import Scope
from packages.core2.pinhole import LocalStream
from packages.core2.pipeline import Pipeline
from scripts.core2 import synthetic_contract as contract


def settings():
    files = ["scripts/core2/end_to_end.py", "scripts/core2/map_session.mjs", "scripts/core2/runtime.py",
             "scripts/core2/synthetic_contract.py",
             "packages/local_tracking/bytetrack.py", "packages/global_trajectory_fusion/core.mjs",
             *["packages/core2/"+k+".py" for k in ("graph", "geometry", "partition", "observations", "pinhole",
                                                   "identity", "guidance", "pipeline")],
             *["packages/shopmap/"+k+".mjs" for k in ("index", "geometry", "viewer", "mot", "spatial", "example")]]
    return dict(code={f: runtime.pin(runtime.ROOT/f) for f in files},
                support="observed_only", guidance=False, noisePixels=1., asset="synthetic", gallery=False)


def accept_observed(groups, samples):
    # Không áp mạng Retail lên mô phỏng. Chỉ dùng trong phép thử giới hạn này.
    if any(o.scope.asset != "synthetic" for o in samples):
        raise ValueError("Chỉ áp dụng cho các hộp mô phỏng")
    return [1. for _ in groups]


def payload(data, expected, config):
    contract.clock(data)
    s = data["scope"]
    scene = json.loads(data["sceneText"])
    if (s["provenance"] != data["provenance"] or s["provenance"] != "synthetic"
            or s["store_id"] != data["store"] or data["session_id"] != expected or not scene["synthetic_fixture"]
            or scene["asset_type"] != "synthetic" or data["clock"] != "frame_index" or s["measurement_unit"] != "m"):
        raise ValueError("Đầu vào khác với hợp đồng mô phỏng")
    sensors = scene["cameras"]
    scope = Scope(s["store_id"], expected, s["calibration_version"], s["frame_id"],
                  tuple(range(1, 1+len(sensors))), data["fps"], data["start"], "synthetic")
    local = LocalStream(scope, sensors, noise_pixels=config["noisePixels"])
    pipe = Pipeline(scope, Guidance(False, False, False), accept_observed)
    frames, causal, trace = [], [], []
    for t, row in enumerate(data["frames"], scope.first_frame):
        samples, events = local.step(scope, t, row)
        result = pipe.step(t, samples)
        converted, points = [], []
        if result.deferred:
            raise ValueError("Điểm mô phỏng đã bị chặn trước khi xuất")
        for d in result.decisions:
            ids = []
            for o in d.group.members:
                a = o.sample
                cam = local.by_id[a.camera]
                ids.append([cam["id"], a.local])
                x, _, X, y = a.box
                converted.append(dict(scope=s, session_id=expected, frame=t, global_id=d.gid,
                                      camera_id=cam["id"], local_id=a.local, pixel=[(x+X)/2, y],
                                      kind="detection", image_space="shopmap_input", resolution=cam["resolutions"][0],
                                      association_status="MATCHED", merge_status="MERGED", projected=a.xy,
                                      detection=a.detection, start=o.start, previous=o.previous, box=a.box,
                                      confidence=a.score, reactivated=a.reactivated))
            points.append(dict(id=d.gid, sources=ids, xy=d.filtered, raw=d.group.xy, action=d.action,
                               status=d.status, margin=d.margin, alternatives=d.alternatives,
                               competitors=d.competitors, spread=d.group.spread,
                               radius=d.group.covariance.radius()))
        if len(converted) != len(samples):
            raise ValueError("Sai số nguồn trong chặng xuất ShopMap")
        trace.append(dict(events=events, edges=Counter(e.reason for e in result.edges)))
        frames.append(converted)
        causal.append(points)
    if (not frames or local.counts["raw"] != local.counts["OBSERVED"]+local.counts["localUnmatched"]
            or sum(map(len, frames)) != local.counts["OBSERVED"]):
        raise ValueError("Sổ không khép kín")
    feed = dict(scope=s, session_id=expected, fps=scope.fps, clock=data["clock"],
                start=scope.first_frame, frames=frames)
    bridge = dict(source=feed, causal=causal, store=data["store"], sceneText=data["sceneText"], raw=data["frames"])
    details = dict(events=trace, counts=local.counts, source=feed, causal=causal,
                   lifecycle=pipe.manager.lifecycle, issued=pipe.manager.issued)
    return bridge, details


def project(bridge):
    response = subprocess.run(["node", "scripts/core2/map_session.mjs"], cwd=runtime.ROOT,
                              input=json.dumps(bridge, allow_nan=False).encode(),
                              stdout=subprocess.PIPE, check=True, timeout=60)
    return json.loads(response.stdout)


def run(inputs, pin, out):
    cfg = settings()
    index = contract.locked(inputs, pin)
    if index["release"] is not False or not index["inputs"]:
        raise ValueError("Thiếu đối chứng mô phỏng")
    out.mkdir(exist_ok=False)
    results = {}
    for key, stamp in index["inputs"].items():
        if not key.isascii() or not key.replace("-", "").replace("_", "").isalnum() or not key[0].isalnum() or len(key) > 80:
            raise ValueError("Sai tên phiên")
        data = runtime.verify(inputs/(key+".json"), stamp)
        bridge, details = payload(data, key, cfg)
        response = project(bridge)
        contract.source(response["document"], details, data)
        doc = runtime.write(out/(key+".json"), response.pop("document"))
        detail = runtime.write(out/(key+"-trace.json"), {**details, **response})
        results[key] = dict(document=doc, trace=detail, input=stamp)
        print(key, details["issued"], details["counts"], response["projection"]["maxRayDifference"], flush=True)
    if cfg != settings() or runtime.verify(inputs/"seal.json", pin) != index:
        raise ValueError("Nguồn thay đổi")
    print(runtime.write(out/"seal.json", dict(config=cfg, input=pin, files=results, release=False)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("inputs", type=Path)
    p.add_argument("pin")
    p.add_argument("out", type=Path)
    args = p.parse_args()
    run(args.inputs, args.pin, args.out)
