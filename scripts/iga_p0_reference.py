"""Rescore frozen Retail0 predictions. No detector, model update or baseline writes."""
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path[:0] = [str(ROOT / ".tools" / x) for x in ("ss-cu121", "ss-box-test")]


def main():
    from scripts.core30_score import OUT, r, read, sha, check, audit
    r.torch.set_num_threads(1)
    base = ROOT / "reports/generated"
    active = read(ROOT / "configs/research/core-ai-active.json")
    old = read(OUT / "results.json")
    seal = read(OUT / "seal.json", old["seal"])
    check(sha(ROOT / active["evidence"]) == active["evidenceSHA256"], "active evidence")
    inputs = {"warm": (base / "core10-recheck/retail.json", active["prediction"])}
    for name in ("A", "C"):
        inputs[name] = (base / f"abcd/mmp-{name}-world.json", seal["inputs"][name])
    for name in ("E07", "E09"):
        inputs[name] = (OUT / f"{name}.json", seal["runs"][name]["sha"])
    data = {k: read(*v) for k, v in inputs.items()}
    truth = r.ft.references(r.ft.r.context(), "development")
    check(sum(map(len, truth)) == 8526, "reference count")
    results = {}
    for k, doc in data.items():
        rows = doc["frames"]
        check(doc["start"] == 1600 and len(rows) == len(truth) == 1218, "window")
        metrics = r.ev.e.metrics(truth, rows)
        ids = audit(rows, truth)
        if k != "warm":
            saved = old["results"][k]
            check(metrics == saved["metrics"] and ids == saved["identity"], k)
        m = metrics["matching"]["0.5"]
        check(m["switches"] + m["changesAfterGap"] == len(ids["events"]), "switches")
        results[k] = dict(inputSHA256=inputs[k][1], spatial=m, identity=ids)
        print(k, m["idf1"], m["tp"], m["switches"], m["changesAfterGap"], ids["minorityRows"])
    path = base / "iga-p0/reference.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    raw = json.dumps(results, indent=2, sort_keys=True, allow_nan=False).encode()
    if not path.exists():
        with path.open("xb") as f:
            f.write(raw)
    check(path.read_bytes() == raw, "output drift")


if __name__ == "__main__":
    main()
