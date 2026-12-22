"""K10. Phục hồi có điều kiện từ phân hoạch và nguồn K01R. Không nhận dữ liệu tham chiếu."""
import argparse
from dataclasses import asdict
import json
from pathlib import Path
from time import perf_counter

from . import evidence, intervals, runtime, source
from packages.core2 import rescue
from scripts.g04_history_latency import peak_bytes
from scripts import phase2_trace as trace

PARENT = "f77c33b75e706f9523d67aefe45be15a5d50d5a9d22935bbe66e9c2100c4932f"


def config():
    return dict(algorithm="core2", oracle=False, release=False, trace=source.TRACE, driver=runtime.pin(Path(__file__)),
                sourcePin=PARENT, primary="control", sourceRun="K01R", solver=asdict(rescue.Config()),
                code={m.__name__: runtime.pin(Path(m.__file__)) for m in
                      (rescue, source, intervals, runtime, evidence, trace)},
                evidenceVersion="3-SUPPORT+TEMPORAL",
                modes={m: dict(online=m == "control", wholeSession=m != "control", history=m != "control",
                               isolate=m in ("isolated", "blend"), blend=m == "blend") for m in rescue.MODES})


def locked(a01, root):
    seal = runtime.verify(root/"seal.json", PARENT)
    cfg = seal["config"]
    orig = source.index(a01)
    if (cfg["release"] is not False or cfg.get("oracle") or not cfg["modes"]["control"]["online"]
            or cfg["trace"] != source.TRACE or seal["index"].keys() != orig.keys()):
        raise ValueError("Sai dự đoán đầu vào")
    for k, v in seal["index"].items():
        if v["meta"] != orig[k]["meta"] or v["input"] != orig[k]["trace"]:
            raise ValueError("Lệch nguồn hoặc camera")
    return seal["index"]


def replay(a01, root, item, k, out):
    folder = out/k
    folder.mkdir()
    ref = item["files"]["control"]
    t = perf_counter()
    rows = runtime.verify(root/k/"control.json", ref["prediction"])
    log = root/k/"control.jsonl.gz"
    groups = list(evidence.records(evidence.frozen(log, ref["evidence"])))
    starts = intervals.history(a01/k/"source.jsonl.gz", item["meta"])
    load = perf_counter()-t
    t = perf_counter()
    candidates, count = rescue.candidates(rows, groups, starts, item["meta"]["fps"])
    times = dict(load=load, proposals=perf_counter()-t, elapsed={})
    result = {}
    for name in rescue.MODES:
        t = perf_counter()
        frames, raw, edits = rescue.apply(rows, groups, candidates, name)
        times["elapsed"][name] = perf_counter()-t + (0. if name == "control" else times["proposals"])
        kept = 0
        for old, frame in zip(rows, frames, strict=True):
            if old != frame[:len(old)]:
                raise ValueError("Đã thay điểm giữ lại")
            kept += len(trace.run.model.check_frame(frame))
        if kept != ref["counts"]["kept"] + sum(len(frames[r["tick"]][r["slot"]]["sources"]) for r in edits):
            raise ValueError("Thất thoát nguồn")
        pred = runtime.write(folder/(name+".json"), frames)
        decision = runtime.write(folder/(name+"-recoveries.json"), edits)
        dst = folder/(name+".jsonl.gz")
        if name == "control":
            if pred != ref["prediction"] or edits or raw != groups:
                raise ValueError("Tắt không đồng nhất")
            intervals.evidence_copy(log, dst, ref["evidence"])
        else:
            with trace.output_trace(dst) as stream:
                for step in raw:
                    stream.write(json.dumps(step, separators=(",", ":"), allow_nan=False)+"\n")
        stats = dict(count, recovered=len(edits), kept=kept)
        result[name] = dict(prediction=pred, evidence=runtime.pin(dst), recoveries=decision, counts=stats)
        print(k, name, kept, len(edits), count if name == "control" else "", flush=True)
    return dict(meta=item["meta"], input=item["input"], files=result), times


def run(a01, out, parent):
    index = locked(a01, parent)
    cfg = config()
    results, timings = {}, {}
    out.mkdir(exist_ok=False)
    for k, item in index.items():
        results[k], timings[k] = replay(a01, parent, item, k, out)
    if index != locked(a01, parent) or cfg != config():
        raise ValueError("Đổi tập đầu vào")
    runtime.write(out/"timing.json", dict(peakBytes=peak_bytes(), results=timings))
    print(runtime.write(out/"seal.json", dict(config=cfg, index=results)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for arg in ("a01", "out", "parent"):
        p.add_argument(arg, type=Path)
    run(**vars(p.parse_args()))
