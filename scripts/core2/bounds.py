"""O06. Khép cận trên cùng dữ liệu đã ghép sàn của O05."""
import argparse
from pathlib import Path

from scripts.core2 import ceilings, intervals, score, runtime, priced_paths, path_oracle

O05 = "67638a0b718e18dd16066ee8751a77597628e51c25013d59601e5fea629229a5"


def signature():
    modules = (ceilings, intervals, intervals.intervals, path_oracle, priced_paths, priced_paths.optimizer)
    return dict(scorer=score.settings(), dependency=O05, driver=runtime.pin(Path(__file__)),
                code={m.__name__: runtime.pin(Path(m.__file__)) for m in modules})


def run(a01, base, out):
    old = runtime.verify(base/"O05S-report.json", O05)
    cfg = signature()
    if old["scorer"] != cfg["scorer"] or old["oracle"] is not True or old["release"] is not False:
        raise ValueError("Khác phép chấm hoặc sai nghiên cứu")
    runs = {name: score.validate(a01, base/name, pin, "core2")[0] for name, pin in old["runs"]}
    results = {}
    for key in score.source.RECORDS:
        meta, truth, _, _ = score.metric.cohort(key)
        history = intervals.history(a01/key/"source.jsonl.gz", meta)
        actors = {k: i for i, k in enumerate(sorted({p["id"] for f in truth for p in f}))}
        results[key] = {}
        for name, spec in runs.items():
            item = spec["index"][key]
            if item["meta"] != meta:
                raise ValueError("Lệch phiên")
            ref = item["files"]["control"]
            rows = runtime.verify(base/name/key/"control.json", ref["prediction"])
            den = sum(map(len, truth))+sum(map(len, rows))
            hits = [score.metric.audit.matches(f, target, t)
                    for t, (f, target) in enumerate(zip(rows, truth, strict=True))]
            table = {}
            for mode in ("whole", "seconds", "expanded"):
                before = old["results"][key][name]["bounds"][mode]
                values, arcs, tp, stamp = ceilings.problem(rows, history, meta["fps"], actors, hits, mode)
                ceilings.require_same(before, stamp)
                if (tp, den, len(values[0]), len(arcs)) != tuple(before[k] for k in ("tp", "total", "parts", "arcs")):
                    raise ValueError("Sai đồ thị hoặc mẫu số")
                trial = priced_paths.solve(values, arcs, budget=0 if before["exact"] else 96)
                lo, hi = max(trial["lower"], before["lower"]), min(trial["upper"], before["upper"])
                if not 0 <= lo <= hi <= tp or before["relaxed"] != trial["relaxed"]:
                    raise ValueError("Cận mâu thuẫn với O05")
                table[mode] = dict(graph=stamp, lower=lo, upper=hi, exact=hi == lo, lowerScore=2*lo/den,
                                   upperScore=2*hi/den, previous=before, trial=trial)
                print(key, name, mode, lo, hi, trial["columns"], trial["steps"], flush=True)
            results[key][name] = table
    if cfg != signature() or runtime.pin(base/"O05S-report.json") != O05:
        raise ValueError("Mã hoặc bằng chứng đã thay đổi")
    print(runtime.write(out, dict(config=cfg, oracle=True, release=False, results=results)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("a01", type=Path)
    p.add_argument("base", type=Path)
    p.add_argument("out", type=Path)
    run(**vars(p.parse_args()))
