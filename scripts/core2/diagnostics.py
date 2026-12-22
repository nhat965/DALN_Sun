"""D01 · Giải thích mọi mốc quan sát. Chỉ đọc nhãn để chẩn đoán, không sinh dự đoán."""
import argparse
from collections import Counter, defaultdict
from math import dist
from pathlib import Path

from scripts.core2 import runtime

runtime.bootstrap()
import numpy as np
from scripts import phase2_audit as audit
from scripts.core2 import retail_geometry as adapter
from scripts.simulation.market_ai_release import require
from scripts.simulation import market_occlusion

trace = audit.driver
engine = trace.engine
LAGS = tuple(range(-5, 6))


def disposition(rig, cam, o, group):
    """Chỉ ra đúng bước đầu tiên từ chối. Đối chiếu nhánh cũ với tia độc lập."""
    l, top, r, b = o["box"]
    u = (l + r) * 0.5
    foot, head = adapter.intersection(cam, o)
    require((foot is None) == (o["foot"] is None), "Tia không nhất quán")
    inverse = None
    if foot is not None:
        require(dist(foot[0], o["foot"]) < 1e-8, "Lệch đơn vị, trục hoặc mặt phẳng")
        inverse = dist(cam.pixel(*foot[0]), (u, b))
        require(inverse < 1e-7, "Không chiếu ngược được")
    row = [o["local"], l, top, r, b, o["score"]]
    legacy = rig.observe(row)
    if legacy is None:
        require(o["projected"] is None and group is None, "Nguồn vượt miền")
        if r <= 0 or l >= 640 or b <= 0 or top >= 360:
            reason = "raster"
        elif foot is None:
            reason = "ray"
        else:
            base = head if b >= 358 and top > 2 and head is not None else foot
            if not engine.n.f.on_floor(base[0]):
                reason = "base_" + ("x_neg" if base[0][0] < 0 else "y_neg" if base[0][1] < 0
                                    else "x_max" if base[0][0] > engine.n.f.FLOOR_WIDTH else "y_max")
            else:
                clean = market_occlusion.OcclusionCamera.observe(rig, row)
                require(clean is not None and any(clean[0] > rig.extent), "Chưa giải thích được miền")
                reason = "retail_extent"
        return "outside", reason, None, None, inverse
    xy, weight = legacy
    require(o["projected"] is not None and group is not None and weight == o["projected"][2],
            "Mất quan sát, support hoặc trọng số")
    if dist(xy, foot[0]) <= 1e-8:
        kind, jac = "foot", foot[1]
    else:
        require(head is not None and dist(xy, head[0]) <= 1e-8, "Không xác minh được điểm thay chân")
        kind, jac = ("clipped_head" if b >= 358 else "inferred_head"), head[1]
    return ("accepted" if group["logit"] >= 0 else "support"), kind, xy, jac, inverse


def stats(values):
    if not values:
        return {"n": 0}
    return dict(n=len(values), mean=float(np.mean(values)), p50=float(np.median(values)),
                p95=float(np.quantile(values, .95)), aboveHalf=sum(int(x > .5) for x in values))


def probe_lag(t, actor, xy, refs, store):
    if t + LAGS[0] < 0 or t + LAGS[-1] >= len(refs):
        return
    positions = [refs[t + lag].get(actor) for lag in LAGS]
    if None in positions or dist(positions[0], positions[-1]) < .25:
        return
    store.append([dist(pt, xy) for pt in positions])


def lag_stats(samples):
    if not samples:
        return {"n": 0}
    table = np.asarray(samples)
    mean = np.mean(table, axis=0)
    differences = table[:, LAGS.index(0)] - table[:, np.argmin(mean)]
    return dict(n=len(samples), offsets=list(LAGS), means=mean.tolist(),
                lowest=LAGS[int(np.argmin(mean))], improving=int((differences > 0).sum()))


def summarize(obs, errors):
    return dict(counts=dict(sorted(obs.items())), errors={k: stats(v) for k, v in sorted(errors.items())})


def other_cameras(tags, accepted, key):
    actor = tags[key]
    other = [z for z, label in tags.items() if z[0] != key[0] and label == actor]
    return int(bool(other)), int(any(z in accepted for z in other))


