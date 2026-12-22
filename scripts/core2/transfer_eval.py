"""Chấm các băm đã niêm phong. Chỉ xuất thống kê theo phiên, không xuất ID."""
from collections import Counter
from pathlib import Path
import platform
from . import runtime, transfer_engine as engine, duel_comparison
from packages.core2 import edits
from scripts import g04_real as real, core30_train, box_tracking
from scripts.g04_eval import scoring
from scripts.simulation.market_ai_score import np


def config(driver, part, extra=()):
    from packages.core2 import (partition, guidance, ownership, trajectory, handover, offline, rescue)
    from scripts import (real_local_check, graph52_train, g04_main, g04_duel_fusion, yolo_tracker_follow,
                         core40_transfer, graph52, abcd_tracker)
    from scripts.simulation import market_ai_score, predict_market_neural
    w = engine.wild
    modules = (runtime, engine, duel_comparison, edits, core30_train, box_tracking,
               box_tracking.fit, box_tracking.fit.tr, scoring, real_local_check, graph52_train, g04_main,
               g04_duel_fusion, yolo_tracker_follow, core40_transfer, graph52, abcd_tracker,
               market_ai_score, predict_market_neural, partition, guidance, ownership,
               trajectory, handover, offline, rescue, w, w.cap, w.cap.y, w.wt, w.zipper,
               engine.k12, engine.k05, engine.k05.intervals, engine.stream, engine.source,
               engine.observations, engine.geometry, engine.graph, engine.pipeline, engine.identity,
               engine.lifted, engine.guarded, engine.crossing, engine.witnesses, engine.path_consensus,
               engine.bytetrack, engine.fusion, scoring.d.transfer.r.ev.e, *extra)
    return dict(part=part, python=platform.python_version(), numpy=np.__version__,
                protocol=runtime.pin(runtime.ROOT/"reports/research/core2_20261222/EXTERNAL_PROTOCOL.md"),
                evaluator=runtime.pin(Path(__file__)), driver=runtime.pin(driver), policy=engine.settings(),
                code={m.__name__:runtime.pin(Path(m.__file__)) for m in modules}, release=False)


def pins(rows):
    return {k: runtime.digest(r) for k, r in rows.items()}


def verify(rows, seal):
    if pins(rows) != seal or "duel" not in rows or not rows["duel"]:
        raise ValueError("Dự đoán thay đổi sau niêm phong")


def events(rows, hits):
    previous = {}
    result = {"adjacent": {}, "gap": {}}
    for t, (frame, links) in enumerate(zip(rows, hits, strict=True)):
        if len(set(links.values())) != len(links):
            raise ValueError("Trùng người khớp")
        for j, actor in links.items():
            k = frame[j]["id"]
            if actor in previous:
                u, last = previous[actor]
                result["adjacent" if u+1 == t else "gap"][actor, u, t] = last != k
            previous[actor] = t, k
    return result


def paired(base, other, people):
    result = {}
    for kind in ("adjacent", "gap"):
        pair = duel_comparison.by_actor(base[kind], other[kind], people)
        delta = [p["reductionOnCommon"] for p in pair["people"].values() if p["common"]]
        result[kind] = dict(**pair["total"], improved=sum(d > 0 for d in delta),
                            worse=sum(d < 0 for d in delta), unchanged=delta.count(0),
                            noOpportunity=len(people)-len(delta),
                            excludingBest=sum(delta)-max([0, *delta]))
    return result


def edge_quality(before, after, hits):
    """So các cạnh có thật, không đếm sự khác biệt do chỉ đổi tên ID."""
    engine.k05.immutable(before, after)
    old, new = edits.index(before), edits.index(after)
    def tally(edges):
        stat = Counter(correct=0, wrong=0, unknown=0)
        for (t, i), (u, j) in edges:
            a, b = hits[t].get(i), hits[u].get(j)
            stat["unknown" if a is None or b is None else "correct" if a == b else "wrong"] += 1
        return dict(stat, total=len(edges))
    return dict(added=tally(new-old), removed=tally(old-new))


def common_windows(rows, truth, hits, hz):
    """Bắt đầu cùng mục tiêu mỗi 10 giây. Tách mốc tham chiếu vắng khỏi lỗi dự đoán."""
    width = 10*hz
    result = {}
    for t in range(0, len(truth)-width, width):
        for j, actor in hits[t].items():
            key = rows[t][j]["id"]
            count = Counter(same=0, missing=0, unpaired=0, other=0, absent=0)
            for u in range(t+1, t+width+1):
                if all(p["id"] != actor for p in truth[u]):
                    count["absent"] += 1
                    continue
                index = next((i for i, p in enumerate(rows[u]) if p["id"] == key), None)
                if index is None:
                    count["missing"] += 1
                elif index not in hits[u]:
                    count["unpaired"] += 1
                else:
                    count["same" if hits[u][index] == actor else "other"] += 1
            result[actor,t] = count
    return result


def same_start(a, b):
    shared = a.keys() & b.keys()
    def values(windows):
        out = Counter(same=0, missing=0, unpaired=0, other=0, absent=0)
        for key in shared:
            out.update(windows[key])
        return dict(out)
    before, after = values(a), values(b)
    if before["absent"] != after["absent"] or sum(before.values()) != sum(after.values()):
        raise ValueError("Lệch mẫu giữa các mốc có nhãn")
    return dict(starts=len(shared), before=before, after=after, beforeOnly=len(a)-len(shared),
                afterOnly=len(b)-len(shared))


