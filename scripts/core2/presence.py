"""D09. Phân biệt khả năng tồn tại quan sát với tính liên tục kỹ thuật của mã."""
import argparse
from collections import Counter, defaultdict
from math import dist
from pathlib import Path

from . import runtime, score

PREV = "b45a9bfe54bc41109825269be1615f89ac2c2ec72b9228503f65377d3a126500"
METRIC = "3224120a8007e85493deeb0c40a496fc02760799ee9cc611e50f9b707bd6f940"


def descriptor(stream):
    box = [p["box"] for p in stream]
    feet = [((x+X)/2,y) for x,_,X,y in box]
    return (len(stream), len({tuple(b) for b in box}), max(dist(feet[0], xy) for xy in feet),
            sum((r-l) > (b-t) for l,t,r,b in box)/len(stream))


def stats(values):
    if not values:
        return None
    return dict(n=len(values), median=float(score.np.median(values)),
                mean=float(score.np.mean(values)), p95=float(score.np.quantile(values, .95)))


def measure(rows, records, packets, truth, boxes, votes, hz):
    events = {(e["tick"],e["slot"]): e for e in records}
    stats_by_id, aggregates = defaultdict(Counter), defaultdict(Counter)
    geometry = defaultdict(lambda: defaultdict(list))
    origin = defaultdict(list)
    for t, (frame, packet, ref, cams, tags) in enumerate(zip(rows, packets, truth, boxes, votes, strict=True)):
        x = {(o["camera"],o["local"]): o for o in packet["observations"]}
        matched = score.metric.audit.matches(frame, ref, t)
        for j, item in enumerate(frame):
            name = item["id"]
            new = (t,j) in events
            co = stats_by_id[name]
            samples = [x[tuple(s)] for s in item["sources"]]
            label = {tags.get(tuple(s)) for s in item["sources"]}-{None}
            valid = j in matched
            kind = "rescued" if new else "initial"
            co[kind] += 1
            co[kind+"Hit"] += int(valid)
            co[kind+"WithVote"] += int(bool(label))
            co[kind+"Mixed"] += int(len(label)>1)
            co[kind+"Multi"] += int(len(samples)>1)
            if new:
                ev = events[t,j]
                ends = [next(p for p in rows[a] if p["id"] == name) for a in [ev["left"],ev["right"]]]
                if any((a, rows[a].index(p)) in events for p,a in zip(ends,[ev["left"],ev["right"]], strict=True)):
                    raise ValueError("Phụ thuộc quyết định đã cứu")
                anchors = sum(len(p["sources"]) > 1 for p in ends)
                co[f"multiEnds{anchors}"] += 1
                outcome = "hit" if valid else "unmatched"
                for group in (f"ends{anchors}",f"size{min(3,len(samples))}"):
                    d = aggregates[group]
                    d[outcome] += 1
                    d["voted"] += int(bool(label))
                    d["mixed"] += int(len(label)>1)
            for o in samples:
                c = o["camera"]
                l, a, r, b = o["box"]
                maximum = max((score.metric.audit.overlap(o["box"], rb) for rb in cams[c].values()), default=0.)
                if new:
                    cat = f"C{c}/"+outcome
                    geometry[cat]["maxIoU"].append(maximum)
                    geometry[cat]["aspect"].append((r-l)/(b-a))
                    geometry[cat]["score"].append(o["score"])
                    geometry[cat]["seconds"].append((ev["right"]-ev["left"])/hz)
                    geometry[cat]["logit"].append(ev["supportLogit"])
                origin[name,c,o["local"]].append(o)
    if len(records)!=sum(q["rescued"] for q in stats_by_id.values()):
        raise ValueError("Mất sự kiện")
    sources = defaultdict(list)
    for (name,c,k), observations in origin.items():
        length, distinct, extent, wide = descriptor(observations)
        sources[name].append(dict(camera=c, length=length, unique=distinct, extentPx=extent, wide=wide))
    partition = defaultdict(Counter)
    report = []
    for name, co in stats_by_id.items():
        if not co["rescued"]:
            continue
        co["miss"]=co["rescued"]-co["rescuedHit"]
        co["oldMiss"]=co["initial"]-co["initialHit"]
        bucket = ("none" if co["initialWithVote"] == 0 else "some"
                  if 2*co["initialWithVote"] < co["initial"] else "majority")
        partition[bucket].update(co)
        report.append(dict(id=name, stats=co,
                           topSources=sorted(sources[name],key=lambda r:-r["length"])[:4]))
    return dict(initialVoteLevels=partition, breakdown=aggregates,
                bySource={k: {m:stats(v) for m,v in x.items()} for k,x in geometry.items()},
                codes=sorted(report, key=lambda r:-r["stats"]["miss"]))


def run(a01, root, out):
    seal, inputs = score.validate(a01, root/"K10", PREV, "core2")
    metrics = runtime.verify(root/"K10-score-metrics.json", METRIC)
    if metrics["seal"] != PREV or score.settings() != metrics["config"]:
        raise ValueError("Sai lần chấm")
    data = {}
    for key, item in seal["index"].items():
        spec = item["files"]["isolated"]
        pred = root/"K10"/key
        rows = runtime.verify(pred/"isolated.json", spec["prediction"])
        log = runtime.verify(pred/"isolated-recoveries.json", spec["recoveries"])
        meta, truth, _, votes = score.metric.cohort(key)
        same, boxes = score.metric.audit.references(key)
        if truth!=same or meta!=item["meta"]:
            raise ValueError("Sai tập tham chiếu")
        packets = score.read_before(a01/key/"source.jsonl.gz")
        if runtime.pin(a01/key/"source.jsonl.gz")!=inputs[key]["trace"]:
            raise ValueError("Khác quan sát")
        info = data[key] = measure(rows, log, packets, truth, boxes, votes, meta["fps"])
        print(key, len(info["codes"]), [(k, n["miss"], n["rescuedHit"])
                                    for k,n in info["initialVoteLevels"].items()], flush=True)
    if score.validate(a01, root/"K10", PREV, "core2")[0] != seal or score.settings() != metrics["config"]:
        raise ValueError("Thay đổi đầu vào")
    print(runtime.write(out, dict(code=runtime.pin(Path(__file__)), release=False, source=PREV,
                                  arm="isolated", metrics=METRIC, results=data)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for arg in ("a01", "root", "out"):
        p.add_argument(arg, type=Path)
    run(**vars(p.parse_args()))
