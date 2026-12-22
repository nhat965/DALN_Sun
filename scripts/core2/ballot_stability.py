"""D11. Chẩn đoán độ vững của phiếu đã chấm. Không được nạp trong thuật toán dự đoán."""
import argparse
from collections import Counter, defaultdict
from itertools import combinations
from math import dist
from pathlib import Path
from statistics import median

from packages.core2 import witnesses
from . import runtime, score, intervals, witness_score

PARENT = "d03243f38c5ed905a5479ee7358002040f98c82611c7825b0d7374cf5eb7c3e4"
OFFSETS = ((0, 0), (3, 0), (-3, 0), (0, 3), (0, -3))


def ballot(box, references, competitors):
    """Chỉ dịch một hộp. Mọi ứng viên ngược còn lại giữ nguyên."""
    best = sorted(((score.metric.audit.overlap(box, b), name) for name, b in references.items()),
                  reverse=True)
    if not best:
        return None
    iou, label = best[0]
    if iou < .5 or (len(best) > 1 and iou-best[1][0] < .1):
        return None
    if any(iou-score.metric.audit.overlap(b, references[label]) < .1 for b in competitors):
        return None
    return label


def shifted(box, refs, others, expected):
    x, y, u, v = box
    tests = [ballot((x+dx, y+dy, u+dx, v+dy), refs, others) for dx, dy in OFFSETS]
    if tests[0] != expected:
        raise ValueError("Không tái lập được phiếu gốc")
    return ("changed" if set(tests) - {None, expected} else
            "unstable" if None in tests else "stable")


def robustness(local, boxes, tags):
    stats, result = Counter(), []
    for t, (references, votes) in enumerate(zip(boxes, tags, strict=True)):
        row = {}
        for cam, stream in local.items():
            refs = {str(i): b for i, b in references[cam].items()}
            candidates = {i: xy[:4] for i, *xy in stream[t]}
            if len(refs) != len(references[cam]) or len(candidates) != len(stream[t]):
                raise ValueError("Trùng mã ở cùng camera")
            for i, b in candidates.items():
                z = cam, i
                rest = [p for q, p in candidates.items() if q != i]
                if z in votes:
                    row[z] = shifted(b, refs, rest, votes[z])
                    stats[row[z]] += 1
                elif ballot(b, refs, rest) is not None:
                    raise ValueError("Thêm phiếu ngoài D16")
                else:
                    stats["none"] += 1
        if row.keys() != votes.keys():
            raise ValueError("Thiếu nguồn ở kiểm tra biên")
        result.append(row)
    return result, stats


def orientation(a, b, votes, others):
    """Có góc thứ ba nào cùng lúc có hai phiếu khác nhau tương ứng hai bên?"""
    first, second = set(), set()
    for z, label in votes.items():
        if z[0] in (a[0], b[0]):
            continue
        if label == votes[a]:
            first.add(z[0])
        if label == votes[b]:
            second.add(z[0])
    support = {votes[o] for o in others if o in votes}
    return dict(thirdBoth=int(bool(first & second) and votes[a] != votes[b]),
                thirdEither=int(bool(first | second)), thirdEach=int(bool(first and second)),
                insideOne=int((votes[a] in support) != (votes[b] in support)),
                insideBoth=int(votes[a] != votes[b] and votes[a] in support and votes[b] in support))


def pair_flags(a, b, group, own, votes, stable, floor, projected, flips):
    left, right = votes[a], votes[b]
    rest = group - {a, b}
    states = {stable[a], stable[b]}
    flags = orientation(a, b, votes, rest)
    flags.update(stable=int(states == {"stable"}), changed=int("changed" in states),
                 unstable=int("changed" not in states and "unstable" in states),
                 trackChange=int(a in flips or b in flips), count=1,
                 groupFloorEither=int(own is not None and own in (left, right)),
                 groupFloorOther=int(own is not None and own not in (left, right)),
                 groupNoFloor=int(own is None))
    geometry = dict(separation=dist(projected[a], projected[b]))
    if left in floor and right in floor:
        gap = dist(floor[left], floor[right])
        errors = [dist(projected[s], floor[votes[s]]) for s in (a, b)]
        other = [dist(projected[s], floor[votes[q]]) for s, q in ((a,b), (b,a))]
        geometry.update(gap=gap, maximumError=max(errors))
        flags.update(bothFloor=1, close=int(gap < .5), far=int(gap > 1.),
                     ownNearest=int(all(x <= y for x, y in zip(errors, other, strict=True))),
                     bothNear=int(max(errors) <= .5), neitherNear=int(min(errors) > .5))
    return flags, geometry


