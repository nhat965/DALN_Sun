"""S02 · Đối chiếu 150 pha lấy mẫu và độ thuần của phục hồi ID trên cùng người bắt đầu."""
import argparse
from collections import Counter
from pathlib import Path
from scripts.core2 import score, runtime
from scripts import phase2_sensitivity as prior

np = score.np
FIELDS = ("unknown", "missing", "unpaired", "other", "same")


def tables(rows, truth, pairs):
    actors = {a: i for i, a in enumerate(sorted({p["id"] for frame in truth for p in frame}))}
    ids = {g: i for i, g in enumerate(sorted({p["id"] for frame in rows for p in frame}))}
    label = np.zeros((len(rows), len(actors)), dtype=bool)
    code = np.full(label.shape, -1, dtype=np.int32)
    owner = np.full((len(rows), len(ids)), -1, dtype=np.int32)
    for t, (frame, refs, matched) in enumerate(zip(rows, truth, pairs, strict=True)):
        for p in refs:
            label[t, actors[p["id"]]] = True
        for j, p in enumerate(frame):
            k = ids[p["id"]]
            if owner[t, k] != -1:
                raise ValueError("ID lặp")
            owner[t, k] = -2
            if j in matched:
                a = actors[matched[j]]
                if code[t, a] != -1 or not label[t, a]:
                    raise ValueError("Tham chiếu sai hoặc lặp")
                owner[t, k] = a
                code[t, a] = k
    return label, code, owner


def sweep(table, horizon, subset=None):
    label, code, owner = table
    if not 0 < horizon < len(label):
        raise ValueError("Thiếu chiều dài kiểm tra")
    eligible = code >= 0
    if subset is not None:
        if subset.shape != code.shape or (subset & ~eligible).any():
            raise ValueError("Mẫu số chung không hợp lệ")
        eligible = subset
    starts, subjects = np.nonzero(eligible[:-horizon])
    initial = code[starts, subjects]
    phases = starts % horizon
    counts = np.zeros((horizon, len(FIELDS)), dtype=np.int64)
    for lag in range(1, horizon+1):
        t = starts + lag
        state = owner[t, initial]
        val = np.where(~label[t, subjects], 0, np.where(state == -1, 1,
                       np.where(state == -2, 2, np.where(state != subjects, 3, 4))))
        counts += np.bincount(len(FIELDS)*phases+val, minlength=counts.size).reshape(counts.shape)
    if counts.sum() != len(initial)*horizon:
        raise ValueError("Sai mẫu số theo pha")
    return [dict(zip(FIELDS, row, strict=True)) for row in counts.tolist()]


def gaps(rows, pairs, tags):
    by_id, by_actor, totals = {}, {}, Counter()
    for t, (row, hits, votes) in enumerate(zip(rows, pairs, tags, strict=True)):
        for i, p in enumerate(row):
            actor, gid = hits.get(i), p["id"]
            labels = {votes.get(tuple(z)) for z in p["sources"]} - {None}
            if gid in by_id:
                before, previous, known = by_id[gid]
                if before < t-1:
                    kind = "unknown" if actor is None or previous is None else (
                        "same" if actor == previous else "other")
                    totals["gaps"] += 1
                    totals[kind] += 1
                    if known and labels:
                        totals[kind + "BothVoted"] += 1
                        if (len(known | labels) != 1 or
                                (actor is not None and str(actor) not in labels)
                                or (previous is not None and str(previous) not in known)):
                            totals[kind + "VoteConflict"] += 1
            by_id[gid] = t, actor, labels
            if actor is not None:
                if actor in by_actor and by_actor[actor][0] < t-1:
                    totals["personGaps"] += 1
                    totals["sameAfter" if by_actor[actor][1] == gid else "changedAfter"] += 1
                by_actor[actor] = t, gid
    return dict(totals)


def compare(rows, inputs, control):
    summary, matched, _, _ = score.metric.metric(rows, *inputs)
    hz, truth, tags = inputs[0]["fps"], inputs[1], inputs[3]
    table = tables(rows, truth, matched)
    a, b = control[1] >= 0, table[1] >= 0
    meet = a & b
    horizon = 10*hz
    after = sweep(table, horizon)
    left = sweep(control, horizon, meet)
    right = sweep(table, horizon, meet)
    if not all(after[0][k] == summary["metrics"]["known_"+k] for k in FIELDS[1:]):
        raise ValueError("Pha 0 khác bộ chấm")
    events = gaps(rows, matched, tags)
    if events.get("changedAfter", 0) != summary["metrics"]["changesAfterGap"]:
        raise ValueError("Sai số đổi sau trống")
    return dict(allPhases=after, controlCommon=left, candidateCommon=right, recovery=events,
                assessed=prior.assessment(left, right),
                anyWorse=sum(x["missing"] < y["missing"] or x["other"] < y["other"]
                             for x, y in zip(left, right, strict=True)),
                common=int(meet[:-horizon].sum()), lostStarts=int((a & ~b)[:-horizon].sum()),
                newStarts=int((b & ~a)[:-horizon].sum()))


def control_data(phase2, key, inputs, parent):
    if key == "63am-retail_3":
        origin = "duel"
        rows = runtime.verify(phase2/"A01"/key/"duel.json", parent["duel"])
    else:
        origin = "T50"
        seal = runtime.verify(phase2/"C06"/"seal.json", prior.PIN)
        rows = runtime.verify(phase2/"C06"/key/origin/"off.json", seal["index"][key][origin]["off"]["sha"])
    summary, hits, _, _ = score.metric.metric(rows, *inputs)
    table = tables(rows, inputs[1], hits)
    return origin, rows, summary, table


def run(phase2, folder, pin, out, modes, kind):
    score.audit.driver.engine.torch.set_num_threads(1)
    spec = dict(windows=runtime.pin(Path(__file__)), score=score.settings(), prior=runtime.pin(Path(prior.__file__)),
                t50=prior.PIN, pin=pin, modes=modes, kind=kind)
    seal, parent = score.validate(phase2/"A01", folder, pin, kind)
    if (not set(modes) <= seal["config"]["modes"].keys() or not modes or len(modes) != len(set(modes))):
        raise ValueError("Nhánh chưa khóa")
    results = {}
    for key, info in seal["index"].items():
        inputs = score.metric.cohort(key)
        origin, rows, summary, control = control_data(phase2, key, inputs, parent[key])
        info0 = compare(rows, inputs, control)
        if info0["anyWorse"] or info0["common"] == 0:
            raise ValueError("Đối chứng sai")
        results[key] = dict(origin=origin, summary=summary, reference=info0, results={})
        for name in modes:
            trial = runtime.verify(folder/key/(name+".json"), info["files"][name]["prediction"])
            data = compare(trial, inputs, control)
            results[key]["results"][name] = data
            print(key, name, data["anyWorse"], data["lostStarts"], data["newStarts"],
                  data["assessed"]["other"]["total"], data["assessed"]["missing"]["total"], flush=True)
    if score.validate(phase2/"A01", folder, pin, kind)[0] != seal or spec["score"] != score.settings():
        raise ValueError("Thay dữ liệu hoặc bộ chấm")
    print(runtime.write(out, dict(config=spec, results=results, release=False)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("phase2", type=Path)
    p.add_argument("folder", type=Path)
    p.add_argument("pin")
    p.add_argument("out", type=Path)
    p.add_argument("--algorithm", choices=("graph_duel", "core2"), default="core2")
    p.add_argument("--arms", nargs="+", required=True)
    args = p.parse_args()
    run(args.phase2, args.folder, args.pin, args.out, args.arms, args.algorithm)
