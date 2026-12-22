"""K08. Đối chiếu tối ưu hậu tố trên nhiều phân hoạch đã niêm phong."""
import argparse
from dataclasses import asdict
from pathlib import Path
from time import perf_counter

from . import lifted as trial, intervals, edge_model, runtime, source
from packages.core2 import lifted
from scripts.g04_history_latency import peak_bytes

SOURCES = {
    "original": ("G02R", trial.data.PARENT, "original_causal"),
    "split": ("K01R", "f77c33b75e706f9523d67aefe45be15a5d50d5a9d22935bbe66e9c2100c4932f", "split"),
    "time": trial.INPUT["sparse"],
    "rivals": (*trial.INPUT["sparse"][:2], "rivals"),
    "signed": trial.INPUT["signed"],
}
BRANCHES = ("control", "lifted", "peer_duel")


def config(profile):
    prefix, pin, arm = SOURCES[profile]
    deps = (trial, source, runtime, intervals, intervals.intervals, edge_model)
    return dict(algorithm="core2", oracle=False, release=False, trace=source.TRACE, driver=runtime.pin(Path(__file__)),
                sourcePin=pin, primary=arm, folder=prefix, peer=list(trial.INPUT["duel"]), profile=profile,
                dependencies={m.__name__: runtime.pin(Path(m.__file__)) for m in deps},
                code=runtime.pin(Path(lifted.__file__)), solver=asdict(lifted.Config()),
                modes={m: dict(online=m == "control", peers=["duel"] if m == "peer_duel" else [],
                               wholeSession=m != "control") for m in BRANCHES})


def parent(a01, base, profile):
    folder, pin, arm = SOURCES[profile]
    data = runtime.verify(base/folder/"seal.json", pin)
    cfg = data["config"]
    items = source.index(a01)
    if (cfg.get("oracle") or cfg["release"] is not False or cfg["trace"] != source.TRACE
            or cfg["algorithm"] != "core2" or not cfg["modes"][arm]["online"]
            or cfg["modes"][arm].get("upstreamLookahead") or set(data["index"]) != set(items)):
        raise ValueError("Đầu vào không phải bản dự đoán trực tuyến cùng giao thức")
    if profile == "signed" and cfg["upstream"] != SOURCES["time"][1]:
        raise ValueError("Sai phiên bản điểm cạnh")
    for key, entry in data["index"].items():
        if entry["meta"] != items[key]["meta"] or entry["input"] != items[key]["trace"]:
            raise ValueError("Sai metadata phiên")
        if profile in ("time", "rivals") and entry["trainedOn"] != edge_model.fold(key):
            raise ValueError("Nhánh học trên recording đích")
        info = entry["files"][arm]
        src = base/folder/key
        if (runtime.pin(src/(arm+".json")) != info["prediction"]
                or runtime.pin(src/(arm+".jsonl.gz")) != info["evidence"]):
            raise ValueError("Đổi phân hoạch nguồn")
    return data["index"]


def check_rows(rows, n):
    if len(rows) != n:
        raise ValueError("Lệch số khung")
    for frame in rows:
        lifted.owners(frame)


def save(src, folder, mode, original, rows, edits, stats, ref, hz):
    intervals.immutable(original, rows)
    stamp = runtime.write(folder/(mode+".json"), rows)
    if mode == "control" and stamp != ref["prediction"]:
        raise ValueError("Lệch đối chứng")
    changes = intervals.intervals.transitions(original, rows)
    if any(not 0 < e["right"]-e["left"] <= 3*hz for e in changes):
        raise ValueError("Sai khoảng nối")
    intervals.evidence_copy(src, folder/(mode+".jsonl.gz"), ref["evidence"])
    return dict(prediction=stamp, evidence=ref["evidence"], edits=runtime.write(folder/(mode+"-changes.json"), changes),
                decisions=runtime.write(folder/(mode+"-moves.json"), edits),
                counts=dict(stats, kept=ref["counts"]["kept"], joins=len(changes)))


def run(a01, out, base, profile):
    cfg = config(profile)
    parent_index = parent(a01, base, profile)
    # Xác minh các lần chạy K03R, K04R-b và G01R đồng bộ với đầu vào.
    peers = trial.inputs(base, parent_index)
    arm = cfg["primary"]
    results, timings = {}, {}
    out.mkdir(exist_ok=False)
    for key in source.RECORDS:
        entry = parent_index[key]
        meta, ref = entry["meta"], entry["files"][arm]
        folder = out/key
        folder.mkdir()
        start = perf_counter()
        src = base/cfg["folder"]/key
        original = runtime.verify(src/(arm+".json"), ref["prediction"])
        hints = runtime.verify(*peers["duel"][key])
        for rows in (original, hints):
            check_rows(rows, meta["stop"]-meta["start"])
        history = intervals.history(a01/key/"source.jsonl.gz", meta)
        whole = intervals.intervals.collect(original, history, meta["fps"], whole=True)
        table, times = {}, dict(load=perf_counter()-start, elapsed={})
        for mode in BRANCHES:
            start = perf_counter()
            if mode == "control":
                rows, edits, stats = original, [], {}
            else:
                rows, edits, stats = lifted.refine(original, whole, [hints] if mode == "peer_duel" else [],
                                                    meta["fps"])
            times["elapsed"][mode] = perf_counter()-start
            table[mode] = save(src/(arm+".jsonl.gz"), folder, mode, original, rows, edits, stats, ref, meta["fps"])
            print(key, mode, table[mode]["counts"]["joins"], stats.get("issued"),
                  round(times["elapsed"][mode], 3), flush=True)
        results[key] = dict(input=entry["input"], meta=meta, files=table)
        timings[key] = times
    if cfg != config(profile) or parent_index != parent(a01, base, profile) or peers != trial.inputs(base, parent_index):
        raise ValueError("Thay đổi dữ liệu khi chạy")
    runtime.write(out/"timing.json", dict(peakBytes=peak_bytes(), results=timings))
    print(runtime.write(out/"seal.json", dict(config=cfg, index=results)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for arg in ("a01", "out", "base"):
        p.add_argument(arg, type=Path)
    p.add_argument("profile", choices=SOURCES)
    run(**vars(p.parse_args()))