class Aggregate:
    def __init__(self):
        self.count = Counter()
        self.distances = defaultdict(list)

    def add(self, flags, geometry):
        self.count.update(flags)
        for name, value in geometry.items():
            self.distances[name].append(value)

    def report(self):
        data = self.count
        if (data["count"] != data["stable"] + data["unstable"] + data["changed"]
                or data["count"] != data["groupFloorEither"] + data["groupFloorOther"] + data["groupNoFloor"]):
            raise ValueError("Thiếu trạng thái cặp")
        return dict(**data, median={k: median(v) for k, v in self.distances.items()})


def summarize(rows, starts, hz, votes, stability, truth, matching, observed):
    history = witnesses.History(rows, starts, hz)
    counts = Counter()
    by_type, pairs, cameras = (defaultdict(Aggregate) for _ in range(3))
    choices = defaultdict(set)
    for t, tags in enumerate(votes):
        for z, name in tags.items():
            if z in starts[t]:
                choices[(*z, starts[t][z])].add(name)
    data = zip(rows, votes, stability, truth, matching, observed, strict=True)
    for t, (frame, tags, quality, actual, mapping, original) in enumerate(data):
        floor = {p["id"]: (p["x"],p["y"]) for p in actual}
        projected = {(o["camera"], o["local"]): o["projected"][:2] for o in original["observations"]
                     if o["projected"] is not None}
        flips = {z for z, first in starts[t].items() if len(choices[(*z, first)]) > 1}
        for i, item in enumerate(frame):
            group = set(map(tuple, item["sources"]))
            for a,b in combinations(sorted(group), 2):
                if a not in tags or b not in tags:
                    counts["unknown"] += 1
                    continue
                label = "same" if tags[a] == tags[b] else "different"
                counts[label] += 1
                info = history.proof(t,a,b)
                separate = bool(history.splits[info.pair])
                axes = pair_flags(a,b,group,mapping.get(i),tags,quality,floor,projected,flips)
                by_type[label].add(*axes)
                by_type[label+("Separated" if separate else "Together")].add(*axes)
                cameras[f"{a[0]}-{b[0]}_{label}"].add(*axes)
                if label == "different":
                    pairs[info.pair].add(*axes)
    leading = [dict(cameras=[p[0][0],p[1][0]], separate=len(history.splits[p]), **ag.report())
               for p, ag in sorted(pairs.items(), key=lambda v: -v[1].count["count"])[:15]]
    return dict(pairs=counts, byType={k:v.report() for k,v in by_type.items()},
                cameras={k:v.report() for k,v in cameras.items()}, leading=leading)


def run(a01, root, out):
    initial = score.validate(a01,root/"K13",PARENT,"core2")[0]
    fixed = runtime.verify(root/"K07-score-metrics.json", witness_score.METRIC)
    trusted = runtime.verify(root/"K07/seal.json", witness_score.PARENT)
    if fixed["seal"] != witness_score.PARENT or fixed["config"] != score.settings():
        raise ValueError("Thay nguồn đánh giá")
    results = {}
    for key, entry in initial["index"].items():
        meta = entry["meta"]
        pin = entry["files"]["stable"]["prediction"]
        rows = runtime.verify(root/"K13"/key/"stable.json",pin)
        old = trusted["index"][key]["files"]["peer_duel"]
        original = runtime.verify(root/"K07"/key/"peer_duel.json",old["prediction"])
        intervals.immutable(rows,original)
        inputs = score.metric.cohort(key)
        local = score.metric.run.inputs(key)[0]
        truth,boxes = score.metric.audit.references(key)
        if inputs[0] != meta or truth != inputs[1]:
            raise ValueError("Sai phạm vi tham chiếu")
        votes = inputs[-1]
        stability, frequency = robustness(local,boxes,votes)
        hits = score.evaluated(rows,inputs)[1]
        path = a01/key/"source.jsonl.gz"
        starts = intervals.history(path, meta)
        info = summarize(rows, starts, meta["fps"], votes, stability, truth, hits, score.read_before(path))
        before = fixed["results"][key]["peer_duel"]["association"]["after"]
        if (info["pairs"]["different"] != before["fp"] or info["pairs"]["same"] != before["tp"]
                or sum(frequency.values()) != sum(sum(map(len, stream)) for stream in local.values())):
            raise ValueError("Sai tổng phiếu hoặc cặp")
        info["votes"] = frequency
        results[key] = info
        print(key,frequency,info["byType"]["different"],flush=True)
    if initial != score.validate(a01,root/"K13",PARENT,"core2")[0] or score.settings() != fixed["config"]:
        raise ValueError("Thay đổi đầu vào")
    print(runtime.write(out,dict(results=results,offsets=OFFSETS,parent=PARENT,score=witness_score.METRIC,
                                 code={m.__name__:runtime.pin(Path(m.__file__)) for m in (witnesses,intervals)},
                                 driver=runtime.pin(Path(__file__)),release=False)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for name in ("a01","root","out"):
        p.add_argument(name,type=Path)
    run(**vars(p.parse_args()))
