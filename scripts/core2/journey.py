"""E01. Đánh giá mô phỏng sau niêm phong, không dùng để lựa chọn mô hình trên khách thật."""
import argparse
from collections import Counter, defaultdict
from itertools import combinations, groupby
import json
from math import dist, isfinite
from pathlib import Path

from scripts.core2 import runtime
runtime.bootstrap()
import numpy as np
from scipy.optimize import linear_sum_assignment
from scripts.core2 import synthetic_contract as contract


TRUTH = "a5f8f3e2b607ac7b35127b72f9406213f3e18013a0fc6cf86e115fe49854c257"


def matches(ref, pred, gate=.5):
    if not isfinite(gate) or gate <= 0:
        raise ValueError("Sai bán kính")
    delta = np.array([[dist(p, (q["x"], q["y"])) for q in pred] for p in ref]).reshape(len(ref), len(pred))
    if not np.isfinite(delta).all():
        raise ValueError("Sai tọa độ")
    # Phí bỏ cặp lớn hơn tổng chi phí của mọi cặp hợp lệ trong khung.
    rows, cols = linear_sum_assignment(np.where(delta <= gate, delta, (len(ref)+1)*gate))
    return [(int(i), int(j), float(delta[i, j])) for i, j in zip(rows, cols, strict=True) if delta[i, j] <= gate]


def route(zones):
    return [k for k, _ in groupby(z for z in zones if z is not None)]


def transitions(history):
    seen = [(t, z) for t, z in enumerate(history) if z is not None]
    return [(i, j, u == t+1) for (t, i), (u, j) in zip(seen, seen[1:]) if i != j]