def evaluate(folder, key, entry, calibration):
    _, rig, _, meta = trace.run.inputs(key)
    meta2, truth, _, strict = audit.metric.cohort(key)
    require(entry["meta"] == meta == meta2 and not meta["physicalSyncVerified"], "Phiên hoặc đồng hồ khác")
    cameras = adapter.cameras(calibration)
    require(cameras.keys() == rig.keys(), "Lệch bộ camera")
    refs = [{str(p["id"]): (p["x"], p["y"]) for p in row} for row in truth]
    duel = audit.read(folder / key / "duel.json", entry["duel"])
    counts, errors = defaultdict(Counter), defaultdict(lambda: defaultdict(list))
    lags, residuals = defaultdict(list), defaultdict(list)
    tracks = defaultdict(list)
    roundtrip = 0.0
    for entry in trace.stream(folder, key, entry):
        t, tags = entry["t"], strict[entry["t"]]
        kept = {tuple(z) for g in duel[t] for z in g["sources"]}
        hits = {str(a) for a in audit.metric.audit.matches(duel[t], truth[t], t).values()}
        for obs in entry["observations"]:
            c, k, p = obs["camera"], obs["local"], obs["projected"]
            group = entry["groups"][obs["group"]] if obs["group"] is not None else None
            actor = tags.get((c, k))
            ref = refs[t].get(actor)
            stage, why, base, jac, inv = disposition(rig[c], cameras[c], obs, group)
            require(((c, k) in kept) == (stage == "accepted"), "Phân loại khác thực tế")
            roundtrip = max(roundtrip, inv or 0)
            l, y, r, b = obs["box"]
            edge = l <= 2 or r >= 638 or y <= 2 or b >= 358
            # Vùng 4×3 theo đáy giữa, chỉ phục vụ phân tầng chẩn đoán.
            zone = (max(0, min(3, int((l+r)/320))), max(0, min(2, int(b/120))))
            region = f"{zone[0]}-{zone[1]}"
            if stage != "accepted":
                tracks[c, stage, k].append(((l+r)/2, b, r-l, b-y, obs["score"], actor is not None, t))
            for axis in ((c, "all"), (c, stage), (c, "region/" + region)):
                co, er = counts[axis], errors[axis]
                co["local"] += 1
                co["reason/" + why] += 1
                co["decision/" + stage] += 1
                co["edge"] += int(edge)
                co["top"] += int(y <= 2)
                co["lowScore"] += int(obs["score"] < .45)
                co["single"] += int(group is not None and len(group["sources"]) == 1)
                co["voted"] += int(actor is not None)
                co["unknown"] += int(actor is None)
                if ref is None:
                    continue
                co["reference"] += 1
                if stage != "accepted":
                    any_vote, accepted_vote = other_cameras(tags, kept, (c, k))
                    co["hasOtherVote"] += any_vote
                    co["hasAcceptedOtherVote"] += accepted_vote
                    co["floorMatched"] += int(actor in hits)
                    co["noFloorMatch"] += int(actor not in hits)
                if obs["foot"] is not None:
                    er["foot"].append(dist(obs["foot"], ref))
                if p is not None:
                    er["beforeResidual"].append(dist(base, ref))
                    er["source"].append(dist(p[:2], ref))
                    er["group"].append(dist((group["x"], group["y"]), ref))
                    co["withinHalf"] += int(dist(p[:2], ref) <= .5)
                    co["nearUnmatched"] += int(actor not in hits and dist(p[:2], ref) <= .5)
                    co["mixed"] += int(len({tags.get(tuple(z)) for z in group["sources"]} - {None}) > 1)
            if ref is not None and p is not None:
                probe_lag(t, actor, p[:2], refs, lags[c])
                residuals[c].append((p[0]-ref[0], p[1]-ref[1], *jac[0], *jac[1],
                                     int(edge), int(why != "foot"), int(stage == "accepted")))
    results = {}
    for c in cameras:
        require(counts[c, "all"]["local"] == sum(counts[c, s]["local"]
                for s in ("accepted", "support", "outside")), "Thiếu quyết định")
        local = {s: summarize(co, errors[cam, s]) for (cam, s), co in counts.items() if cam == c}
        principal = {}
        for s in ("outside", "support"):
            largest = sorted([items for (cam, stage, _), items in tracks.items() if (cam, stage) == (c, s)],
                             key=len, reverse=True)
            principal[s] = [dict(n=len(items), median=np.median(items, axis=0).tolist()[:5],
                                 p90Range=(np.quantile(items,.95,axis=0)-np.quantile(items,.05,axis=0))[:2].tolist(),
                                 votes=sum(int(row[5]) for row in items), start=items[0][-1], stop=items[-1][-1]+1)
                            for items in largest[:5]]
            require(sum(map(len, largest)) == counts[c, s]["local"], "Mất dòng giải thích")
        results[c] = dict(stages=local, lag=lag_stats(lags[c]), dominant=principal)
    return dict(cameras=results, roundtripMaxPx=roundtrip), residuals


