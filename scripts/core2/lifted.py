"""K07. Giữ nguyên các quan sát, tối ưu lại chỉ mã đường đi đã niêm phong."""
import argparse
from dataclasses import asdict
from pathlib import Path
from time import perf_counter

from . import rank_input as data, intervals, edge_model, source, runtime
from packages.core2 import lifted, edits as edge_log
from scripts.g04_history_latency import peak_bytes

INPUT = {
    "duel": ("G01R", "f8cc8ef91b85deb084625aef0071458371de8d7b338dc59a59709a0381211430", "joint"),
    "sparse": ("K03R", "e6b15c46b9e95dea511994dbd5f0fb9c98f305e149d092ed8a5530465d70370e", "time"),
    "signed": ("K04R-b", "06fbd25ebeb36bffab253a5c4ed886ec7dc822a0dd1e218ceef1652b555d88d5", "signed_time"),
}
SPECS = {"control": (), "adjacent": (), "lifted": (), "peer_duel": ("duel",), "peer_split": ("sparse",),
         "consensus": tuple(INPUT), "reverse": tuple(INPUT)}


def config(allow_cut=False):
    return dict(algorithm="core2", oracle=False, release=False, trace=source.TRACE, driver=runtime.pin(Path(__file__)),
                sourcePin=data.PARENT, primary=data.ARM, peers={n: list(v) for n, v in INPUT.items()},
                dependencies=data.config(), code=runtime.pin(Path(lifted.__file__)), solver=asdict(lifted.Config(allow_cut=allow_cut)),
                edgeAudit=runtime.pin(Path(edge_log.__file__)),
                modes={k: dict(online=k == "control", peers=list(v), onlyAdjacent=k == "adjacent",
                               reverse=k == "reverse", wholeSession=k != "control") for k, v in SPECS.items()})


def inputs(base, parent):
    extra = {}
    for name, (folder, pin, arm) in INPUT.items():
        record = runtime.verify(base/folder/"seal.json", pin)
        cfg = record["config"]
        if (cfg.get("oracle") or cfg["release"] is not False or cfg["trace"] != source.TRACE
                or set(record["index"]) != set(parent)):
            raise ValueError("Sai nhánh phụ hoặc dấu vết")
        extra[name] = {}
        for k, info in record["index"].items():
            if info["meta"] != parent[k]["meta"] or info["input"] != parent[k]["input"]:
                raise ValueError("Khác phiên hoặc phạm vi")
            if name == "sparse" and info["trainedOn"] != edge_model.fold(k):
                raise ValueError("Học trên recording đích")
            if name == "signed" and cfg["upstream"] != INPUT["sparse"][1]:
                raise ValueError("Không phải mô hình cùng giao thức")
            spec = info["files"][arm]
            path = base/folder/k/(arm+".json")
            if runtime.pin(path) != spec["prediction"]:
                raise ValueError("Sai quan sát nhánh phụ")
            extra[name][k] = path, spec["prediction"]
    return extra


def save(parent, folder, mode, original, rows, edits, stats, ref, hz, solver):
    intervals.immutable(original, rows)
    stamp = runtime.write(folder/(mode+".json"), rows)
    if mode == "control" and stamp != ref["prediction"]:
        raise ValueError("Lệch đối chứng")
    changes = intervals.intervals.transitions(original, rows)
    if any(not 0 < e["right"]-e["left"] <= 3*hz for e in changes):
        raise ValueError("Sai khoảng nối")
    intervals.evidence_copy(parent/(data.ARM+".jsonl.gz"), folder/(mode+".jsonl.gz"), ref["evidence"])
    delta = edge_log.delta(original, rows, hz, solver)
    if sum(e["parentChanged"] for e in delta["added"]) != len(changes):
        raise ValueError("Bỏ sót thay đổi biên cha")
    return dict(prediction=stamp, evidence=ref["evidence"], edits=runtime.write(folder/(mode+"-changes.json"), changes),
                transitions=runtime.write(folder/(mode+"-transitions.json"), delta),
                decisions=runtime.write(folder/(mode+"-moves.json"), edits),
                counts=dict(stats, kept=ref["counts"]["kept"], joins=len(changes),
                            added=len(delta["added"]), removed=len(delta["removed"])))


def run(a01, out, base, allow_cut=False):
    parent = base/"G02R"
    index = data.check(a01, parent)
    extras = inputs(base, index)
    cfg = config(allow_cut)
    solver = lifted.Config(**cfg["solver"])
    results, timings = {}, {}
    out.mkdir(exist_ok=False)
    for key in source.RECORDS:
        entry = index[key]
        meta = entry["meta"]
        folder = out/key
        folder.mkdir()
        before = perf_counter()
        original, whole = data.series(a01, parent, key, entry)
        peers = {k: runtime.verify(*by_session[key]) for k, by_session in extras.items()}
        table, times = {}, dict(load=perf_counter()-before, elapsed={})
        for mode, spec in cfg["modes"].items():
            t = perf_counter()
            if mode == "control":
                rows, edits, stats = original, [], {}
            else:
                rows, edits, stats = lifted.refine(original, whole, [peers[k] for k in spec["peers"]], meta["fps"],
                                                    adjacent=spec["onlyAdjacent"], reverse_first=spec["reverse"],
                                                    cfg=solver)
            times["elapsed"][mode] = perf_counter()-t
            table[mode] = save(parent/key, folder, mode, original, rows, edits, stats, entry["files"][data.ARM],
                               meta["fps"], solver)
            print(key, mode, stats.get("moves"), table[mode]["counts"]["joins"],
                  stats.get("issued"), round(times["elapsed"][mode], 3), flush=True)
        results[key] = dict(input=entry["input"], meta=meta, files=table)
        timings[key] = times
    if index != data.check(a01, parent) or cfg != config(allow_cut) or extras != inputs(base, index):
        raise ValueError("Đổi nguồn trong khi tối ưu")
    runtime.write(out/"timing.json", dict(peakBytes=peak_bytes(), results=timings))
    print(runtime.write(out/"seal.json", dict(config=cfg, index=results)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for arg in ("a01", "out", "base"):
        p.add_argument(arg, type=Path)
    p.add_argument("--allow-cut", action="store_true", help="K09, cho phép cắt biên cũ vi phạm")
    run(**vars(p.parse_args()))
