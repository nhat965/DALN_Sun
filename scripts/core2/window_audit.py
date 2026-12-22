"""D07b. Truy vết mốc sai đầu tiên của mọi cửa sổ, mọi người và mọi pha."""
from collections import Counter
import argparse
from pathlib import Path

from . import followup, intervals, rewire_score, runtime, score, windows
np = windows.np
CATEGORIES = tuple(k+"_"+v for k in ("new", "kept", "redirected")
                   for v in ("noBridge", "unknown", "same", "different"))
EARLIER = "72105c1cbaaa3c7e6e6f823bba4ac8dabd82a804979ead5d851bb0f99bf380e7"


def boundaries(rows, old, hits, shape):
    """Nhớ riêng mốc rời đoạn, mốc vào đoạn và trạng thái hai đầu của biên mới gần nhất."""
    names = {g: i for i, g in enumerate(sorted({p["id"] for f in rows for p in f}))}
    changes = rewire_score.transitions(rows)-rewire_score.transitions(old)
    last = {}
    left, right = (np.full(shape, -1, dtype=np.int32) for _ in range(2))
    status = np.zeros(shape, dtype=np.int8)
    for t, frame in enumerate(rows):
        for j, p in enumerate(frame):
            idx = names[p["id"]]
            if idx in last:
                a, i = last[idx]
                if ((a, i), (t, j)) in changes:
                    left[t, idx], right[t, idx] = a, t
                    x, y = hits[a].get(i), hits[t].get(j)
                    status[t, idx] = 1 if x is None or y is None else 2 if x == y else 3
                else:
                    for table in (left, right, status):
                        table[t, idx] = table[a, idx]
            last[idx] = (t, j)
    return left, right, status


def history(rows, old, hits, truth, horizon):
    """Trả số mốc theo người, pha và ghi chú từng cửa sổ bám nhầm trên miền có tham chiếu."""
    intervals.immutable(old, rows)
    if len(truth) != len(rows) or len(hits) != len(rows) or not 0 < horizon < len(rows):
        raise ValueError("Sai chiều dài hoặc thời hạn")
    label, codes, owner = windows.tables(rows, truth, hits)
    _, orig, former = windows.tables(old, truth, hits)
    left, right, status = boundaries(rows, old, hits, owner.shape)
    n = label.shape[1]
    starts, actors = np.nonzero(codes[:-horizon] >= 0)
    slots = (starts % horizon)*n+actors
    curr, prev = codes[starts, actors], orig[starts, actors]
    bins = np.zeros((horizon*n, len(windows.FIELDS)), dtype=np.int64)
    errors = np.zeros((horizon*n, len(CATEGORIES)), dtype=np.int64)
    first = np.zeros((len(starts), 4), dtype=np.int32)
    for lag in range(1, horizon+1):
        t = starts + lag
        now = owner[t, curr]
        values = np.where(~label[t, actors], 0, np.where(now == -1, 1, np.where(
            now == -2, 2, np.where(now != actors, 3, 4))))
        bins += np.bincount(len(windows.FIELDS)*slots+values, minlength=bins.size).reshape(bins.shape)
        err = np.flatnonzero(values == 3)
        if not len(err):
            continue
        prior = former[t[err], prev[err]]
        code = np.where((prior < 0) | (prior == actors[err]), 0, np.where(prior == now[err], 1, 2))
        pos = (t[err], curr[err])
        changed = left[pos] >= starts[err]
        category = 4*code+np.where(changed, status[pos], 0)
        np.add.at(errors, (slots[err], category), 1)
        first[err, 3] += 1
        new = first[err, 0] == 0
        ids = err[new]
        first[ids, 0] = lag
        first[ids, 1] = category[new]
        first[ids, 2] = np.where(changed, right[pos]-starts[err], 0)[new]
    if (not np.array_equal(errors.sum(axis=1), bins[:, windows.FIELDS.index("other")])
            or not np.array_equal(bins.sum(axis=1), np.bincount(slots, minlength=horizon*n)*horizon)
            or int(first[:, 3].sum()) != int(errors.sum())):
        raise ValueError("Phân loại thiếu mốc")
    people = {}
    for j in range(n):
        counts, events = [], []
        for i in range(j, len(bins), n):
            counts.append({**dict(zip(windows.FIELDS, bins[i].tolist(), strict=True)),
                           **{k: v for k, v in zip(CATEGORIES, errors[i].tolist(), strict=True) if v}})
        for i in np.flatnonzero((actors == j) & (first[:, 0] > 0)):
            lag, typ, age, total = first[i].tolist()
            if not 0 <= age <= lag <= horizon or not 0 < total <= horizon-lag+1:
                raise ValueError("Sai mốc biên hoặc số lỗi")
            events.append(dict(start=int(starts[i]), lag=lag, cause=CATEGORIES[typ],
                               bridgeLag=age or None, wrong=total))
        people[f"P{j+1:02d}"] = dict(phases=counts, events=events)
    return people


