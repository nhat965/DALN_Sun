"""K05. Đối chứng gán lại mã bằng liên kết đoạn trên các bản dự đoán cùng nguồn."""
import argparse
from dataclasses import asdict
import gzip
import json
from pathlib import Path
import shutil
from time import perf_counter

from scripts.core2 import runtime, source
runtime.bootstrap()
from packages.core2 import intervals, trajectory, offline
from scripts.g04_history_latency import peak_bytes

MODES = ("control", "whole", "seconds", "stable")


PARENTS = {
    "fea6879d64fea8737de20c27c19f29e9a849ba28beb297be12dd83caddc67179": "joint_causal",
    "c25c889247196bd689bf2cb748c0b759e27bb614f8a7d1d827d238b83b291d3b": "time",
    "b889b63e68ea8233bd3105dc01613716d1be9e441294f74d0617fdc0dd5d6f85": "signed_time",
}


def settings(pin, arm):
    if pin not in PARENTS or PARENTS[pin] != arm:
        raise ValueError("Sai cặp nhánh và bản niêm phong K05")
    return dict(algorithm="core2", trace=source.TRACE, release=False, sourcePin=pin, variant=arm,
                config=asdict(trajectory.Config()), driver=runtime.pin(Path(__file__)),
                code={m.__name__: runtime.pin(Path(m.__file__)) for m in (intervals, trajectory, offline, source, runtime)},
                modes={m: dict(online=m == "control", wholeSession=m != "control") for m in MODES})


def history(path, meta):
    """Chỉ dùng thời điểm bắt đầu đoạn, không dùng nhóm Duel hoặc nhãn."""
    result, prior = [], {}
    with gzip.open(path, "rt", encoding="utf8") as stream:
        for t, line in zip(range(meta["stop"]-meta["start"]), stream, strict=True):
            row = json.loads(line)
            if row["t"] != t or row["frame"] != meta["start"]+t:
                raise ValueError("Lệch khung")
            starts = {}
            for cam, packet in row["detector"].items():
                for local, (_, reactivated) in source.links(packet).items():
                    token = int(cam), local
                    starts[token] = t if reactivated else prior.get(token, t)
            if set(starts) != {(p["camera"], p["local"]) for p in row["observations"]}:
                raise ValueError("Mất khóa bắt đầu đoạn")
            result.append(starts)
            prior = starts
    return result


def evidence_copy(path, target, sha):
    with path.open("rb") as reader, target.open("xb") as sink:
        shutil.copyfileobj(reader, sink)
    if runtime.pin(target) != sha:
        raise ValueError("Bằng chứng nguồn bị thay")


def immutable(original, candidate):
    for a, b in zip(original, candidate, strict=True):
        if len(b) != len({p["id"] for p in b}):
            raise ValueError("Trùng mã")
        for x, y in zip(a, b, strict=True):
            if dict(x, id=y["id"]) != y:
                raise ValueError("Thay đổi trường ngoài ID")


def run(a01, out, parent, pin, arm):
    cfg = settings(pin, arm)
    inputs = source.index(a01)
    seal = runtime.verify(parent/"seal.json", pin)
    spec = seal["config"]
    if (spec.get("oracle") or spec["algorithm"] != "core2" or spec["release"] is not False
            or spec["trace"] != source.TRACE or not arm.replace("_", "").isalnum()
            or spec["modes"][arm].get("online") is not True or spec["modes"][arm].get("upstreamLookahead")
            or set(seal["index"]) != set(inputs)):
        raise ValueError("Sai đầu vào hoặc nguồn ngoài giao thức")
    out.mkdir(exist_ok=False)
    results, times = {}, {}
    for key, entry in inputs.items():
        folder = out/key
        folder.mkdir()
        info = seal["index"][key]
        if info["input"] != entry["trace"] or info["meta"] != entry["meta"]:
            raise ValueError("Lệch phiên")
        files, meta = info["files"][arm], entry["meta"]
        original = runtime.verify(parent/key/(arm+".json"), files["prediction"])
        data = history(a01/key/"source.jsonl.gz", meta)
        table = {}
        times[key] = {}
        for mode in MODES:
            clock = perf_counter()
            if mode == "control":
                rows, edits, stats = original, [], {}
            else:
                rows, edits, stats = intervals.refine(original, data, meta["fps"], mode)
            times[key][mode] = perf_counter()-clock
            immutable(original, rows)
            stamp = runtime.write(folder/(mode+".json"), rows)
            if mode == "control" and stamp != files["prediction"]:
                raise ValueError("Sai đối chứng")
            evidence_copy(parent/key/(arm+".jsonl.gz"), folder/(mode+".jsonl.gz"), files["evidence"])
            table[mode] = dict(prediction=stamp, evidence=files["evidence"], edits=runtime.write(
                folder/(mode+"-bridges.json"), edits), counts=dict(stats, kept=files["counts"]["kept"]))
            print(key, mode, stats, flush=True)
        results[key] = dict(input=entry["trace"], meta=meta, files=table)
    if source.index(a01) != inputs or runtime.pin(parent/"seal.json") != pin or settings(pin, arm) != cfg:
        raise ValueError("Thay đổi mã hoặc dữ liệu")
    runtime.write(out/"timing.json", dict(results=times, peakBytes=peak_bytes()))
    print(runtime.write(out/"seal.json", dict(config=cfg, index=results)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("a01", type=Path)
    p.add_argument("out", type=Path)
    p.add_argument("parent", type=Path)
    p.add_argument("pin")
    p.add_argument("arm")
    args = p.parse_args()
    run(args.a01, args.out, args.parent, args.pin, args.arm)