def floor(rows, truth, hz, *, inside=lambda p: True):
    """Mọi bộ chấm chính đều là bộ cũ. So chéo riêng số sự kiện theo người."""
    people = sorted({p["id"] for frame in truth for p in frame})
    if not people:
        raise ValueError("Không có nhãn hợp lệ")
    aliases = {p: i for i, p in enumerate(people)}
    scores, opportunities, windows, all_hits = {}, {}, {}, {}
    for arm, series in rows.items():
        positions = [[j for j,p in enumerate(f) if inside(p)] for f in series]
        restricted = [[f[j] for j in idx] for f, idx in zip(series, positions, strict=True)]
        m = scoring.metrics(restricted, truth, hz)
        spatial = scoring.d.transfer.r.ev.e.metrics(truth, restricted)
        match = spatial["matching"]["0.5"]
        if any(m[k] != match[k] for k in ("tp","precision","recall","idf1","switches","changesAfterGap")):
            raise ValueError("Điểm sàn lệch")
        hits = [core30_train.matches(f, gt, t) for t,(f,gt) in enumerate(zip(restricted, truth, strict=True))]
        ev = opportunities[arm] = events(restricted, hits)
        if (sum(ev["adjacent"].values()) != m["switches"] or sum(ev["gap"].values()) != m["changesAfterGap"]
                or sum(map(len,hits)) != m["tp"] or len(ev["adjacent"]) != match["adjacent"]):
            raise ValueError("Số chuyển tiếp khác bộ chấm")
        windows[arm] = common_windows(restricted, truth, hits, hz)
        if len(windows[arm]) != m["started"]:
            raise ValueError("Sai số điểm khởi đầu")
        all_hits[arm] = [{ids[j]:actor for j,actor in h.items()} for ids,h in zip(positions,hits,strict=True)]
        scores[arm] = {**m, **match, "people":len(people), "reference":spatial["reference"],
                       "predicted":spatial["predicted"], "countMAE":spatial["countMAE"],
                       "countBias":spatial["bias"], "outsideROI":sum(map(len,series))-spatial["predicted"]}
    for arm, m in scores.items():
        m["vsDuel"] = paired(opportunities["duel"], opportunities[arm], aliases)
        m["common10s"] = same_start(windows["duel"], windows[arm])
        if arm in engine.PARENT:
            parent = engine.PARENT[arm]
            m["edgeQuality"] = edge_quality(rows[parent], rows[arm], all_hits[parent])
            m["matchInstability"] = sum(
                sum(left.get(j) != right.get(j) for j in left.keys() | right.keys())
                for left,right in zip(all_hits[parent], all_hits[arm], strict=True))
    return scores


def prefix(xml, key, total):
    doc = real.cav.ET.parse(xml).getroot()
    if doc.get("name", "").lower() != key.lower():
        raise ValueError("Nhãn không thuộc video")
    labels = doc.findall("frame")
    if not 0 < len(labels) <= total or any(int(f.get("number")) != t for t,f in enumerate(labels)):
        raise ValueError("Nhãn trống, lệch gốc, thủng hoặc dài hơn video")
    return labels


def box_links(labels, pred):
    """Cùng thứ tự và cùng hàm IoU của BOX-T."""
    people, hits = set(), []
    for frame, row in zip(labels, pred, strict=True):
        ref = {}
        for o in frame.findall("objectlist/object"):
            key, box = int(o.get("id")), o.find("box")
            x, y, w, h = (float(box.get(k)) for k in ("xc","yc","w","h"))
            if key in ref or w <= 0 or h <= 0:
                raise ValueError("Hộp tham chiếu không hợp lệ")
            ref[key] = np.clip([x-w/2, y-h/2, x+w/2, y+h/2], 0, [384,288,384,288])
        people.update(ref)
        boxes = np.asarray([p[1:5] for p in row], dtype=float).reshape(-1,4)
        gt = np.asarray(list(ref.values())).reshape(-1,4)
        ids = list(ref)
        hits.append({j:ids[i] for i,j in box_tracking.fit.tr.match(gt, boxes)})
    return {p:i for i,p in enumerate(sorted(people))}, hits


def single(predictions, xml, key):
    """Hộp luôn được trả về theo đúng thứ tự local của detector."""
    rows = {k:[[{"id":p[0], "box":p[1:5]} for p in row] for row in frames]
            for k,frames in predictions.items()}
    for r in rows.values():
        engine.k05.immutable(rows["duel"], r)
    scores = {k:real.stats(v) for k,v in predictions.items()}
    if xml is None:
        for name, series in rows.items():
            old, new = edits.index(rows["duel"]), edits.index(series)
            scores[name].update(addedVsDuel=len(new-old), removedVsDuel=len(old-new))
        return scores
    labels = prefix(xml, key, len(rows["duel"]))
    n = len(labels)
    people, hits = box_links(labels, predictions["duel"][:n])
    opportunities = {k:events(v[:n], hits) for k,v in rows.items()}
    for name, series in predictions.items():
        m = real.cav.evaluate(xml, series[:n])
        if (m.get("frames") != n or m["tp"] != sum(map(len,hits)) or
                m["IDSW"] != sum(sum(z.values()) for z in opportunities[name].values())):
            raise ValueError("Bất đồng với BOX-T")
        scores[name].update(m, people=len(people), unlabelled=len(series)-n,
                            vsDuel=paired(opportunities["duel"], opportunities[name], people))
        if name in engine.PARENT:
            scores[name]["edgeQuality"] = edge_quality(rows[engine.PARENT[name]][:n], rows[name][:n], hits)
    return scores
