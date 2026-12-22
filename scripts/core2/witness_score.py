"""D10. Tách đánh giá phiếu khỏi suy luận có đối thủ cạnh tranh."""
import argparse
from collections import Counter, defaultdict
from itertools import combinations
from pathlib import Path
from packages.core2 import witnesses
from . import runtime, score, intervals

PARENT = "ba298c1c9827c1d94bd4768609e0bcd7110bffcd1c1ea529018682ac8a029234"
METRIC = "84de6e1293362e7da10ae4ea0e68272a442250321bf09a7b811cd6e2caa3eaea"


def summarize(rows, votes, history):
    scenarios = defaultdict(Counter)
    track_pairs = defaultdict(Counter)
    groups = defaultdict(Counter)
    pairs = Counter()
    for t, (row, tags) in enumerate(zip(rows, votes, strict=True)):
        for item in row:
            active = set()
            labels = {tags[tuple(s)] for s in item["sources"] if tuple(s) in tags}
            mixed = len(labels) > 1
            for a,b in combinations(sorted(map(tuple, item["sources"])), 2):
                p = history.proof(t,a,b)
                label = ("unknown" if a not in tags or b not in tags else "same" if tags[a]==tags[b] else "different")
                pairs[label] += 1
                track_pairs[p.pair][label] += 1
                for name, ok in (("all",True), ("past",p.separate_past), ("rivalPast",p.left),
                                 ("twoSides",p.separate_past and p.separate_future),
                                 ("twoRivals",p.both), ("samePaths",p.bridge),
                                 ("nearest",p.both and p.left.owners==p.right.owners),
                                 ("within",p.bridge and p.bridge[1].tick-p.bridge[0].tick <= history.radius)):
                    if ok:
                        scenarios[name][label] += 1
                        active.add(name)
                        if label=="different":
                            active.add(name+"Verified")
            for name in active:
                groups[name]["total"] += 1
                groups[name]["mixed"] += int(mixed)
    summary = []
    for (a,b), data in sorted(track_pairs.items(), key=lambda v:-v[1]["different"]):
        if not data["different"]:
            break
        summary.append(dict(cameras=[a[0],b[0]], counts=data, separate=len(history.splits[a,b]),
                            rivals=len(history.rivals[a,b])))
    return dict(pairs=pairs, tests=scenarios, groups=groups, distinctMixedPairs=len(summary),
                disputed=sum(v["counts"]["different"] for v in summary if v["counts"]["same"]),
                alwaysTogether=sum(v["counts"]["different"] for v in summary if not v["separate"]),
                leading=summary[:15])


def run(a01, root, out):
    ref = root/"K07"
    seal = score.validate(a01, ref, PARENT, "core2")[0]
    metrics = runtime.verify(root/"K07-score-metrics.json", METRIC)
    if metrics["seal"] != PARENT or metrics["config"] != score.settings():
        raise ValueError("Sai phép chấm")
    info = {}
    for k, item in seal["index"].items():
        arm = "peer_duel"
        rows = runtime.verify(ref/k/(arm+".json"), item["files"][arm]["prediction"])
        starts = intervals.history(a01/k/"source.jsonl.gz", item["meta"])
        history = witnesses.History(rows, starts, item["meta"]["fps"])
        meta, _, _, votes = score.metric.cohort(k)
        data = info[k] = summarize(rows, votes, history)
        after = metrics["results"][k][arm]["association"]["after"]
        if (meta != item["meta"] or data["pairs"]["same"] != after["tp"]
                or data["pairs"]["different"] != after["fp"] or data["groups"]["all"]["mixed"] != after["strictMixed"]):
            raise ValueError("Khác số cặp đã khóa")
        print(k, data["pairs"], "không tách", data["alwaysTogether"], "hai loại phiếu", data["disputed"],
              data["tests"]["samePaths"], flush=True)
    if score.validate(a01, ref, PARENT, "core2")[0] != seal or metrics["config"] != score.settings():
        raise ValueError("Thay đầu vào")
    print(runtime.write(out, dict(results=info, source=PARENT, metric=METRIC,
                                  code={m.__name__:runtime.pin(Path(m.__file__)) for m in (witnesses,intervals)},
                                  driver=runtime.pin(Path(__file__)), release=False)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for arg in ("a01", "root", "out"):
        p.add_argument(arg, type=Path)
    run(**vars(p.parse_args()))
