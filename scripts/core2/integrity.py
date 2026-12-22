"""I03 · Xác nhận chuỗi nguồn, không sử dụng kết quả Global ID hoặc tham chiếu."""
import argparse
from collections import Counter
from pathlib import Path
from unittest.mock import patch

from scripts.core2 import runtime, source, retail_geometry
from packages.core2 import observations, geometry

runtime.bootstrap()
from scripts import mmptrack_market_transfer as rig


def check(folder, key, entry, cal, pin):
    scope, cameras = source.profile(key, entry, cal, pin)
    counts, by_cam = Counter(), {c: Counter() for c in scope.cameras}
    for frame, groups in source.stream(folder, key, entry, scope, cameras):
        index = {o.sample.token: o for o in frame}
        active, deferred = [], [(o, "outside") for o in frame if o.sample.xy is None]
        counts["frames"] += 1
        counts["sameLocalDifferentCamera"] += len(frame)-len({o.sample.local for o in frame})
        for g in groups:
            members = [index[tuple(z)] for z in g["sources"]]
            if g["logit"] >= 0:
                active.append(members)
            else:
                deferred.extend((o, "support") for o in members)
        observations.partition(frame, active, deferred)
        counts["observations"] += len(frame)
        counts["passed"] += sum(map(len, active))
        counts["deferred"] += len(deferred)
        for o in frame:
            item = by_cam[o.sample.camera]
            item["observations"] += 1
            item["tracklets"] += int(o.frame == o.start)
            item["afterGap"] += int(o.previous is not None and o.previous[0] < o.frame - 1)
            item["reactivated"] += int(o.sample.reactivated)
            item["projection"] += int(o.sample.xy is not None)
    if counts["observations"] != counts["passed"] + counts["deferred"]:
        raise ValueError("Không khép sổ")
    print(key, counts, flush=True)
    return dict(counts=counts, cameras=by_cam, trace=entry["trace"])


def run(folder, out):
    def settings():
        return {p.__name__: runtime.pin(Path(p.__file__)) for p in
                (source, runtime, observations, geometry, retail_geometry, rig)} | {"driver": runtime.pin(Path(__file__))}
    config = settings()
    out.mkdir(exist_ok=False, parents=True)
    index = source.index(folder)
    with patch.object(rig.rw, "RetailGroundTruth", side_effect=RuntimeError("Cấm nhãn")):
        _, pins, cal = rig.read_source()
        reports = {k: check(folder, k, v, cal, pins["calibration"].sha256) for k, v in index.items()}
    if config != settings() or index != source.index(folder):
        raise ValueError("Đổi mã hoặc nguồn")
    print(runtime.write(out / "seal.json", dict(code=config, trace=source.TRACE, results=reports)))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("a01", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    run(args.a01, args.out)
