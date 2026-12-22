"""D07. Dò lần nhầm sau thay gán. So cùng điểm bắt đầu và cùng vùng có nhãn."""
from collections import Counter
import argparse
from pathlib import Path

from . import intervals, runtime, score, windows, rewire_score

PIN = "ba298c1c9827c1d94bd4768609e0bcd7110bffcd1c1ea529018682ac8a029234"
S02 = "2e8976a838afb62650ec2a438e2904af2bbe650d316b27a627981951ed80c4a2"
METRICS = "84de6e1293362e7da10ae4ea0e68272a442250321bf09a7b811cd6e2caa3eaea"


def timeline(rows, hits):
    return [{p["id"]: (i, match.get(i)) for i, p in enumerate(f)}
            for f, match in zip(rows, hits, strict=True)]


def direct(rows, old, hits, truth, horizon):
    if not 0 < horizon < len(rows) or len(rows) != len(truth):
        raise ValueError("Mốc hoặc độ dài sai")
    table, orig = timeline(rows, hits), timeline(old, hits)
    persons = sorted({p["id"] for f in truth for p in f})
    changes = rewire_score.transitions(rows)-rewire_score.transitions(old)
    names = {k: f"P{i+1:02d}" for i, k in enumerate(persons)}
    counts = {n: Counter() for n in names.values()}
    events = []
    coverage = [{p["id"] for p in f} for f in truth]
    for t in range(0, len(rows)-horizon, horizon):
        for i, actor in hits[t].items():
            gid, prior = rows[t][i]["id"], old[t][i]["id"]
            results = counts[names[actor]]
            last, last_owner, latest = (t, i), actor, None
            event = Counter()
            for r in range(t+1, t+horizon+1):
                found, original = table[r].get(gid), orig[r].get(prior)
                if found is not None:
                    slot, owner = found
                    if (last, (r, slot)) in changes:
                        state = ("unknown" if owner is None or last_owner is None
                                 else "same" if owner == last_owner else "different")
                        latest = (r, state)
                    last, last_owner = (r, slot), owner
                state = ("missing" if found is None else "unpaired" if found[1] is None
                         else "same" if found[1] == actor else "other")
                results[state] += 1
                if actor not in coverage[r]:
                    results["unknown"] += 1
                    continue
                results["known_"+state] += 1
                if state != "other":
                    continue
                stamp = ("kept" if original is not None and original[1] is not None and original[1] != actor
                         else "new")
                category = stamp+("_noBridge" if latest is None else "_"+latest[1])
                results[category] += 1
                event[category] += 1
                if "firstWrong" not in event:
                    event["firstWrong"] = r
                    if latest:
                        event["lastBridgeAtFirstWrong"] = latest[0]
            if event:
                events.append(dict(first=t, trajectory=names[actor], prediction=gid, counts=event))
    return counts, events


def all_windows(rows, old, hits, truth, horizon):
    """Phân loại theo cạnh thay mới gần nhất sau điểm bắt đầu, kể cả khi mã bị gián đoạn."""
    np = windows.np
    labels, codes, owner = windows.tables(rows, truth, hits)
    _, orig, former = windows.tables(old, truth, hits)
    if not 0 < horizon < len(rows) or len(rows) != len(truth):
        raise ValueError("Mốc hoặc độ dài sai")
    changes = rewire_score.transitions(rows)-rewire_score.transitions(old)
    names = {g: i for i, g in enumerate(sorted({p["id"] for frame in rows for p in frame}))}
    last = {}
    flags = np.zeros(owner.shape, dtype=np.int8)
    when = np.full(owner.shape, -1, dtype=np.int32)
    for t, frame in enumerate(rows):
        for j, p in enumerate(frame):
            idx = names[p["id"]]
            if idx in last:
                a, i = last[idx]
                if ((a, i), (t, j)) in changes:
                    when[t, idx] = a
                    x, y = hits[a].get(i), hits[t].get(j)
                    flags[t, idx] = 1 if x is None or y is None else 2 if x == y else 3
                else:
                    when[t, idx] = when[a, idx]
                    flags[t, idx] = flags[a, idx]
            last[idx] = (t, j)
    starts, actors = np.nonzero(codes[:-horizon] >= 0)
    curr, prev = codes[starts, actors], orig[starts, actors]
    buckets = np.zeros((horizon, 8), dtype=np.int64)
    for lag in range(1, horizon+1):
        t = starts + lag
        now = owner[t, curr]
        err = labels[t, actors] & (now >= 0) & (now != actors)
        if not err.any():
            continue
        then = former[t[err], prev[err]]
        kept = (then >= 0) & (then != actors[err])
        pos = (t[err], curr[err])
        status = np.where(when[pos] >= starts[err], flags[pos], 0)
        np.add.at(buckets, (starts[err] % horizon, 4*kept+status), 1)
    keys = [k+"_"+v for k in ("new", "kept") for v in ("noBridge", "unknown", "same", "different")]
    return [dict(zip(keys, row, strict=True)) for row in buckets.tolist()]


