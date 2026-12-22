"""O08. Kiểm chứng độc lập các khoảng chưa khép của O07."""
import argparse
from pathlib import Path

from . import branch_flow, flow_certificate as prior, runtime, score, intervals, ceilings, bounds

O07 = "7a83d5f986c17d7f1cf6666b52d9ea789ec261dfd5926a6aa5df8c5b5c8bcdb1"


def signature():
    return dict(dependency=O07, previous=prior.signature(), code=runtime.pin(Path(__file__)),
                heuristic=runtime.pin(Path(branch_flow.__file__)))


def run(a01, base, out):
    previous = runtime.verify(base/"O07S-report.json", O07)
    inputs = runtime.verify(base/"O05S-report.json", bounds.O05)
    cfg = signature()
    if cfg["previous"] != previous["config"] or not previous["oracle"] or previous["release"]:
        raise ValueError("Khác điều kiện O07")
    seals = {n: score.validate(a01, base/n, pin, "core2")[0] for n, pin in inputs["runs"]}
    results = {}
    for key, runs in previous["results"].items():
        pending = [(name, mode, v) for name, trials in runs.items() for mode, v in trials.items() if not v["exact"]]
        if not pending:
            continue
        meta, truth, _, _ = score.metric.cohort(key)
        actors = {k: i for i, k in enumerate(sorted({p["id"] for f in truth for p in f}))}
        history = intervals.history(a01/key/"source.jsonl.gz", meta)
        results[key] = {}
        for name, mode, old in pending:
            item = seals[name]["index"][key]
            if meta != item["meta"]:
                raise ValueError("Sai phạm vi")
            rows = runtime.verify(base/name/key/"control.json", item["files"]["control"]["prediction"])
            den = sum(map(len, rows))+sum(map(len, truth))
            hits = [score.metric.audit.matches(f, r, t) for t, (f, r) in enumerate(zip(rows, truth, strict=True))]
            values, edges, tp, stamp = ceilings.problem(rows, history, meta["fps"], actors, hits, mode)
            desc = old["previous"]["previous"]
            ceilings.require_same(desc, stamp)
            ceilings.require_same(old["previous"], stamp)
            ceilings.require_same(old, stamp)
            if (tp, den, len(values[0]), len(edges)) != tuple(desc[k] for k in ("tp", "total", "parts", "arcs")):
                raise ValueError("Sai mẫu số hoặc cạnh")
            trial = branch_flow.solve(values, edges, old["lower"], old["upper"])
            if not old["lower"] <= trial["lower"] <= trial["upper"] <= old["upper"]:
                raise ArithmeticError("Cận nằm ngoài khoảng")
            results[key].setdefault(name, {})[mode] = dict(**trial, graph=stamp, before=[old["lower"], old["upper"]],
                lowerScore=2*trial["lower"]/den, upperScore=2*trial["upper"]/den, total=den)
            print(key, name, mode, trial, flush=True)
    if signature() != cfg or runtime.pin(base/"O07S-report.json") != O07:
        raise ValueError("Mã hoặc dữ liệu bị thay")
    print(runtime.write(out, dict(config=cfg, results=results, oracle=True, release=False)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for arg in ("a01", "base", "out"):
        p.add_argument(arg, type=Path)
    run(**vars(p.parse_args()))
