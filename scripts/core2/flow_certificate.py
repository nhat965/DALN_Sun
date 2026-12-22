"""O07. Xác minh giới hạn trên cùng đồ thị bằng luồng có sức chứa chung."""
import argparse
from pathlib import Path

from . import bounds, ceilings, intervals, oracle_flow, runtime, score

O06 = "3b6187d7df60b95b1b08f279952460f138c82309a156485731c141a8d0866eec"


def signature():
    return dict(oracle=O06, dependency=bounds.signature(), driver=runtime.pin(Path(__file__)),
                code=runtime.pin(Path(oracle_flow.__file__)))


def run(a01, base, out, sample):
    spec = signature()
    old = runtime.verify(base/"O06S-report.json", O06)
    parent = runtime.verify(base/"O05S-report.json", bounds.O05)
    if (old["config"]["scorer"] != score.settings() or old["oracle"] is not True or old["release"] is not False
            or old["config"]["dependency"] != bounds.O05):
        raise ValueError("Sai phép chấm, lịch sử hoặc cận cũ")
    sealed = {name: score.validate(a01, base/name, pin, "core2")[0] for name, pin in parent["runs"]}
    results = {}
    for key in score.source.RECORDS:
        if sample and key != "64am-retail_1":
            continue
        meta, truth, _, _ = score.metric.cohort(key)
        history = intervals.history(a01/key/"source.jsonl.gz", meta)
        actors = {k: i for i, k in enumerate(sorted({p["id"] for f in truth for p in f}))}
        results[key] = {}
        for name, record in sealed.items():
            if sample and name != "K05-a":
                continue
            item = record["index"][key]
            if item["meta"] != meta:
                raise ValueError("Lệch phiên")
            ref = item["files"]["control"]
            rows = runtime.verify(base/name/key/"control.json", ref["prediction"])
            den = sum(map(len, truth))+sum(map(len, rows))
            hits = [score.metric.audit.matches(f, target, t)
                    for t, (f, target) in enumerate(zip(rows, truth, strict=True))]
            table = {}
            for mode in (("seconds",) if sample else ("whole", "seconds", "expanded")):
                before = old["results"][key][name][mode]
                desc = before["previous"]
                values, arcs, tp, stamp = ceilings.problem(rows, history, meta["fps"], actors, hits, mode)
                ceilings.require_same(desc, stamp)
                ceilings.require_same(before, stamp)
                if (desc != parent["results"][key][name]["bounds"][mode]
                        or (tp, den, len(values[0]), len(arcs)) != tuple(desc[k] for k in ("tp", "total", "parts", "arcs"))):
                    raise ValueError("Sai đồ thị hoặc mẫu số")
                trial = oracle_flow.solve(values, arcs, lower=before["lower"], upper=before["upper"])
                lo, hi = trial["lower"], trial["upper"]
                if not before["lower"] <= lo <= hi <= before["upper"] <= tp:
                    raise ValueError("Cận mâu thuẫn với O06")
                table[mode] = dict(**trial, graph=stamp, lowerScore=2*lo/den, upperScore=2*hi/den, previous=before)
                print(key, name, mode, trial, flush=True)
            results[key][name] = table
    if spec != signature() or runtime.pin(base/"O06S-report.json") != O06:
        raise ValueError("Mã hoặc bằng chứng đã thay đổi")
    print(runtime.write(out, dict(config=spec, sample=sample, oracle=True, release=False, results=results)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("a01", type=Path)
    p.add_argument("base", type=Path)
    p.add_argument("out", type=Path)
    p.add_argument("--sample", action="store_true")
    run(**vars(p.parse_args()))
