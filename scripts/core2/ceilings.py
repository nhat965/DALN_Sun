"""O05. Chỉ kiểm toán sau niêm phong. Không xuất nghiệm theo định danh tham chiếu."""
import argparse
from collections import Counter
from math import dist
from pathlib import Path

from scripts.core2 import runtime, score, intervals, path_oracle
from packages.core2 import intervals as solver


def fingerprint(parts, weights, arcs):
    # Chỉ xuất dấu băm. Giữ thứ tự cột, vị trí điểm, nguồn và thứ tự dòng trong băm.
    order = [[item.parent, [[p.tick, p.slot, p.xy, p.sources, sorted(p.tracks)] for p in item.points]]
             for item in parts]
    return runtime.digest(["interval-dag-v1", order, weights, arcs])


def require_same(desc, stamp):
    if not stamp or desc.get("graph") != stamp:
        raise ValueError("Khác nội dung đồ thị hoặc ma trận trọng số")


def problem(rows, history, hz, actors, matching, mode):
    parts = solver.collect(rows, history, hz, whole=mode == "whole")
    weights = [[0]*len(parts) for _ in actors]
    for j, part in enumerate(parts):
        for p in part.points:
            actor = matching[p.tick].get(p.slot)
            if actor is not None:
                weights[actors[actor]][j] += 1
    full = sum(sum(v) for v in weights)
    if full != sum(map(len, matching)):
        raise ValueError("Sai tổng ghép sàn")
    arcs = [(i, j) for i, j, _ in solver.connect(parts, hz)]
    if mode == "expanded":
        extra = set(arcs)
        for i, left in enumerate(parts):
            for j in range(i+1, len(parts)):
                right = parts[j]
                dt = (right.first-left.last)/hz
                if dt > 3:
                    break
                if dt > 0 and dist(left.points[-1].xy, right.points[0].xy) <= .45+2*dt:
                    extra.add((i, j))
        arcs = sorted(extra)
    return weights, arcs, full, fingerprint(parts, weights, arcs)


def compute(rows, history, hz, actors, matching, den, mode):
    weights, arcs, full, stamp = problem(rows, history, hz, actors, matching, mode)
    estimate = path_oracle.bounds(weights, arcs)
    return dict(**estimate, graph=stamp, lowerScore=2*estimate["lower"]/den, upperScore=2*estimate["upper"]/den,
                tp=full, unrestricted=2*full/den, total=den, parts=len(weights[0]), arcs=len(arcs))


def links(parent, rows, matches, votes):
    """Chấm những lần hai ID gốc khác nhau được nối liền trong đường mới."""
    intervals.immutable(parent, rows)
    last = {}
    totals = Counter()
    for t, (frame, reference, hit, tags) in enumerate(zip(rows, parent, matches, votes, strict=True)):
        for i, p in enumerate(frame):
            gid, original, actor = p["id"], reference[i]["id"], hit.get(i)
            observed = [tags[tuple(z)] for z in p["sources"] if tags.get(tuple(z)) is not None]
            labels = set(observed)
            support = "Full" if observed and len(observed) == len(p["sources"]) else "Partial" if observed else "Empty"
            if gid in last and last[gid][0] != original:
                _, when, other, prior, previous = last[gid]
                totals["left"+previous] += 1
                totals["right"+support] += 1
                state = "unknown" if actor is None or other is None else "same" if actor == other else "different"
                totals["bridges"] += 1
                totals[state] += 1
                totals["gap"] += int(when < t-1)
                if len(prior | labels) > 1 or (actor is not None and labels and actor not in labels) or (
                        other is not None and prior and other not in prior):
                    totals[state+"Conflict"] += 1
                elif previous == support == "Full":
                    totals[state+"Voted"] += 1
                elif prior and labels:
                    totals[state+"Partial"] += 1
                else:
                    totals[state+"Insufficient"] += 1
            last[gid] = original, t, actor, labels, support
    return totals


def run(a01, base, specs, out):
    if not specs or len({name for name, _ in specs}) != len(specs):
        raise ValueError("Thiếu hoặc lặp dự đoán")
    results, versions = {}, {}
    for name, pin in specs:
        if not name.replace("-", "").isalnum():
            raise ValueError("Mã thí nghiệm sai")
        record = score.validate(a01, base/name, pin, "core2")[0]
        if record["config"] != intervals.settings(record["config"]["sourcePin"], record["config"]["variant"]):
            raise ValueError("Định nghĩa đoạn khác K05")
        versions[name] = record
    for key in score.source.RECORDS:
        meta, truth, _, votes = score.metric.cohort(key)
        history = intervals.history(a01/key/"source.jsonl.gz", meta)
        actors = {actor: j for j, actor in enumerate(sorted({p["id"] for row in truth for p in row}))}
        runs = {}
        for name, record in versions.items():
            if record["index"][key]["meta"] != meta:
                raise ValueError("Lệch nguồn")
            folder = base/name/key
            files = record["index"][key]["files"]
            control = runtime.verify(folder/"control.json", files["control"]["prediction"])
            den = sum(map(len, truth))+sum(map(len, control))
            hits = [score.metric.audit.matches(row, actual, t)
                    for t, (row, actual) in enumerate(zip(control, truth, strict=True))]
            bounds, info = {}, {}
            for k in ("whole", "seconds", "expanded"):
                bounds[k] = compute(control, history, meta["fps"], actors, hits, den, k)
                if k == "expanded":
                    continue
                frames = runtime.verify(folder/(k+".json"), files[k]["prediction"])
                info[k] = links(control, frames, hits, votes)
            frames = runtime.verify(folder/"stable.json", files["stable"]["prediction"])
            info["stable"] = links(control, frames, hits, votes)
            for arm, stats in info.items():
                change = runtime.verify(folder/(arm+"-bridges.json"), files[arm]["edits"])
                if (len(change) != stats["bridges"] or len(change) != files[arm]["counts"]["joins"]
                        or any(not 0 < e["right"]-e["left"] <= 3*meta["fps"] for e in change)):
                    raise ValueError("Sai biên thực tế trong nhật ký")
            runs[name] = dict(bounds=bounds, edits=info)
            print(key, name, [(k, round(v["lowerScore"], 4), round(v["upperScore"], 4), v["branches"])
                              for k, v in bounds.items()], "different", {k:v["different"] for k, v in info.items()},
                  flush=True)
        results[key] = runs
    for name, pin in specs:
        if versions[name] != score.validate(a01, base/name, pin, "core2")[0]:
            raise ValueError("Thay đổi đầu vào")
    print(runtime.write(out, dict(scorer=score.settings(), runs=specs, oracle=True, release=False, results=results,
                                  code=runtime.pin(Path(__file__)), bound=runtime.pin(Path(path_oracle.__file__)))))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("a01", type=Path)
    p.add_argument("base", type=Path)
    p.add_argument("out", type=Path)
    p.add_argument("--spec", action="append", nargs=2, required=True)
    args = p.parse_args()
    run(args.a01, args.base, args.spec, args.out)
