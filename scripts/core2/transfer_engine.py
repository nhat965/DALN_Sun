"""X01–X03. So cùng nguồn giữa G04 và các bộ liên kết Core 2 đã đóng băng."""
from collections import Counter
from dataclasses import asdict
from math import dist
from time import perf_counter
from unittest.mock import patch

from . import runtime
runtime.bootstrap()
from . import crossing as k12, intervals as k05, stream, source
from packages.core2 import (observations, geometry, graph, pipeline, identity, lifted, guarded,
                            crossing, witnesses, path_consensus)
from packages.local_tracking import bytetrack
from scripts import abcd_tracker, g04_duel_fusion, g04_wild as wild
from scripts.simulation import market_fusion as fusion

NOISE = source.Noise()
LIVE = "K01R"
OFFLINE = "K14R"
PARENT = {"K07": LIVE, OFFLINE: "K07", "K19": OFFLINE, "duel_K19": "duel"}


def settings():
    return dict(guide=asdict(stream.ARMS["control"]), noise=asdict(NOISE), graph=asdict(graph.GraphConfig()),
                identity=asdict(identity.IdentityConfig()), association=asdict(lifted.Config()),
                imageHeightUnits=6, support="allProjected", topology={}, gallery=False, mode="handover",
                parent=PARENT, release=False)


def local_tracks(frames, rate, raw):
    """Bảo toàn chỉ số detector trước lọc. Đối chiếu từng hàng với adapter cũ."""
    tracker = bytetrack.ByteTrack(bytetrack.ByteTrackConfig(new_track_threshold=.45, match_threshold=.85,
                                                          nominal_frame_rate=float(rate)))
    local, links = [], []
    for t, frame in enumerate(frames):
        valid = [(i, list(map(float, p))) for i, p in enumerate(frame) if p[4] >= .1]
        det = [bytetrack.Detection(f"{t}:{i}", tuple(p[:4]), p[4]) for i, (_, p) in enumerate(valid)]
        lookup = {p.detection_id: (valid[i][0], p) for i, p in enumerate(det)}
        row, trace = [], {}
        for tr in tracker.update(t, det):
            if tr.state != "ACTIVE" or tr.observation_status != "OBSERVED":
                continue
            j, d = lookup.pop(tr.detection_id)
            key = str(tr.local_track_id)
            if key in trace:
                raise ValueError("Một local ID có hai hộp")
            trace[key] = j, tr.reactivated
            row.append([key, *map(float, d.xyxy if raw else tr.xyxy), float(tr.score)])
        local.append(row)
        links.append(trace)
    if local != abcd_tracker.run(frames, float(rate), False, raw=raw):
        raise ValueError("Khác ByteTrack gốc")
    return local, links


def covariance(plane, row, position):
    """Vi phân số tại điểm thực sự dùng để chiếu. Chỉ là thang phạt kỹ thuật."""
    if plane is None:
        return geometry.isotropic(NOISE.floor)
    _, l, t, r, b, _ = row
    u = (l+r)/2
    foot, head = plane(u, b, 0.), plane(u, t, 1.7)
    v, z = min(((b, 0.), (t, 1.7)),
               key=lambda p: dist(plane(u, *p), position) if plane(u, *p) is not None else float("inf"))
    if plane(u, v, z) is None or dist(plane(u, v, z), position) > 1e-6:
        raise ValueError("Không truy được điểm chiếu")
    a, c, d, e = (plane(u+dx, v+dy, z) for dx, dy in ((.5,0),(-.5,0),(0,.5),(0,-.5)))
    cov = geometry.isotropic(NOISE.floor)
    if all(q is not None for q in (a, c, d, e)):
        jac = tuple((float(a[i]-c[i]), float(d[i]-e[i])) for i in range(2))
        cov = cov + geometry.isotropic(NOISE.pixel).propagate(jac)
    if l <= 2 or r >= 638 or t <= 2 or b >= 358:
        cov = cov + geometry.isotropic(NOISE.edge)
    if foot is not None and head is not None:
        cov = cov.times(1+min(1., dist(foot, head))**2)
    return cov


