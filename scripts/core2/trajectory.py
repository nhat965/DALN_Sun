"""K02 · Đối chiếu các bước tối ưu ngoại tuyến trên cùng điểm đầu vào đã khóa."""
import argparse
from dataclasses import asdict
from pathlib import Path
from time import perf_counter
import shutil

from scripts.core2 import legacy, runtime, source, manager, retail_geometry
from packages.core2 import trajectory as traj, graph, observations, geometry, offline
from scripts.g04_history_latency import peak_bytes


ARMS = ("adjacent", "spatial", "sources", "direction", "symmetric")


def settings(parent, variant):
    code = (legacy, runtime, source, manager, retail_geometry, graph, observations, geometry, offline, traj)
    return dict(algorithm="core2", trace=source.TRACE, sourcePin=parent, release=False,
                modes={k: dict(online=False, parent=variant, wholeSession=True) for k in ARMS},
                code={m.__name__: runtime.pin(Path(m.__file__)) for m in code},
                driver=runtime.pin(Path(__file__)), legacy=legacy.config(), config=asdict(traj.Config()))


def sequence(folder, key, entry, path, files, calibration, variant):
    scope, cameras = source.profile(key, entry, *calibration)
    incoming = source.stream(folder, key, entry, scope, cameras)
    groups = manager.evidence_stream(path, files["evidence"])
    seq = []
    count = 0
    for t, ((data, _), evidence) in enumerate(zip(incoming, groups, strict=True), scope.first_frame):
        live = manager.restore(data, evidence, robust=variant in manager.ROBUST)
        count += sum(len(g.members) for g in live)
        seq.append(traj.anchors(scope, t, live))
    if count != files["counts"]["kept"]:
        raise ValueError("Thiếu nguồn đầu vào")
    return scope, seq, count


def run(folder, parent, pin, variant, out, keys):
    index = source.index(folder)
    seal = runtime.verify(parent/"seal.json", pin)
    spec = seal["config"]
    if (spec["algorithm"] != "graph_duel" or spec.get("oracle") or spec["release"] is not False
            or spec["trace"] != source.TRACE or variant not in manager.PARENTS or variant not in spec["modes"]
            or not keys or len(keys) != len(set(keys)) or not set(keys) <= source.RECORDS.keys()):
        raise ValueError("Sai luồng")
    config = settings(pin, variant)
    out.mkdir(parents=True, exist_ok=False)
    results, timing = {}, {}
    with legacy.protected():
        _, pins, cal = legacy.engine.m.read_source()
        for key in keys:
            start = perf_counter()
            item, entry = seal["index"][key], index[key]
            if item["input"] != entry["trace"] or item["meta"] != entry["meta"]:
                raise ValueError("Sai phiên")
            path, files = parent/key/(variant+".jsonl.gz"), item["files"][variant]
            scope, seq, count = sequence(folder, key, entry, path, files, (cal, pins["calibration"].sha256), variant)
            sub = out/key
            sub.mkdir()
            modes = {}
            timing[key] = dict(inputSeconds=perf_counter()-start)
            start = perf_counter()
            for name, rows, stats in traj.refine(seq, scope):
                timing[key][name] = perf_counter()-start
                for row in rows:
                    legacy.trace.run.model.check_frame(row)
                target = sub/(name+".jsonl.gz")
                with path.open("rb") as read, target.open("xb") as write:
                    shutil.copyfileobj(read, write)
                stamp = runtime.pin(target)
                if stamp != files["evidence"]:
                    raise ValueError("Thay nhóm")
                modes[name] = dict(prediction=runtime.write(sub/(name+".json"), rows),
                                   evidence=stamp, counts=dict(stats, kept=count))
                print(key, name, stats, flush=True)
                start = perf_counter()
            if tuple(modes) != ARMS:
                raise ValueError("Thiếu nhánh")
            results[key] = dict(meta=entry["meta"], input=entry["trace"], files=modes)
    if source.index(folder) != index or config != settings(pin, variant) or runtime.pin(parent/"seal.json") != pin:
        raise ValueError("Mã hoặc dữ liệu đã thay")
    runtime.write(out/"timing.json", dict(results=timing, peakBytes=peak_bytes()))
    print(runtime.write(out/"seal.json", dict(config=config, index=results)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("a01", type=Path)
    p.add_argument("out", type=Path)
    p.add_argument("parent", type=Path)
    p.add_argument("pin")
    p.add_argument("--variant", choices=manager.PARENTS, default="joint")
    p.add_argument("--keys", nargs="+", choices=source.RECORDS, default=tuple(source.RECORDS))
    args = p.parse_args()
    run(args.a01, args.parent, args.pin, args.variant, args.out, args.keys)