def evaluate(document, details, reference, data):
    contract.source(document, details, data)
    session = document["session"]
    w = json.loads(document["sceneText"])["width"]
    fps, rows = session["fps"], session["frames"]
    if (document["format"] != "shopmap-synthetic-v1" or session["scope"]["provenance"] != "synthetic"
            or session["session_id"] != reference["session_id"] or details["source"]["scope"] != session["scope"]
            or details["source"]["session_id"] != session["session_id"] or document["summary"]["release"] is not False
            or session["clock"] != "frame_index" or session["start"] != 0 or not rows):
        raise ValueError("Sai phiên chấm")
    people = len(reference["frames"][0]["points"])
    ids = sorted({p["id"] for frame in rows for p in frame})
    columns = {g: i for i, g in enumerate(ids)}
    counts = np.zeros((people, len(ids)), dtype=np.int64)
    timeline = [[None]*len(rows) for _ in range(people)]
    zones = [[] for _ in timeline]
    tracks = {gid: [None]*len(rows) for gid in ids}
    metric, flags = Counter(), Counter()
    errors, count_error = [], []
    source_map = defaultdict(set)

    def zone(x):
        return int(3*x/w) if 0 <= x < w else -1

    for t, (ref, row, sources, notes) in enumerate(zip(reference["frames"], rows, details["source"]["frames"],
                                                     details["notes"], strict=True)):
        if len(ref["points"]) != people or len({p["id"] for p in row}) != len(row):
            raise ValueError("Đổi số người tham chiếu hoặc trùng ID")
        raw = data["frames"][t]
        if (set(ref["people"]) != raw.keys() or any(
                len(labels) != len(raw[c]) or any(type(i) is not int or not 0 <= i < people for i in labels)
                or len(set(labels)) != len(labels) for c, labels in ref["people"].items())
                or any(len(point) != 2 or not all(map(isfinite, point)) for point in ref["points"])):
            raise ValueError("Nhãn hoặc tọa độ ngoài miền đáp án")
        used, by_gid, by_person = set(), defaultdict(list), defaultdict(set)
        pairs = set()
        for s in sources:
            camera, index, gid = s["camera_id"], s["detection"], s["global_id"]
            if (s["kind"] != "detection" or type(index) is not int or index < 0 or s["frame"] != t
                    or (camera, index) in used or s["scope"] != session["scope"] or s["session_id"] != session["session_id"]):
                raise ValueError("Lỗi provenance")
            used.add((camera, index))
            p = ref["people"][camera][index]
            by_gid[gid].append(p)
            by_person[p].add(gid)
            pairs.add((gid, camera, s["local_id"]))
            source_map[gid].add(p)
        visible = {p for labels in ref["people"].values() for p in labels}
        if (set(by_gid) != {p["id"] for p in row} or len(pairs) != len(sources)
                or pairs != {(p["id"], c, l) for p in row for c, l in p["sources"]}):
            raise ValueError("Mất khóa sau phép chiếu")
        metric["noDetection"] += people-len(visible)
        metric["sourceCount"] += len(used)
        metric["splitPeople"] += sum(len(gids) > 1 for gids in by_person.values())
        metric["mixedGroups"] += sum(len(set(values)) > 1 for values in by_gid.values())
        metric["wrongPairs"] += sum(i != j for values in by_gid.values() for i, j in combinations(values, 2))
        metric["totalPairs"] += sum(len(v)*(len(v)-1)//2 for v in by_gid.values())
        for p, xy in enumerate(ref["points"]):
            zones[p].append(zone(xy[0]))
        for q in row:
            tracks[q["id"]][t] = zone(q["x"])
        for item in notes:
            flags.update(item["flags"])
        count_error.append(abs(people-len(row)))
        for p, j, d in matches(ref["points"], row):
            gid = row[j]["id"]
            counts[p, columns[gid]] += 1
            timeline[p][t] = gid
            errors.append(d)
            metric["wrongSourceMatch"] += int(p not in by_gid[gid])
    if metric["sourceCount"] != details["counts"]["OBSERVED"] or details["counts"]["raw"] != reference["counts"]["detections"]:
        raise ValueError("Lệch tổng nguồn")
    ii, jj = linear_sum_assignment(counts, maximize=True)
    aligned = {int(i): ids[j] for i, j in zip(ii, jj, strict=True) if counts[i, j] > 0}
    per = []
    for p, (history, actual) in enumerate(zip(timeline, zones, strict=True)):
        gid = aligned.get(p)
        predicted = tracks[gid] if gid is not None else [None]*len(rows)
        dwell = [abs(actual.count(i)-predicted.count(i))/fps for i in range(3)]
        hits = [(t, g) for t, g in enumerate(history) if g is not None]
        adjacent = list(zip(hits, hits[1:]))
        gaps = sum(not edge[2] for edge in transitions(predicted))
        visible = [(i, j) for i, j, ok in transitions(predicted) if ok]
        per.append(dict(unobservedZoneTransitions=gaps,
                        observedZoneRoute=(route(actual) == route(predicted) and not gaps),
                        directZoneTransitions=len(visible), person=p+1, matched=len(hits), missing=len(rows)-len(hits),
                        idtp=int(counts[p, columns[gid]]) if gid else 0, ids=len(set(g for t, g in hits)),
                        switches=sum(t+1 == u and g != h for (t, g), (u, h) in adjacent),
                        gapSwitches=sum(t+1 < u and g != h for (t, g), (u, h) in adjacent),
                        gaps=sum(t+1 < u for (t, _), (u, _) in adjacent), dwellMAE=sum(dwell)/3,
                        sameZoneRoute=route(actual) == route(predicted),
                        correctZoneFrames=sum(a == b for a, b in zip(actual, predicted, strict=True))))
    idtp = sum(v["idtp"] for v in per)
    predicted = sum(map(len, rows))
    expected = people*len(rows)
    return dict(synthetic=True, reference=expected, predicted=predicted, issued=len(ids),
                matched=len(errors), missing=expected-len(errors), unmatched=predicted-len(errors),
                switches=sum(v["switches"] for v in per), gapSwitches=sum(v["gapSwitches"] for v in per),
                sourceImpureIDs=sum(len(v) > 1 for v in source_map.values()), countMAE=sum(count_error)/len(rows),
                spatialIDF1=2*idtp/(expected+predicted), correctRoutes=sum(v["sameZoneRoute"] for v in per),
                observedRoutes=sum(v["observedZoneRoute"] for v in per),
                unobservedZoneTransitions=sum(v["unobservedZoneTransitions"] for v in per),
                dwellMAE=sum(v["dwellMAE"] for v in per)/people, journeys=per, flags=flags,
                meanMatchedError=float(np.mean(errors)) if errors else None, source=metric,
                local=details["counts"], projection=details["projection"])


def run(pred, pin, truth, ref_pin, out, inputs=None):
    if ref_pin != TRUTH:
        raise ValueError("Đáp án chưa khóa E01")
    inputs = truth.parent/"inputs" if inputs is None else inputs
    source = contract.locked(inputs, contract.INPUTS)
    seal = runtime.verify(pred/"seal.json", pin)
    refs = runtime.verify(truth/"seal.json", ref_pin)
    if (seal["input"] != contract.INPUTS or seal["input"] != refs["inputs"] or seal["release"] is not False or refs["release"] is not False
            or not set(seal["files"]) == set(refs["files"]) == set(source["inputs"]) or not seal["files"]):
        raise ValueError("Sai cặp đáp án")
    results = {}
    for key, stamps in seal["files"].items():
        if not key.isascii() or not key.replace("-", "").replace("_", "").isalnum():
            raise ValueError("Mã phiên không hợp lệ")
        document = runtime.verify(pred/(key+".json"), stamps["document"])
        details = runtime.verify(pred/(key+"-trace.json"), stamps["trace"])
        ref = runtime.verify(truth/(key+".json"), refs["files"][key])
        if ref["source"] != stamps["input"] or ref["session_id"] != key:
            raise ValueError("Sai nguồn")
        if stamps["input"] != source["inputs"][key]:
            raise ValueError("Bộ phát lại không sử dụng nguồn đã đăng ký")
        data = runtime.verify(inputs/(key+".json"), stamps["input"])
        value = results[key] = evaluate(document, details, ref, data)
        print(key, *(value[k] for k in ("spatialIDF1", "switches", "gapSwitches", "missing", "correctRoutes")),
              value["source"].get("mixedGroups", 0), value["source"]["noDetection"])
    spec = dict(code=runtime.pin(Path(__file__)), contract=runtime.pin(Path(contract.__file__)), gate=.5, zone="width_thirds", unfilled=True, synthetic=True)
    print(runtime.write(out, dict(results=results, pred=pin, truth=ref_pin, config=spec, release=False)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("pred", type=Path)
    p.add_argument("pin")
    p.add_argument("truth", type=Path)
    p.add_argument("ref_pin")
    p.add_argument("out", type=Path)
    p.add_argument("--inputs", type=Path)
    args = p.parse_args()
    run(args.pred, args.pin, args.truth, args.ref_pin, args.out, args.inputs)