def frames(scope, streams, projectors):
    """Một sổ mới mỗi phiên. Trả nguyên cả dòng không chiếu được."""
    if tuple(streams) != scope.cameras or set(projectors) != set(streams):
        raise ValueError("Lệch camera")
    lengths = {len(v) for pair in streams.values() for v in pair}
    if len(lengths) != 1 or 0 in lengths or scope.first_frame != 0:
        raise ValueError("Lệch đồng hồ camera")
    ledger = observations.Ledger(scope)
    for t in range(lengths.pop()):
        batch = []
        for c, (local, links) in streams.items():
            project, plane = projectors[c]
            if {r[0] for r in local[t]} != links[t].keys():
                raise ValueError("Liên kết detector không khớp")
            for row in local[t]:
                k, *corners, score = row
                index, reactivated = links[t][k]
                result = project(row)
                xy, weight, cov = None, 0., None
                if result is not None:
                    xy, weight = tuple(map(float, result[0])), float(result[1])
                    cov = covariance(plane, row, xy)
                batch.append(observations.Sample(c, index, k, tuple(corners), score, xy, cov, weight, reactivated))
        yield ledger.accept(scope, t, batch)


def prior(grouped, hz, on_floor):
    """Cùng prior chuyển động và tọa độ nhóm thô như g04_wild."""
    with patch.object(fusion, "FPS", hz), patch.object(fusion, "on_floor", on_floor):
        old = list(wild.d.transfer.r.ft.r.replay(grouped))
    return [[dict(id=p["id"], x=float(xy[0]), y=float(xy[1]), sources=p["sources"])
             for (xy, _), p in zip(groups, row, strict=True)] for groups, row in zip(grouped, old, strict=True)]


def observed(rows):
    return [[((o.sample.camera, o.sample.local), wild.np.asarray(o.sample.xy), o.sample.weight)
             for o in row.values() if o.sample.xy is not None] for row in rows]


def verify_sources(rows, data):
    for frame, values in zip(rows, data, strict=True):
        expected = {z for z, o in values.items() if o.sample.xy is not None}
        if g04_duel_fusion.check_frame(frame) != expected:
            raise ValueError("Thêm, mất hoặc đổi nguồn khi chuyển miền")


def fixed_manager(scope, rows, data):
    """Cô lập bộ gán ID, giữ nguyên từng nhóm và từng tâm của Duel."""
    model = identity.Manager(scope)
    result = []
    for t, (row, samples) in enumerate(zip(rows, data, strict=True)):
        groups = [graph.fuse([samples[tuple(z)] for z in p["sources"]], robust=False, center=(p["x"], p["y"]))
                  for p in row]
        result.append([d.point() for d in model.step(t, groups)])
    k05.immutable(rows, result)
    return result


def stable(rows, peer, raw, data, starts, hz):
    """K07 rồi K14R. Chỉ kiểm chủ của điểm, không tách nhóm bằng mạng Retail."""
    whole = k05.intervals.collect(rows, starts, hz, whole=True)
    changed, _, stats = lifted.refine(rows, whole, [peer], hz)
    k05.immutable(rows, changed)
    history = witnesses.History(changed, starts, hz)
    owners = [{p["id"]: p for p in row} for row in changed]
    proposals, _ = crossing.proposals(changed, history)
    details = []
    for q in proposals:
        fit, reason = crossing.alternatives(q, changed, owners, data, hz, floor=NOISE.floor)
        # Chế độ owner không đọc điểm hỗ trợ.
        details.append((q, {False: (fit, reason, None)}))
    _, _, actions, counts = k12.apply(changed, raw, details, "owner", hz)
    plans = guarded.make_plans(changed, actions, "stable", starts, NOISE.floor)
    final, logs = guarded.apply(changed, plans, hz, lifted.Config())
    k05.immutable(changed, final)
    return changed, final, dict(lifted=stats, candidates=len(proposals), decisions=counts, plans=len(logs),
                                applied=sum(len(p["applied"]) for p in logs))


