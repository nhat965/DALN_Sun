"""Chỉ đánh giá sau khi đầu ra đã khóa bằng dấu băm."""
import argparse
from collections import Counter, defaultdict
import gzip
import json
from pathlib import Path

from scripts.core2 import runtime, pairs, source

runtime.bootstrap()
import numpy as np
from scipy.optimize import linear_sum_assignment
from scripts import phase2_audit as audit
from scripts.simulation.market_ai_release import require

metric = audit.metric


def read_before(path):
    with gzip.open(path, "rt", encoding="utf8") as f:
        for line in f:
            yield json.loads(line)


def original(folder, key, entry):
    for d in audit.driver.stream(folder, key, entry):
        initial = [tuple(map(tuple, g["sources"])) for g in d["groups"]]
        accepted = [s for s, g in zip(initial, d["groups"], strict=True) if g["logit"] >= 0]
        yield initial, accepted, {z for group in initial for z in group}


def association(reference, evidence, rows, tags, *, strict_partition=True):
    before, after = pairs.PairAudit(), pairs.PairAudit()
    for (raw, kept, universe), groups, output, votes in zip(reference, evidence, rows, tags, strict=True):
        all_groups = [tuple(map(tuple, g[2])) for g in groups]
        sources = {z for group in all_groups for z in group}
        require(sources == universe if strict_partition else sources <= universe, "Sai nguồn trước lọc")
        live = [tuple(map(tuple, p["sources"])) for p in output]
        require(Counter(live) == Counter(b for b, g in zip(all_groups, groups, strict=True) if g[3] >= 0),
                "Gán mã làm đổi thành viên")
        before.add(all_groups, raw, universe, votes)
        after.add(live, kept, universe, votes)
    return dict(before=before.report(), after=after.report())


def attribution(rows, truth, match, summary):
    actors = sorted({p["id"] for f in truth for p in f})
    issued = sorted({p["id"] for f in rows for p in f})
    left, right = ({p: i for i, p in enumerate(v)} for v in (actors, issued))
    mat = np.zeros((len(actors), len(issued)), dtype=np.int64)
    histories, lengths = defaultdict(list), Counter()
    unmatched = 0
    for t, (f, hits) in enumerate(zip(rows, match, strict=True)):
        unmatched += len(f)-len(hits)
        for i, actor in hits.items():
            gid = f[i]["id"]
            mat[left[actor], right[gid]] += 1
            previous = histories[actor]
            length = lengths[actor] + 1 if previous and previous[-1][:2] == (t-1, gid) else 1
            lengths[actor] = length
            previous.append((t, gid, length))
    ii, jj = linear_sum_assignment(-mat)
    credits = {actors[i]: int(mat[i, j]) for i, j in zip(ii, jj, strict=True)}
    require(sum(credits.values()) == summary["metrics"]["idtp"], "Khác phép gán toàn cục")
    count = np.asarray([len(row)-len(ref) for row, ref in zip(rows, truth, strict=True)])
    denom = sum(map(len, truth)) + sum(map(len, rows))
    for actor, d in zip(actors, summary["trajectories"], strict=True):
        hist = histories[actor]
        ref = d["referenceTicks"]
        require(len(hist) == d.get("matches", 0), "Sai vị trí quỹ đạo")
        d.update(idtp=credits.get(actor, 0), matchedRecall=len(hist)/ref,
                 longestRun=max((p[2] for p in hist), default=0), idRecall=credits.get(actor, 0)/ref)
    summary["extra"] = dict(countMAE=float(np.abs(count).mean()), countBias=float(count.mean()),
                            predicted=sum(map(len, rows)), reference=sum(map(len, truth)),
                            precision=pairs.ratio(summary["metrics"]["tp"], sum(map(len, rows))),
                            recall=pairs.ratio(summary["metrics"]["tp"], sum(map(len, truth))),
                            idDenominator=denom, unmatched=unmatched)


def evaluated(rows, inputs, control=None):
    result = metric.metric(rows, *inputs)
    summary, hits = result[:2]
    attribution(rows, inputs[1], hits, summary)
    if control is not None:
        summary["vsDuel"] = metric.contrast(control, result)
    return result


def validate(a01, root, pin, algorithm):
    seal = runtime.verify(root / "seal.json", pin)
    cfg = seal["config"]
    require(cfg["trace"] == audit.PIN == source.TRACE and cfg["release"] is False
            and cfg["algorithm"] == algorithm and not cfg.get("oracle"), "Sai loại lần chạy")
    parent = audit.checked(a01)["index"]
    require(seal["index"] and set(seal["index"]) <= set(source.RECORDS), "Phiên ngoài giao thức")
    for k, entry in seal["index"].items():
        require(entry["meta"] == parent[k]["meta"] and entry["input"] == parent[k]["trace"]
                and entry["files"].keys() == cfg["modes"].keys(), "Sai gốc")
        if algorithm == "graph_duel":
            require(entry["files"]["original"]["prediction"] == parent[k]["duel"], "Sai đối chứng")
        for m, stamps in entry["files"].items():
            require(m and all(c.isalnum() or c == "_" for c in m), "Tên nhánh không hợp lệ")
            require(runtime.pin(root/k/(m+".json")) == stamps["prediction"]
                    and runtime.pin(root/k/(m+".jsonl.gz")) == stamps["evidence"], "Sai băm đầu ra")
    return seal, parent


def settings():
    modules = (runtime, pairs, audit, metric)
    return dict(score=runtime.pin(Path(__file__)), dependencies=metric.dependencies(),
                code={m.__name__: runtime.pin(Path(m.__file__)) for m in modules})


def measure(a01, root, pin, out, algorithm):
    audit.driver.engine.torch.set_num_threads(1)
    spec = settings()
    seal, parent = validate(a01, root, pin, algorithm)
    results = {}
    for key, item in seal["index"].items():
        old = parent[key]
        inputs = metric.cohort(key)
        require(inputs[0] == item["meta"], "Sai dữ liệu chấm")
        reference = list(original(a01, key, old))
        control = evaluated(audit.read(a01/key/"duel.json", old["duel"]), inputs)
        table = {}
        for m, files in item["files"].items():
            rows = runtime.verify(root/key/(m+".json"), files["prediction"])
            result = evaluated(rows, inputs, control)
            report = result[0]
            report["association"] = association(reference, read_before(root/key/(m+".jsonl.gz")),
                                                rows, inputs[-1])
            after = report["association"]["after"]
            s = report["metrics"]
            require(after["strictMixed"] == s["strictMixed"] and after["twoVotes"] == s["twoVotes"],
                    "Sai số nhóm D16")
            require(after["sourceKept"] == files["counts"]["kept"], "Đếm nguồn không khớp")
            table[m] = report
            print(key, m, *(s[k] for k in ("idf1", "switches", "other", "missing", "strictMixed")), flush=True)
        results[key] = table
    require(spec == settings() and validate(a01, root, pin, algorithm)[0] == seal, "Đổi mã hoặc dữ liệu")
    print(runtime.write(out, dict(seal=pin, config=spec, results=results, release=False)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("a01", type=Path)
    p.add_argument("root", type=Path)
    p.add_argument("pin")
    p.add_argument("out", type=Path)
    p.add_argument("--algorithm", choices=("graph_duel", "core2"), default="graph_duel")
    args = p.parse_args()
    if args.out.exists():
        p.error("Đã có kết quả")
    measure(args.a01, args.root, args.pin, args.out, args.algorithm)