def matrix_parts(rows):
    # J J^T có đơn vị m²/px². Sàn phương sai hấp thụ các nguồn sai số ngoài lượng tử hóa.
    a, b, c, d = rows[:, 2:6].T
    return a*a+b*b, a*c+b*d, c*c+d*d


def fit(rows):
    from scipy.optimize import nnls
    xx, _, yy = matrix_parts(rows)
    norm2 = (rows[:, :2]**2).sum(axis=1)
    scale = xx + yy
    design = np.column_stack((scale, np.full(len(rows), 2.), rows[:, 6]*2, rows[:, 7]*2))
    coeff, _ = nnls(design, norm2)
    return dict(uniform=[0., float(norm2.mean()/2), 0., 0.],
                pixel=[float(norm2.sum()/scale.sum()), 0., 0., 0.], mixed=coeff.tolist())


def uncertainty(rows, coeff):
    xx, xy, yy = matrix_parts(rows)
    noise, offset, clipped, head = coeff
    floor = offset + rows[:, 6]*clipped + rows[:, 7]*head
    xx, xy, yy = noise*xx+floor, noise*xy, noise*yy+floor
    x, y = rows[:, :2].T
    det = xx*yy-xy*xy
    require(np.all(det > 0), "Mô hình suy biến")
    mahal = (yy*x*x + xx*y*y - 2*xy*x*y)/det
    sigma = np.sqrt(xx+yy)
    bands = []
    # Các mẫu cùng độ bất định không chia tùy theo thứ tự khung.
    cuts = np.unique(np.quantile(sigma, [.25, .5, .75]))
    for j in np.unique(np.searchsorted(cuts, sigma)):
        where = np.searchsorted(cuts, sigma) == j
        bands.append(dict(n=int(where.sum()), expected=float(np.mean(sigma[where]**2)**.5),
                          rmse=float(np.mean(x[where]**2+y[where]**2)**.5)))
    return dict(n=len(rows), nees2=float(mahal.mean()/2), one=float(np.mean(mahal <= 1)),
                two=float(np.mean(mahal <= 4)), nllNoConst=float(np.mean(mahal + np.log(det))/2),
                bands=bands)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("a01", type=Path)
    p.add_argument("out", type=Path)
    args = p.parse_args()
    engine.torch.set_num_threads(1)
    parent = audit.checked(args.a01)
    _, pins, calibration = engine.m.read_source()
    args.out.mkdir(parents=True, exist_ok=False)

    def settings():
        from packages.core2 import geometry
        modules = (runtime, adapter, geometry, audit, audit.metric, market_occlusion, engine.m, engine.n.f)
        return dict(driver=runtime.pin(Path(__file__)), diagnostics=True, release=False, trace=audit.PIN,
                    dependencies={m.__name__: runtime.pin(Path(m.__file__)) for m in modules},
                    scoring=audit.metric.dependencies(), calibration=pins["calibration"].sha256)

    config = settings()
    files, models = {}, None
    for key, entry in parent["index"].items():
        require(entry["meta"]["calibration"] == config["calibration"], "Khác hiệu chuẩn")
        report, residuals = evaluate(args.a01, key, entry, calibration)
        if key == "retail0-c":
            models = fit(np.vstack([np.asarray(v) for v in residuals.values()]))
        require(models is not None, "Thiếu dữ liệu ước lượng thang sai số")
        for c, item in report["cameras"].items():
            values = np.asarray(residuals[c])
            item["covariance"] = {m: uncertainty(values, coeff) for m, coeff in models.items()}
            stages = item["stages"]
            print(key, c, [[stages[k]["counts"].get(j, 0) for j in ("local", "voted", "nearUnmatched")]
                           for k in ("outside", "support", "accepted")], flush=True)
        files[key] = runtime.write(args.out / (key + ".json"), report)
    require(settings() == config and parent == audit.checked(args.a01), "Đổi dữ liệu hoặc mã")
    print(runtime.write(args.out / "seal.json", dict(config=config, files=files, fit=models)))


if __name__ == "__main__":
    main()