def run(scope, batches, *, floor=None, original_rate=None):
    hz, times, info = scope.fps, {}, {}
    rate = hz if original_rate is None else float(original_rate)
    if round(rate) != hz or (floor is None and len(scope.cameras) != 1):
        raise ValueError("Sai chế độ hoặc đồng hồ")
    engine = pipeline.Pipeline(scope, stream.ARMS["control"], lambda groups, _: [0.] * len(groups))
    data, starts, live, raw, joint = [], [], [], [], []
    counts, clock, cameras = Counter(), [], {str(c):Counter() for c in scope.cameras}
    for t, batch in enumerate(batches):
        begin = perf_counter()
        out = engine.step(t, batch)
        live.append(out.points())
        clock.append(perf_counter()-begin)
        data.append({o.sample.token: o for o in batch})
        starts.append({o.sample.token: o.start for o in batch})
        raw.append(out.evidence())
        joint.append([(wild.np.asarray(g.xy), g.sources) for g in out.groups])
        counts.update(stream.counters(out))
        for o in batch:
            cam = cameras[str(o.sample.camera)]
            cam["observed"] += 1
            cam["projected" if o.sample.xy is not None else "outside"] += 1
    if not clock or sum(c["projected"] for c in cameras.values()) != counts["kept"]:
        raise ValueError("Số quan sát không khép")
    times.update(liveSeconds=sum(clock), liveP50ms=float(wild.np.median(clock)*1000),
                 liveP95ms=float(wild.np.percentile(clock, 95)*1000))
    info.update(cameras=cameras, kept=counts["kept"], fallback=counts["fallback"], ticks=len(clock))
    begin = perf_counter()
    if floor is not None:
        base = prior([fusion.group(z) for z in observed(data)], hz, floor)
    else:
        base = [[dict(id=o.sample.local, x=o.sample.xy[0], y=o.sample.xy[1], sources=[list(o.sample.token)])
                 for o in f.values()] for f in data]
    results = {"prior": base}
    for m in ("G04", "duel"):
        begin_mode = perf_counter()
        pred, audit = wild.model.replay(base, rate, {}, m)
        k05.immutable(base, pred)
        results[m] = pred
        if m == "duel":
            info["duelInterventions"] = len(audit)
        else:
            info["G04Audit"] = dict(audit)
        times[m+"Seconds"] = perf_counter()-begin_mode
    times["priorSeconds"] = perf_counter()-begin-times["G04Seconds"]-times["duelSeconds"]
    if rate != hz:
        results["rounded_duel"] = wild.model.replay(base, hz, {}, "duel")[0]
        k05.immutable(base, results["rounded_duel"])
    results["fixed"] = fixed_manager(scope, base, data)
    results[LIVE] = live
    begin = perf_counter()
    if floor is not None:
        peer = wild.model.replay(prior(joint, hz, floor), hz, {}, "duel")[0]
    else:
        peer = results.get("rounded_duel", results["duel"])
    results["K07"], results[OFFLINE], info["arbitration"] = stable(live, peer, raw, data, starts, hz)
    times["offlineExtraSeconds"] = perf_counter()-begin
    for key in ("K19", "duel_K19"):
        begin = perf_counter()
        parent = results[PARENT[key]]
        revised, delta, trace = path_consensus.refine(parent, starts, hz, "handover")
        k05.immutable(parent, revised)
        results[key] = revised
        info[key] = dict(blocks=len(trace["blocks"]), candidates=len(trace["links"]),
                         added=len(delta["added"]), removed=len(delta["removed"]))
        times[key+"Seconds"] = perf_counter()-begin
    for pred in results.values():
        verify_sources(pred, data)
    return results, info, times
