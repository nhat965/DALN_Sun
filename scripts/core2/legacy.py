"""Cầu nối chỉ phục vụ đối chứng tại Retail. Không có bộ chấm hoặc hàm đọc nhãn."""
from contextlib import contextmanager
from math import dist
from pathlib import Path
from unittest.mock import patch

from scripts.core2 import runtime

runtime.bootstrap()
from scripts import phase2_trace as trace, core30_camera as temporal
from scripts.simulation.market_ai_release import require

engine = trace.engine
np = engine.n.np


def config():
    modules = (temporal, temporal.r.ft.r, engine.e.r, engine.e, engine, trace, trace.run.model.g04_main)
    return dict(trace=trace.config(), code={m.__name__: runtime.pin(Path(m.__file__)) for m in modules},
                driver=runtime.pin(Path(__file__)), support=runtime.pin(engine.ft.OUT/"full-best.pt"))


@contextmanager
def protected():
    engine.torch.set_num_threads(1)
    with patch.object(engine.m.rw, "RetailGroundTruth", side_effect=RuntimeError("Cấm nhãn")):
        yield


def load():
    _, pins, cal = engine.m.read_source()
    rig = {p.camera_id: engine.m.View(p, cal) for p in cal.cameras}
    support = engine.predictor("full", trace.source.read(engine.ft.OUT/"fit.json", trace.source.CORE["fit"]))
    _, topology = trace.source.baseline.gt.tr.load("combined")
    return pins["calibration"].sha256, cal, rig, support, topology


def descriptors(frame, rig):
    """Cùng mô tả hình học với market_neural.observations, truy cập từ khóa thay vì thứ tự."""
    info = {}
    for o in frame:
        s = o.sample
        if s.xy is None:
            continue
        cam = rig[s.camera]
        l, top, r, b = s.box
        head = cam.plane((l+r)/2, top, 1.7)
        foot = cam.plane((l+r)/2, b)
        delta = 0 if head is None or foot is None else min(4., dist(foot, head))
        info[s.token] = (s.score, s.weight, (r-l)/100, (b-top)/150, min(2, (r-l)/(b-top)),
                         float(top <= 2), float(b >= 358), float(l <= 2 or r >= 638), delta,
                         dist(cam.center[:2], s.xy)/10)
    return info


def logits(groups, info, support):
    if not groups:
        return []
    features = []
    for i, g in enumerate(groups):
        values = np.asarray([info[z] for z in g.sources])
        nearest = min([3.] + [dist(g.xy, h.xy) for j, h in enumerate(groups) if i != j])
        features.append([len(g.members), nearest, *values.mean(0), *values.max(0)])
    return list(map(float, support(features)))


def duel(rows, meta, topology):
    """Chỉ gắn lại G04 nhằm tách tác động của từng thành phần."""
    groups = [[(np.asarray((p["x"], p["y"])), tuple(map(tuple, p["sources"])))
               for p in row] for row in rows]
    require(meta["fps"] == temporal.FPS, "G04 sai tần số")
    with patch.object(engine.e, "START", meta["start"]):
        prior = temporal.temporal(groups)
    paired = trace.run.paired(rows, prior)
    results, _ = trace.run.model.g04_main.replay(paired, meta["fps"], topology, mode="duel")
    for row in results:
        trace.run.model.check_frame(row)
    return results
