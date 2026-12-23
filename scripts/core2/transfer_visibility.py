"""EXT-D13. Đối chiếu tập góc theo chú thích, ByteTrack và bước chiếu của WILDTRACK."""
import argparse
from collections import Counter, defaultdict
from pathlib import Path
from time import perf_counter

from . import runtime, transfer_check as qa, transfer_handover as hand
from . import transfer_factors as factors, transfer_gaps as gaps

POLICY = qa.REPORT / "EXTERNAL_VISIBILITY_PROTOCOL.md"
D11 = "93797392b5eee70a150135c6f69b688a435fbb7632adad4e95452487babdd075"
VIEWS = ("none", "single", "disjoint", "shared")


def state(left, right):
    if not left or not right:
        return "single" if left or right else "none"
    return "shared" if left & right else "disjoint"


def actors(table, people):
    """Đảo chỉ mục camera → người. Giữ người không có hộp trong ảnh."""
    row = {key: set() for key in people}
    for camera, records in table.items():
        for key in records:
            qa.check(key in row, "Hộp không có người trong tập nhãn sàn")
            row[key].add(camera)
    return row


def before_projection(boxes, streams, refs):
    result = [{} for _ in refs]
    for cam, (observed, _) in streams.items():
        pack = boxes.prepare(cam, observed, refs, [None]*len(refs))
        for t, (names, _, keys, _, _, matches) in enumerate(pack):
            assigned = {names[i]: keys[j] for i, j in matches}
            qa.check(len(assigned) == len(matches) == len(set(assigned.values())), "Khớp lặp trước chiếu")
            result[t][cam] = assigned
    return result


def count_view(refs, before, after, projected):
    total = defaultdict(Counter)
    for labels, raw, hits, kept in zip(refs, before, after, projected, strict=True):
        qa.check(labels.keys() == raw.keys() == hits.keys(), "Khác camera")
        for c, annotations in labels.items():
            current = {p: item[0] for p, item in hits[c].items()}
            initial = raw[c]
            qa.check(set(initial) | set(current) <= set(annotations), "Khớp thiếu tham chiếu")
            qa.check(all(v in kept and v[0] == c for v in current.values()) and
                     all(v[0] == c for v in initial.values()), "Khớp sai camera")
            lost = initial.keys() - current.keys()
            same = initial.keys() & current.keys()
            total[c].update(reference=len(annotations), local=len(initial), projected=len(current),
                            added=len(current.keys() - initial.keys()), lost=len(lost),
                            lostExcluded=sum(initial[p] not in kept for p in lost),
                            changed=sum(initial[p] != current[p] for p in same))
    rows = [dict(camera=c, **d) for c, d in sorted(total.items())]
    for v in rows:
        qa.check(v["local"] - v["lost"] + v["added"] == v["projected"] and
                 0 <= v["lostExcluded"] <= v["lost"], "Sai số hộp trước và sau")
    return rows


def intervals(truth, refs, before, after):
    previous = None
    for t, (gt, a, b, c) in enumerate(zip(truth, refs, before, after, strict=True)):
        ids = {p["id"] for p in gt}
        qa.check(len(ids) == len(gt), "Trùng người")
        labels, local, selected = frame = [actors(table, ids) for table in (a, b, c)]
        qa.check(all((local[k] | selected[k]) <= labels[k] for k in ids), "Khác tập nhãn")
        if previous is not None:
            for k in labels.keys() & previous[0].keys():
                scopes = tuple(state(old[k], cur[k]) for old, cur in zip(previous, frame, strict=True))
                gained = bool((selected[k] - local[k]) or (previous[2][k] - previous[1][k]))
                if scopes[2] in ("shared", "disjoint"):
                    qa.check(scopes[0] in ("shared", "disjoint"), "Có khớp nhưng thiếu hai đầu nhãn")
                yield (k, t), scopes, gained
        previous = frame


def stats(items, condition, arm):
    """Mỗi chuyển tiếp kề được tính đúng một lần cho từng nhánh."""
    index = {}
    stable = set()
    for (rule, group), entries in condition.items():
        if rule == "stable":
            stable.update(entries)
            continue
        for key, value in entries.items():
            qa.check(key not in index and value in hand.STATES, "Cặp lặp hoặc trạng thái lạ")
            index[key] = group, value
    qa.check(stable <= index.keys(), "Phiếu ổn định không có trong tập đầy đủ")
    table = defaultdict(Counter)
    for key, scopes, gained in items:
        bucket = table[scopes]
        bucket["opportunities"] += 1
        bucket["addedView"] += gained
        if scopes[-1] in ("single", "none"):
            qa.check(key not in index, "Chấm khi thiếu đầu")
            bucket["unscored"] += 1
            continue
        group, value = index.pop(key)
        qa.check((group == "disjoint") == (scopes[-1] == "disjoint"), "Lệch giao góc D11")
        bucket[value] += 1
        if key in stable:
            bucket["stable"] += 1
            bucket["stableConsistent"] += value == "consistent"
    qa.check(not index, "Còn cặp chưa chấm")
    results = []
    for (a, b, c), counts in sorted(table.items()):
        keys = ("opportunities", "addedView", "unscored", *hand.STATES, "stable", "stableConsistent")
        qa.check(counts["opportunities"] == counts["unscored"] + sum(counts[z] for z in hand.STATES),
                 "Thiếu nhóm cơ hội")
        results.append(dict(arm=arm, annotated=a, local=b, projected=c, **{k: counts[k] for k in keys}))
    return results