def run(a01, base, out):
    root = base/"K07"
    spec = score.validate(a01, root, PIN, "core2")[0]
    phase = runtime.verify(base/"S02-K07-report.json", S02)
    metric = runtime.verify(base/"K07-score-metrics.json", METRICS)
    config = score.settings()
    if phase["config"]["pin"] != PIN or metric["seal"] != PIN or metric["config"] != config:
        raise ValueError("Thiếu đối chứng")
    data = {}
    for key, item in spec["index"].items():
        old = runtime.verify(root/key/"control.json", item["files"]["control"]["prediction"])
        meta, truth, _, _ = score.metric.cohort(key)
        if meta != item["meta"]:
            raise ValueError("Sai phiên")
        pairs = [score.metric.audit.matches(row, ref, t) for t, (row, ref) in enumerate(zip(old, truth, strict=True))]
        data[key] = {}
        for name, info in item["files"].items():
            rows = runtime.verify(root/key/(name+".json"), info["prediction"])
            intervals.immutable(old, rows)
            horizon = 10*meta["fps"]
            summary, events = direct(rows, old, pairs, truth, horizon)
            target = metric["results"][key][name]
            for person in target["trajectories"]:
                actual = summary[person["trajectory"]]
                measures = (*windows.FIELDS, *("known_"+m for m in windows.FIELDS[1:]))
                if any(actual[k] != person.get(k, 0) for k in measures):
                    raise ValueError("Sai tổng theo quỹ đạo")
            series = windows.sweep(windows.tables(rows, truth, pairs), horizon)
            if series != phase["results"][key]["results"][name]["allPhases"]:
                raise ValueError("Lệch pha lấy mẫu")
            all_counts = sum(summary.values(), Counter())
            breakdown = all_windows(rows, old, pairs, truth, horizon)
            if (any(sum(b.values()) != r["other"] for b, r in zip(breakdown, series, strict=True))
                    or any(all_counts[k] != v for k, v in breakdown[0].items())):
                raise ValueError("Sai phân loại bám nhầm")
            extra = {field: sum(r[field] for r in series) for field in windows.FIELDS}
            print(key, name, all_counts["known_other"], {m: v for m, v in all_counts.items() if m.startswith("new")},
                  extra["other"], flush=True)
            data[key][name] = dict(people=summary, firstPhaseEvents=events, allCounts=extra,
                                   errorsByPhase=breakdown)
    if score.settings() != config or spec != score.validate(a01, root, PIN, "core2")[0]:
        raise ValueError("Bằng chứng thay đổi")
    print(runtime.write(out, dict(seal=PIN, config=config, score=METRICS, phases=S02, results=data,
                                  code=runtime.pin(Path(__file__)), release=False)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for arg in ("a01", "base", "out"):
        p.add_argument(arg, type=Path)
    run(**vars(p.parse_args()))
