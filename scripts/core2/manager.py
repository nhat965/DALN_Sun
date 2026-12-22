"""G02 · Cố định bằng chứng nhóm đã niêm phong, không đọc mã Duel, đo bộ quản lý mới."""
import argparse
from collections import Counter
from dataclasses import asdict
import gzip
import json
from pathlib import Path
from time import perf_counter

from scripts.core2 import runtime, source, legacy, retail_geometry
from packages.core2 import identity, offline, graph, observations, geometry, tracklets
from scripts.g04_history_latency import peak_bytes, summarize


VIEWS = ("raw", "causal", "smooth", "stitch", "refined")


DELAYED = {"buffer", "rival", "witness"}
ROBUST = DELAYED | {"joint", "robust"}
PARENTS = ("original", "robust", "joint", "motion", "uncertain", "clique", "buffer", "rival", "witness")


def config(parent_pin, variants):
    if not variants or not set(variants) <= set(PARENTS):
        raise ValueError("Nhánh cha chưa được kiểm định tính nhân quả")
    modules = (runtime, source, identity, offline, graph, observations, geometry, retail_geometry, tracklets)
    modes = {k+"_"+arm: dict(parent=k, output=arm, upstreamLookahead=k in DELAYED,
                             online=k not in DELAYED and arm in ("raw", "causal"))
             for k in variants for arm in VIEWS}
    return dict(algorithm="core2", code={m.__name__: runtime.pin(Path(m.__file__)) for m in modules},
                driver=runtime.pin(Path(__file__)), sourcePin=parent_pin, release=False, trace=source.TRACE,
                parent="graph_duel", legacy=legacy.config(), identity=asdict(identity.IdentityConfig()),
                noise=asdict(source.Noise()), modes=modes)


def events(rows):
    return [dict(id=d.gid, action=d.action, status=d.status, margin=d.margin, rivals=d.alternatives,
                 spread=d.group.spread, covariance=asdict(d.group.covariance), filtered=d.filtered)
            for d in rows]


def restore(data, evidence, *, robust=False):
    lookup = {o.sample.token: o for o in data}
    groups, deferred = [], [(o, "outside") for o in data if o.sample.xy is None]
    for x, y, tokens, logit in evidence:
        members = [lookup[tuple(z)] for z in tokens]
        if logit >= 0:
            g = graph.fuse(members, robust=robust, center=None if robust else (x, y))
            if g.xy != (x, y):
                raise ValueError("Tâm từ dữ liệu gốc không trùng Fusion đã niêm phong")
            groups.append(g)
        else:
            deferred.extend((o, "support") for o in members)
    observations.partition(data, [g.members for g in groups], deferred)
    return groups


def evidence_stream(path, sha):
    if runtime.pin(path) != sha:
        raise ValueError("Sai đầu vào nhóm")
    with gzip.open(path, "rt", encoding="utf8") as f:
        for line in f:
            yield json.loads(line)


def run_variant(folder, entry, parent, out, key, name, stamp, cal):
    spec = source.profile(key, entry, cal, stamp)
    scope, cameras = spec
    manager = identity.Manager(scope)
    latency, raw, causal = [], [], []
    summary = Counter()
    inputs = source.stream(folder, key, entry, scope, cameras)
    evidence = evidence_stream(parent[0], parent[1])
    start = perf_counter()
    with legacy.trace.output_trace(out/(name+"-decisions.jsonl.gz")) as log:
        for t, ((frame, _), row) in enumerate(zip(inputs, evidence, strict=True), scope.first_frame):
            groups = restore(frame, row, robust=name in ROBUST)
            tick = perf_counter()
            decisions = manager.step(t, groups)
            latency.append(1000*(perf_counter()-tick))
            raw.append([d.point() for d in decisions])
            causal.append([d.point(smoothed=True) for d in decisions])
            log.write(json.dumps(events(decisions), allow_nan=False, separators=(",", ":"))+"\n")
            summary["kept"] += sum(len(g.members) for g in groups)
    online = perf_counter()
    smooth = offline.smooth(raw, scope.fps)
    stitch_time = perf_counter()
    merged, edits = offline.stitch(raw, scope.fps)
    refine_time = perf_counter()
    refined = offline.smooth(merged, scope.fps)
    end = perf_counter()
    summary.update(manager.lifecycle)
    summary["issued"] = manager.issued
    timing = dict(managerMs=summarize(latency), includingIO=online-start, smooth=stitch_time-online,
                  stitch=refine_time-stitch_time, refine=end-refine_time)
    audit = dict(decisions=runtime.pin(out/(name+"-decisions.jsonl.gz")),
                 stitch=runtime.write(out/(name+"-stitch.json"), edits))
    files = {}
    for mode, frames in zip(VIEWS, (raw, causal, smooth, merged, refined), strict=True):
        k = name + "_" + mode
        for row in frames:
            legacy.trace.run.model.check_frame(row)
        # Ghi lại đúng luồng trước support cho phép chấm độc lập, không sao chép mã Duel.
        target = out/(k+".jsonl.gz")
        with parent[0].open("rb") as source_file, target.open("xb") as sink:
            while chunk := source_file.read(1 << 17):
                sink.write(chunk)
        if runtime.pin(target) != parent[1]:
            raise ValueError("Sai bằng chứng")
        files[k] = dict(prediction=runtime.write(out/(k+".json"), frames), evidence=parent[1],
                        counts=summary, audit=audit)
    print(key, name, summary, "stitch", len(edits), flush=True)
    return files, timing