def validate(rows, cameras, reference, d5):
    qa.check(len(cameras) == 7 and {v["camera"] for v in cameras} == set(range(1, 8)), "Sai số camera")
    for v in cameras:
        c = str(v["camera"])
        qa.check(v["local"] == d5["local_all"]["cameras"][c]["tp"] and
                 v["reference"] == d5["duel"]["cameras"][c]["reference"] and
                 v["projected"] == d5["duel"]["cameras"][c]["tp"], "Sai số khớp D5")
    for arm in hand.ARMS:
        selected = [r for r in rows if r["arm"] == arm and r["projected"] in ("disjoint", "shared")]
        for attribute in ("disjoint", "shared"):
            data = [r for r in selected if r["projected"] == attribute]
            ref = [r for r in reference if r["arm"] == arm and
                   (r["group"] == "disjoint") == (attribute == "disjoint")]
            for k in ("opportunities", *hand.STATES, "stable", "stableConsistent"):
                mode, target = ("stable", "opportunities") if k == "stable" else (
                    ("stable", "consistent") if k == "stableConsistent" else ("full", k))
                qa.check(sum(v[k] for v in data) == sum(v[target] for v in ref if v["rule"] == mode),
                         "Lệch D11 " + k)


def run(root, out):
    engine, trace = factors.start(True)
    from . import transfer_boxes as boxes, transfer_video, transfer_wild, transfer_integrity, transfer_gap_events
    from scripts.g04_history_latency import peak_bytes
    base, _, pin, _ = factors.BASE["wild"]
    source = runtime.verify(root / base / "seal.json", pin)
    check = runtime.verify(root / "EXT-D11a/metrics.json", D11)
    parent = runtime.verify(root / "EXT-D11a/seal.json", check["seal"])
    qa.pair(root, "EXT-D11a", "EXT-D11b", D11)
    d5 = runtime.verify(root / "EXT-D5a/metrics.json", gaps.D5)
    extra = (trace, trace.pair_index, trace.pairs, boxes, qa, gaps, hand, factors, transfer_video,
             transfer_wild, transfer_integrity, transfer_gap_events)

    def config():
        return dict(pipeline=trace.scoring.config(Path(__file__), "wild", extra), seed=22012,
                    parent=D11, boxes=gaps.D5, policy=runtime.pin(POLICY), release=False)

    out.mkdir(parents=True, exist_ok=False)
    cfg = config()
    policy = runtime.write(out / "config.json", cfg)
    begin = perf_counter()
    with factors.source(root, "wild", engine, source) as (scope, streams, proj, floor, labels, audit):
        data = [{o.sample.token: o for o in f} for f in engine.frames(scope, streams, proj)]
        rows, _, _ = engine.run(scope, [tuple(f.values()) for f in data], floor=floor)
        rows.update(factors.factorial(engine, trace, scope, data, floor)[0])
        trace.scoring.verify(rows, parent["predictions"])
        starts = [{k: o.start for k, o in f.items()} for f in data]
        stamp = runtime.digest([[(*k, v) for k, v in f.items()] for f in starts])
        qa.check(stamp == parent["starts"], "Lệch tracklet")
        seal = runtime.write(out / "seal.json", dict(policy=policy, starts=stamp,
                             predictions=parent["predictions"], release=False))
        print("Đã khóa", seal, flush=True)
        projected = [{k for k, o in f.items() if o.sample.xy is not None} for f in data]
        owners = {k: boxes.keys(rows[k], projected) for k in hand.ARMS}
        _, truth, views = labels()
        refs = [trace.camera_boxes(v, streams) for v in views]
        _, hits = gaps.pack(boxes, trace, streams, refs, projected)
        concurrent, transitions = hand.measure(hits, starts, owners)
        qa.check(concurrent == check["concurrent"] and transitions == check["transitions"], "Sai điểm D11")
        local = before_projection(boxes, streams, refs)
        cameras = count_view(refs, local, hits, projected)
        items = list(intervals(truth, refs, local, hits))
        result = []
        for arm in hand.ARMS:
            _, condition = hand.outcomes(hits, starts, owners[arm])
            result.extend(stats(items, condition, arm))
        validate(result, cameras, transitions, d5["scores"])
        trace.scoring.verify(rows, parent["predictions"])
    qa.check(cfg == config() and runtime.pin(out / "seal.json") == seal, "Lệch niêm phong")
    runtime.write(out / "timing.json", dict(seconds=perf_counter() - begin, peakProcessBytes=peak_bytes(),
                                           peakGPU=engine.wild.torch.cuda.max_memory_allocated(), audit=audit))
    print(runtime.write(out / "metrics.json", dict(seal=seal, cameras=cameras,
                                                  outcomes=result, release=False)))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("out", type=Path)
    run(**vars(parser.parse_args()))
