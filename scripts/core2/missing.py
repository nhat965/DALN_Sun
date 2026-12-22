"""D05. Bản đồ nguyên nhân có điều kiện trên các mốc không khớp sàn. Không xuất nhãn gốc."""
import argparse
from collections import Counter, defaultdict
from math import dist
from pathlib import Path

from scripts.core2 import runtime, score


def observe(truth, boxes, votes, rows, packets):
    tokens = sorted({p["id"] for frame in truth for p in frame})
    counts = {key: Counter() for key in tokens}
    others, coverage = defaultdict(Counter), defaultdict(Counter)
    near = defaultdict(list)
    for t, (ref, labels, tags, row, packet) in enumerate(zip(truth, boxes, votes, rows, packets, strict=True)):
        positions = {p["id"]: (p["x"], p["y"]) for p in ref}
        index = {c: {str(k): v for k, v in box.items()} for c, box in labels.items()}
        current = {tuple(z): i for i, g in enumerate(row) for z in g["sources"]}
        raw = {(o["camera"], o["local"]): o["projected"] for o in packet["observations"]}
        if (not current.keys() <= raw.keys() or not tags.keys() <= raw.keys()
                or any(z[0] not in index or person not in index[z[0]] for z, person in tags.items())):
            raise ValueError("Sai liên kết hộp với người")
        hits = score.metric.audit.matches(row, ref, t)
        matched = set(hits.values())
        for key, xy in positions.items():
            total = counts[key]
            total["reference"] += 1
            cameras = {c for c, view in index.items() if key in view}
            ballot = {s for s, a in tags.items() if key == a}
            total["anyBox"] += int(bool(cameras))
            total["anyVote"] += int(bool(ballot))
            if key in matched:
                continue
            total["unmatched"] += 1
            projected = [z for z in ballot if raw[z] is not None]
            live = {current[z] for z in ballot if z in current}
            mixed = any(any(tags.get(tuple(s), key) != key for s in row[i]["sources"]) for i in live)
            close = any(dist(raw[s][:2], xy) <= .5 for s in projected)
            event = ("noBox" if not cameras else "noVote" if not ballot else "outside" if not projected
                     else "noSupport" if not live else "mixed" if mixed
                     else "otherMatch" if any(i in hits for i in live) else "residual")
            total[event] += 1
            total["nearRay"] += int(close)
            total["retainedNearRay"] += int(any(s in current and dist(raw[s][:2], xy) <= .5 for s in projected))
            total["onlyOneView"] += int(len(cameras) == 1)
            total["seenBySeveral"] += int(len(cameras) >= 2)
            for c in cameras:
                coverage[key][f"C{c}"] += 1
            distance, i = min(((dist(xy, (p["x"], p["y"])), i) for i, p in enumerate(row)),
                              default=(float("inf"), -1))
            total["predWithinRadius"] += int(distance <= .5)
            total["predWithin75cm"] += int(distance <= .75)
            total["otherCloser"] += int(i in hits)
            if len(positions) < 2:
                continue
            gap, neighbor = min((dist(xy, point), k) for k, point in positions.items() if k != key)
            others[key][neighbor] += 1
            near[key].append(gap)
            total["neighborWithin75cm"] += int(gap <= .75)
            common = [score.metric.audit.overlap(index[c][key], index[c][neighbor]) for c in cameras
                      if neighbor in index[c]]
            total["commonBox"] += int(bool(common))
            total["overlapHalf"] += int(any(v >= .5 for v in common))
            total["nearestIsNeighbor"] += int(hits.get(i) == neighbor)
    report = {}
    for n, k in enumerate(tokens):
        c = counts[k]
        if sum(c[r] for r in ("noBox", "noVote", "outside", "noSupport", "mixed", "otherMatch", "residual")) != c["unmatched"]:
            raise ValueError("Tổng nguyên nhân không khớp")
        report[f"P{n+1:02d}"] = dict(counts=c, boxesOnMiss=coverage[k],
                                    nearestFrequency=sorted(others[k].values(), reverse=True),
                                    medianNeighborDistance=float(score.np.median(near[k])) if near[k] else None)
    return report


def run(a01, pred, pin, arm, out):
    seal, entries = score.validate(a01, pred, pin, "core2")
    results = {}
    if arm not in seal["config"]["modes"]:
        raise ValueError("Không có nhánh phát lại")
    for key, item in seal["index"].items():
        folder = pred/key
        frames = runtime.verify(folder/(arm+".json"), item["files"][arm]["prediction"])
        truth, boxes = score.metric.audit.references(key)
        meta, gt, _, votes = score.metric.cohort(key)
        if truth != gt or meta != entries[key]["meta"]:
            raise ValueError("Không cùng trục thời gian")
        sequence = score.read_before(a01/key/"source.jsonl.gz")
        output = observe(truth, boxes, votes, frames, sequence)
        results[key] = output
        for name, z in output.items():
            c = z["counts"]
            print(key, name, *(c[v] for v in ("unmatched", "noBox", "noVote", "outside", "noSupport", "mixed",
                                              "otherMatch", "residual", "nearestIsNeighbor", "nearRay")), flush=True)
    print(runtime.write(out, dict(results=results, pin=pin, arm=arm, code=runtime.pin(Path(__file__)),
                                  metrics=score.settings(), release=False)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("a01", type=Path)
    p.add_argument("pred", type=Path)
    p.add_argument("pin")
    p.add_argument("arm")
    p.add_argument("out", type=Path)
    args = p.parse_args()
    run(args.a01, args.pred, args.pin, args.arm, args.out)
