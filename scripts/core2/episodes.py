"""D06. Tách các lần đổi mã bền vững khỏi rung biên ngắn. Chỉ đọc sau niêm phong."""
import argparse
from collections import Counter, defaultdict
from math import ceil, dist
from pathlib import Path

from . import runtime, intervals, score
from scipy.optimize import linear_sum_assignment

TRIALS = {
    "G01R": ("f8cc8ef91b85deb084625aef0071458371de8d7b338dc59a59709a0381211430", "joint", "graph_duel"),
    "G02R": ("fea6879d64fea8737de20c27c19f29e9a849ba28beb297be12dd83caddc67179", "joint_causal", "core2"),
    "K03R": ("e6b15c46b9e95dea511994dbd5f0fb9c98f305e149d092ed8a5530465d70370e", "time", "core2"),
    "K04R-b": ("06fbd25ebeb36bffab253a5c4ed886ec7dc822a0dd1e218ceef1652b555d88d5", "signed_time", "core2"),
    "K06": ("4341ca69b28b622ec6aad69a87b5ecd6c5dca0c4aa0d087c166a2e37e360b55c", "rank", "core2"),
}


def label_blocks(points, hz, offset=0):
    if not 0 <= offset < hz:
        raise ValueError("Sai mốc")
    bins = defaultdict(list)
    for t, r in points.items():
        bins[(t+offset)//hz].append((t, r["id"]))
    blocks = []
    for b, seq in sorted(bins.items()):
        gid, n = Counter(z for _, z in seq).most_common(1)[0]
        if n < ceil(hz/2) or n*2 <= len(seq):
            continue
        ticks = [t for t, z in seq if z == gid]
        if blocks and blocks[-1]["id"] == gid and blocks[-1]["end"] == b-1:
            blocks[-1].update(end=b, last=max(ticks), count=blocks[-1]["count"]+n)
        else:
            blocks.append(dict(id=gid, start=b, end=b, first=min(ticks), last=max(ticks), count=n))
    return blocks


def evidence(part, target, votes, starts):
    sensors = set(map(tuple, part["sources"]))
    tags = {votes[s] for s in sensors if s in votes}
    tracks = {(c, j, starts[c, j]) for c, j in sensors}
    level = ("blank" if not tags else "mixed" if len(tags) > 1 else "opposed" if target not in tags
             else "full" if all(s in votes for s in sensors) else "partial")
    return tracks, level


def describe(blocks, actor, points, identities, ref, votes, history, hz):
    changes = []
    for left, right in zip(blocks, blocks[1:]):
        if right["id"] == left["id"]:
            continue
        a, b = left["last"], right["first"]
        x, y = points[a], points[b]
        tx, sx = evidence(x, actor, votes[a], history[a])
        ty, sy = evidence(y, actor, votes[b], history[b])
        before = identities[a].get(right["id"])
        after = identities[b].get(left["id"])
        swap = before is not None and before == after and before != actor
        distances = [min((dist(ref[t][actor], xy) for p, xy in ref[t].items() if p != actor), default=float("inf"))
                     for t in range(a, b+1) if actor in ref[t]]
        if actor not in ref[a] or actor not in ref[b]:
            raise ValueError("Thời gian thiếu tham chiếu")
        d = min(distances)
        changes.append(dict(t0=a, t1=b, left=x["id"], right=y["id"], weight=min(left["count"], right["count"]),
                            secondsLeft=left["end"]-left["start"]+1, secondsRight=right["end"]-right["start"]+1,
                            stale=b-a > 3*hz, gap=b > a+1, near=d <= .5, close=d <= 1., swap=swap,
                            contested=before is not None or after is not None,
                            shared=len(tx & ty), sharedCam=len({z[0] for z in tx} & {z[0] for z in ty}),
                            supportBefore=sx, supportAfter=sy,
                            stableEvidence=sx in ("full", "partial") and sy in ("full", "partial")))
    return changes


def diagnose(rows, history, inputs):
    meta, truth, _, votes = inputs
    hz = meta["fps"]
    actors = sorted({p["id"] for f in truth for p in f})
    tracks = {actor: {} for actor in actors}
    ref, identities = [], []
    issued = sorted({p["id"] for f in rows for p in f})
    cols = {x: j for j, x in enumerate(issued)}
    for t, (f, actual) in enumerate(zip(rows, truth, strict=True)):
        ref.append({p["id"]: (p["x"], p["y"]) for p in actual})
        markers = score.metric.audit.matches(f, actual, t)
        identities.append({f[i]["id"]: person for i, person in markers.items()})
        for i, person in markers.items():
            tracks[person][t] = f[i]
    matrix = score.np.zeros((len(actors), len(issued)), dtype=score.np.int64)
    for i, actor in enumerate(actors):
        for p in tracks[actor].values():
            matrix[i, cols[p["id"]]] += 1
    ii, jj = linear_sum_assignment(-matrix)
    credits = {i: int(matrix[i, j]) for i, j in zip(ii, jj, strict=True)}
    totals, subjects, offsets = Counter(), {}, [0]*hz
    for i, actor in enumerate(actors):
        points = tracks[actor]
        blocks = label_blocks(points, hz)
        changes = describe(blocks, actor, points, identities, ref, votes, history, hz)
        for offset in range(hz):
            seq = label_blocks(points, hz, offset)
            offsets[offset] += sum(a["id"] != b["id"] for a, b in zip(seq, seq[1:]))
        lost = len(points)-credits.get(i, 0)
        totals.update(matched=len(points), idtp=credits.get(i, 0), lost=lost, changes=len(changes))
        for c in changes:
            for k in ("stale", "gap", "near", "close", "swap", "contested", "shared", "sharedCam", "stableEvidence"):
                totals[k] += int(bool(c[k]))
            totals["long"] += int(c["weight"] >= 5*hz)
        subjects[f"P{i+1:02d}"] = dict(matched=len(points), idtp=credits.get(i, 0), loss=lost,
                                     blocks=blocks, changes=changes)
    if totals["idtp"]+totals["lost"] != totals["matched"] or offsets[0] != totals["changes"]:
        raise ValueError("Sai tổng")
    return dict(summary=totals, trajectories=subjects, offsets=offsets)


def run(a01, base, out):
    pins = {n: score.validate(a01, base/n, pin, alg)[0] for n, (pin, arm, alg) in TRIALS.items()}
    config = score.settings()
    results = {}
    for key in score.source.RECORDS:
        inputs = score.metric.cohort(key)
        history = intervals.history(a01/key/"source.jsonl.gz", inputs[0])
        results[key] = {}
        for name, (pin, arm, alg) in TRIALS.items():
            item = pins[name]["index"][key]
            if item["meta"] != inputs[0]:
                raise ValueError("Sai tập tham chiếu")
            rows = runtime.verify(base/name/key/(arm+".json"), item["files"][arm]["prediction"])
            answer = diagnose(rows, history, inputs)
            results[key][name] = answer
            print(key, name, dict(answer["summary"]), flush=True)
    if config != score.settings():
        raise ValueError("Đổi bộ chấm")
    print(runtime.write(out, dict(config=config, code=runtime.pin(Path(__file__)), trials=TRIALS, results=results,
                                  release=False)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for arg in ("a01", "base", "out"):
        p.add_argument(arg, type=Path)
    run(**vars(p.parse_args()))
