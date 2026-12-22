"""D04. Tách số cặp sàn bị mất khi ép gán một đối một trên toàn phiên."""
from collections import Counter, defaultdict
from math import dist

import argparse
from pathlib import Path

from scripts.core2 import runtime, score
from scipy.optimize import linear_sum_assignment

np = score.np


def assignment(m):
    if m.ndim != 2 or not np.issubdtype(m.dtype, np.integer) or np.any(m < 0):
        raise ValueError("Ma trận số lần khớp sai")
    a, b = linear_sum_assignment(m, maximize=True)
    total = int(m.sum())
    best = int(m[a, b].sum())
    rows = int(m.max(axis=1, initial=0).sum())
    cols = int(m.max(axis=0, initial=0).sum())
    return dict(matches=total, idtp=best, fragments=total-rows, rowConflict=rows-best,
                contamination=total-cols, colConflict=cols-best)


def diagnose(rows, inputs, expected):
    _, truth, _, votes = inputs
    actors = sorted({p["id"] for row in truth for p in row})
    issued = sorted({p["id"] for row in rows for p in row})
    left, right = ({p: i for i, p in enumerate(v)} for v in (actors, issued))
    matrix = np.zeros((len(left), len(right)), dtype=np.int64)
    tracks = [dict() for _ in actors]
    source_data, active = [], []
    for t, (row, ref, ballot) in enumerate(zip(rows, truth, votes, strict=True)):
        hits = score.metric.audit.matches(row, ref, t)
        active.append({p["id"]: (p["x"], p["y"]) for p in row})
        if len(active[-1]) != len(row):
            raise ValueError("Trùng ID")
        signals = defaultdict(set)
        for p in row:
            for key in p["sources"]:
                token = tuple(key)
                if token in ballot:
                    signals[ballot[token]].add(p["id"])
        source_data.append(signals)
        for j, person in hits.items():
            entry = row[j]
            actor = left[person]
            z = entry["id"]
            matrix[actor, right[z]] += 1
            tokens = set(map(tuple, entry["sources"]))
            labels = {ballot.get(s) for s in tokens}-{None}
            tracks[actor][t] = (z, tokens, len(labels) > 1, person in labels, len(labels))
    summary = assignment(matrix)
    stats, persons = Counter(), []
    for k, history in enumerate(tracks):
        actor = actors[k]
        changes = Counter()
        for t, (gid, tokens, mixed, support, known) in history.items():
            changes["splitSamples"] += int(len(source_data[t].get(actor, ())) > 1)
            if t-1 not in history:
                continue
            old, other, before_mixed, before_support, prev = history[t-1]
            if gid == old:
                continue
            changes["switches"] += 1
            changes["mixedEnd"] += int(mixed or before_mixed)
            changes["sameVote"] += int(support and before_support)
            changes["withoutVote"] += int(not known or not prev)
            changes["oneSource"] += int(min(len(tokens), len(other)) == 1)
            changes["shared"] += int(bool(tokens & other))
            changes["splitEnd"] += int(any(len(source_data[f].get(actor, ())) > 1 for f in (t-1, t)))
            prior_live = gid in active[t-1]
            old_live = old in active[t]
            category = "both" if prior_live and old_live else "oldRemains" if old_live else (
                "newExisted" if prior_live else "replacement")
            changes[category] += 1
            near = ((prior_live and dist(active[t-1][old], active[t-1][gid]) <= .5) or
                    (old_live and dist(active[t][old], active[t][gid]) <= .5))
            changes["nearDuplicate"] += int(near)
            for dt in range(1, 16):
                if t+dt not in history:
                    break
                if history[t+dt][0] == old:
                    for n in (1, 5, 15):
                        changes[f"back{n}"] += int(dt <= n)
                    break
        stats.update(changes)
        counts = sorted(matrix[k, matrix[k] > 0].tolist(), reverse=True)
        persons.append(dict(trajectory=f"P{k+1:02d}", matches=len(history), top=counts[:5],
                            fragmentLoss=len(history)-max(counts, default=0), events=changes))
    if any(a != expected[k] for a, k in [(summary["idtp"], "idtp"), (summary["matches"], "tp"),
                                         (stats["switches"], "switches")]):
        raise ValueError("Tổng khác mốc chấm")
    return dict(assignment=summary, events=stats, people=persons)


def run(base, original, out, specs):
    data, config = {}, {}
    for spec in specs:
        run_name, digest, *arms = spec.split(":")
        if (not run_name.isalnum() or not arms or run_name in data or len(set(arms)) != len(arms)
                or any(not name.replace("_", "").isalnum() for name in arms)):
            raise ValueError("Sai nhóm phân tích")
        metrics = runtime.verify(base/(run_name+"-score-metrics.json"), digest)
        if metrics["config"] != score.settings() or metrics["release"] is not False:
            raise ValueError("Sai bộ chấm")
        index = runtime.verify(base/run_name/"seal.json", metrics["seal"])
        if index["config"]["trace"] != score.audit.PIN or index["config"]["release"] is not False:
            raise ValueError("Sai vết nguồn")
        data[run_name] = metrics, index, arms
        config[run_name] = dict(pin=digest, arms=arms)
    results = {}
    for key, entry in score.audit.checked(original)["index"].items():
        inputs = score.metric.cohort(key)
        block = {}
        for run_name, (metrics, index, arms) in data.items():
            item = index["index"][key]
            if item["meta"] != inputs[0] or item["input"] != entry["trace"]:
                raise ValueError("Sai phiên")
            for arm in arms:
                rows = runtime.verify(base/run_name/key/(arm+".json"), item["files"][arm]["prediction"])
                r = diagnose(rows, inputs, metrics["results"][key][arm]["metrics"])
                block[run_name+"."+arm] = r
                print(key, arm, *r["assignment"].values(),
                      *(r["events"][f] for f in ("switches", "back5", "nearDuplicate", "splitEnd")), flush=True)
        results[key] = block
    print(runtime.write(out, dict(results=results, config=config, scorer=score.settings(),
                                 trace=score.audit.PIN, code=runtime.pin(Path(__file__)), release=False)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("base", type=Path)
    p.add_argument("a01", type=Path)
    p.add_argument("out", type=Path)
    p.add_argument("specs", nargs="+")
    args = p.parse_args()
    run(args.base, args.a01, args.out, args.specs)