def check(table, baseline, d07, target, horizon):
    if set(table) != set(d07["people"]):
        raise ValueError("Sai số quỹ đạo")
    for k, vals in table.items():
        events = Counter()
        for e in vals["events"]:
            events[e["start"] % horizon] += e["wrong"]
        if len(vals["phases"]) != horizon or any(v["other"] != events[p] for p, v in enumerate(vals["phases"])):
            raise ValueError("Sai người hoặc pha")
        m = vals["phases"][0]
        if any(m[field] != d07["people"][k].get("known_"+field, 0) for field in windows.FIELDS[1:]):
            raise ValueError("Sai mốc pha đầu")
    for t, ref in enumerate(baseline):
        agg = sum((Counter(v["phases"][t]) for v in table.values()), Counter())
        if any(agg[k] != v for k, v in ref.items()):
            raise ValueError("Khác tổng S02")
        for name, count in d07["errorsByPhase"][t].items():
            combined = agg[name]+(agg["redirected_"+name[5:]] if name.startswith("kept_") else 0)
            if combined != count:
                raise ValueError("Phân loại khác D07")
    for person in target["trajectories"]:
        q = table[person["trajectory"]]["phases"][0]
        if q["unknown"] != person.get("unknown", 0):
            raise ValueError("Sai mốc không nhãn")


def run(a01, base, out):
    root = base/"K07"
    spec = score.validate(a01, root, followup.PIN, "core2")[0]
    previous = runtime.verify(base/"D07-report.json", EARLIER)
    phase = runtime.verify(base/"S02-K07-report.json", followup.S02)
    metric = runtime.verify(base/"K07-score-metrics.json", followup.METRICS)
    cfg = score.settings()
    if (phase["config"]["pin"] != followup.PIN or metric["seal"] != previous["seal"]
            or metric["seal"] != followup.PIN or previous["config"] != cfg or cfg != metric["config"]):
        raise ValueError("Thiếu hoặc sai đối chứng")
    results = {}
    for key, item in spec["index"].items():
        old = runtime.verify(root/key/"control.json", item["files"]["control"]["prediction"])
        meta, truth, _, _ = score.metric.cohort(key)
        if meta != item["meta"]:
            raise ValueError("Sai phiên")
        hits = [score.metric.audit.matches(row, ref, t) for t, (row, ref) in enumerate(zip(old, truth, strict=True))]
        results[key] = {}
        horizon = meta["fps"]*10
        for branch, files in item["files"].items():
            rows = runtime.verify(root/key/(branch+".json"), files["prediction"])
            table = history(rows, old, hits, truth, horizon)
            check(table, phase["results"][key]["results"][branch]["allPhases"],
                  previous["results"][key][branch], metric["results"][key][branch], horizon)
            total = sum((Counter(row) for q in table.values() for row in q["phases"]), Counter())
            print(key, branch, total["other"], sum(v for k, v in total.items() if k.startswith("redirected_")),
                  sum(len(q["events"]) for q in table.values()), flush=True)
            results[key][branch] = table
    if cfg != score.settings() or spec != score.validate(a01, root, followup.PIN, "core2")[0]:
        raise ValueError("Bằng chứng thay đổi")
    print(runtime.write(out, dict(previous=EARLIER, score=cfg, seal=followup.PIN, release=False,
                                  code=runtime.pin(Path(__file__)), results=results)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for arg in ("a01", "base", "out"):
        p.add_argument(arg, type=Path)
    run(**vars(p.parse_args()))
