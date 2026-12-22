"""K06. Phát lại điểm đoạn đã học trên recording khác, không nhập bộ chấm."""
import argparse
from pathlib import Path
from time import perf_counter

from . import rank_input as data, runtime, intervals, edge_model, source
from packages.core2 import ranking
from scripts.g04_history_latency import peak_bytes


FITS = {"retail0-c": ("K06-fitA", "4dfc53b7da05438f44f3fabc6b892065c512d7c0fdcc1a77524f0bfe13cc67b2"),
        "64am-retail_1": ("K06-fitB", "ae889fb5abec156e650c472ad3840f04f0a2040b11ccbe865efaf310b0bf4a74")}
CONTRACT = "d558046089ad4b44ff2e4358af01f2ab24d103cfbc14b0a5e349ef7f04309552"


def modes(phases):
    specs = {"control": dict(online=True, model=None, shift=0)}
    arms = ({f"rank_{j:02d}": ("rank", j) for j in range(15)} if phases
            else {m: (m, 0) for m in ranking.MODES})
    specs.update({key: dict(online=False, wholeSession=True, model=mode, shift=shift)
                  for key, (mode, shift) in arms.items()})
    return specs


def config(phases):
    return dict(algorithm="core2", release=False, trace=source.TRACE, driver=runtime.pin(Path(__file__)),
                features=data.config(), fit={k: v for k, (_, v) in FITS.items()}, modelConfig=CONTRACT,
                modes=modes(phases), oracle=False)


def read_models(base, index, target):
    name = edge_model.fold(target)
    folder, pin = FITS[name]
    spec = runtime.verify(base/folder/"fit.json", pin)
    if (spec["train"] != name or spec["recording"] != edge_model.recording(name)
            or spec["source"] != index[name]["input"]
            or spec["prediction"] != index[name]["files"][data.ARM]["prediction"]
            or runtime.digest(spec["config"]) != CONTRACT or spec["config"]["features"] != data.config()
            or spec["release"] is not False or spec["oracle"] is not False
            or set(spec["models"]) != set(ranking.MODES)):
        raise ValueError("Sai nguồn mô hình, miền hoặc điều kiện huấn luyện")
    return {k: ranking.Model(k, r["intercept"], tuple(r["weights"])) for k, r in spec["models"].items()}


def run(a01, out, parent, base, phases):
    index = data.check(a01, parent)
    cfg = config(phases)
    models = {k: read_models(base, index, k) for k in source.RECORDS}
    results, timings = {}, {}
    out.mkdir(exist_ok=False)
    for key in source.RECORDS:
        entry = index[key]
        ref = entry["files"][data.ARM]
        meta = entry["meta"]
        folder = out/key
        folder.mkdir()
        before = perf_counter()
        original, whole = data.series(a01, parent, key, entry)
        table, times = {}, dict(load=perf_counter()-before, elapsed={})
        for label, spec in cfg["modes"].items():
            t = perf_counter()
            mode = spec["model"]
            if not mode:
                rows, edits, stats, votes = original, [], {}, []
            else:
                parts = ranking.split(whole, meta["fps"], spec["shift"])
                edges = ranking.candidates(parts, meta["fps"])
                rows, edits, stats, votes = ranking.predict(original, parts, edges, models[key][mode])
            times["elapsed"][label] = perf_counter()-t
            intervals.immutable(original, rows)
            stamp = runtime.write(folder/(label+".json"), rows)
            if not mode and stamp != ref["prediction"]:
                raise ValueError("Sai đối chứng G02R")
            intervals.evidence_copy(parent/key/(data.ARM+".jsonl.gz"), folder/(label+".jsonl.gz"), ref["evidence"])
            table[label] = dict(prediction=stamp, evidence=ref["evidence"], counts=dict(stats, kept=ref["counts"]["kept"]),
                                edits=runtime.write(folder/(label+"-changes.json"), edits),
                                decisions=runtime.write(folder/(label+"-choices.json"), votes))
            print(key, label, stats.get("joins"), stats.get("new"), stats.get("candidates"), flush=True)
        results[key] = dict(input=entry["input"], meta=meta, trainedOn=edge_model.fold(key), files=table)
        timings[key] = times
    if (index != data.check(a01, parent) or cfg != config(phases)
            or any(read_models(base, index, k) != models[k] for k in source.RECORDS)):
        raise ValueError("Thay đổi dữ liệu, chính sách hoặc mô hình")
    runtime.write(out/"timing.json", dict(peakBytes=peak_bytes(), results=timings))
    print(runtime.write(out/"seal.json", dict(config=cfg, index=results)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("a01", type=Path)
    p.add_argument("out", type=Path)
    p.add_argument("parent", type=Path)
    p.add_argument("base", type=Path)
    p.add_argument("--phases", action="store_true")
    run(**vars(p.parse_args()))