def run(folder, parent, pin, out, variants, keys):
    inputs = source.index(folder)
    previous = runtime.verify(parent/"seal.json", pin)
    cfg = previous["config"]
    if (cfg["trace"] != source.TRACE or cfg["algorithm"] != "graph_duel" or cfg.get("oracle")
            or cfg["release"] is not False or not set(variants) <= cfg["modes"].keys()
            or not set(keys) <= previous["index"].keys() or not set(keys) <= inputs.keys()
            or len(set(variants)) != len(variants) or len(set(keys)) != len(keys)):
        raise ValueError("Sai loại bằng chứng")
    settings = config(pin, variants)
    if not keys:
        raise ValueError("Thiếu phiên")
    for name in variants:
        mode = cfg["modes"][name]
        if name in DELAYED:
            if not isinstance(mode, dict) or set(mode) != set(asdict(tracklets.WindowConfig())):
                raise ValueError("Sai khai báo cửa sổ")
            tracklets.WindowConfig(**mode)
        elif name in ("original", "robust"):
            if mode is not None:
                raise ValueError("Sai cấu hình nhóm cũ")
        elif (not isinstance(mode, dict) or set(mode) != set(asdict(graph.GraphConfig()))
              or graph.GraphConfig(**mode).robust is not (name in ROBUST)):
            raise ValueError("Cấu hình đồ thị hoặc tâm không khớp")
    out.mkdir(parents=True, exist_ok=False)
    results, timing = {}, {}
    with legacy.protected():
        _, pins, cal = legacy.engine.m.read_source()
        for key in keys:
            sub = out/key
            entry, base = inputs[key], previous["index"][key]
            if entry["trace"] != base["input"] or entry["meta"] != base["meta"]:
                raise ValueError("Lệch thời gian hoặc hiệu chuẩn")
            sub.mkdir()
            files = {}
            timing[key] = {}
            for name in variants:
                track = parent/key/(name+".jsonl.gz"), base["files"][name]["evidence"]
                records, times = run_variant(folder, entry, track, sub, key, name, pins["calibration"].sha256, cal)
                files.update(records)
                timing[key][name] = times
            results[key] = dict(meta=entry["meta"], files=files, input=entry["trace"])
    if config(pin, variants) != settings or inputs != source.index(folder) or runtime.pin(parent/"seal.json") != pin:
        raise ValueError("Thay cấu hình khi đang chạy")
    runtime.write(out/"timing.json", dict(results=timing, peakBytes=peak_bytes()))
    print(runtime.write(out/"seal.json", dict(config=settings, index=results)))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("a01", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("parent", type=Path)
    parser.add_argument("pin")
    parser.add_argument("--arms", nargs="+", choices=PARENTS,
                        default=["original", "joint"])
    parser.add_argument("--keys", nargs="+", choices=source.RECORDS, default=tuple(source.RECORDS))
    args = parser.parse_args()
    run(args.a01, args.parent, args.pin, args.out, args.arms, args.keys)
