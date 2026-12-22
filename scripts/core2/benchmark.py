"""G01 · So phân hoạch và Fusion khi cố định thuật toán gán ID G04. Không đọc nhãn."""
import argparse
from collections import Counter
from contextlib import ExitStack
from dataclasses import asdict
import json
from pathlib import Path
from time import perf_counter

from packages.core2 import geometry, graph, observations, partition, tracklets
from scripts.core2 import legacy, runtime, source, retail_geometry
from scripts.g04_history_latency import peak_bytes, summarize

MODES = {"original": None, "robust": None,
         "clique": graph.GraphConfig(temporal=False, uncertainty=False, robust=False),
         "motion": graph.GraphConfig(uncertainty=False, robust=False),
         "uncertain": graph.GraphConfig(robust=False),
         "joint": graph.GraphConfig(),
         "buffer": tracklets.WindowConfig(), "rival": tracklets.WindowConfig(rivals=True),
         "witness": tracklets.WindowConfig(rivals=True, witnesses=True)}


def settings(modes):
    modules = (geometry, graph, observations, partition, runtime, source, retail_geometry, tracklets)
    return dict(driver=runtime.pin(Path(__file__)), trace=source.TRACE, release=False, algorithm="graph_duel",
                legacy=legacy.config(), noise=asdict(source.Noise()),
                code={m.__name__: runtime.pin(Path(m.__file__)) for m in modules},
                modes={k: asdict(MODES[k]) if MODES[k] is not None else None for k in modes})


def previous(frame, raw):
    lookup = {o.sample.token: o for o in frame}
    return [graph.fuse([lookup[tuple(z)] for z in g["sources"]], robust=False, center=(g["x"], g["y"]))
            for g in raw]


def blocks(members):
    return [g.sources for g in members]


def change(frame, raw, original, selected, engine, name, features, support, future=()):
    t, data = frame
    stats = Counter()
    if engine is not None:
        if isinstance(engine, tracklets.WindowGraph):
            groups, edges, solution = engine.step_window(t, data, future[:engine.window])
        else:
            groups, edges, solution = engine.step(t, data)
        stats.update(e.reason for e in edges)
        stats["fallback"] += solution.fallback
        stats["exactFrames"] += int(solution.fallback == 0)
        stats["changed"] += int(blocks(groups) != selected)
    elif name == "robust":
        groups = [graph.fuse(g.members, robust=True) for g in original]
    else:
        groups = original
    # Khi thử tâm bền vững, giữ quyết định support trước dịch tâm.
    if name == "robust":
        values = [g["logit"] for g in raw]
    elif name == "joint" or isinstance(engine, tracklets.WindowGraph):
        reference = [graph.fuse(g.members, robust=False) for g in groups]
        values = legacy.logits(reference, features, support)
    else:
        values = legacy.logits(groups, features, support)
    if name == "original" and values != [g["logit"] for g in raw]:
        raise ValueError("Điểm lọc khác bản A01")
    rows, deferred, accepted, record = [], [(o, "outside") for o in data if o.sample.xy is None], [], []
    for g, v in zip(groups, values, strict=True):
        record.append([*g.xy, list(map(list, g.sources)), v])
        if v >= 0:
            rows.append(g.point())
            accepted.append(g.members)
        else:
            deferred.extend((o, "support") for o in g.members)
    observations.partition(data, accepted, deferred)
    stats["kept"] += sum(map(len, accepted))
    stats["deferred"] += len(deferred)
    stats["groupsBefore"] += len(groups)
    stats["groupsAfter"] += len(accepted)
    return rows, record, stats


def snapshot(folder, sub, key, entry, modes, cal, stamp, rig, support, topology):
    scope, cameras = source.profile(key, entry, cal, stamp)
    engines = {}
    for name in modes:
        spec = MODES[name]
        if isinstance(spec, tracklets.WindowConfig):
            engines[name] = tracklets.WindowGraph(scope, spec)
        else:
            engines[name] = graph.Graph(scope, spec) if spec is not None else None
    delay = max([0, *(e.window for e in engines.values() if isinstance(e, tracklets.WindowGraph))])
    inputs, stats = {m: [] for m in modes}, {m: Counter() for m in modes}
    elapsed = {m: [] for m in modes}
    start = perf_counter()
    with ExitStack() as stack:
        logs = {m: stack.enter_context(legacy.trace.output_trace(sub / (m + ".jsonl.gz"))) for m in modes}
        frames = source.stream(folder, key, entry, scope, cameras)
        for t, ((data, raw), future) in enumerate(tracklets.lookahead(frames, delay), scope.first_frame):
            original = previous(data, raw)
            selected = blocks(original)
            features = legacy.descriptors(data, rig)
            for name, engine in engines.items():
                before = perf_counter()
                live, record, counters = change((t, data), raw, original, selected, engine, name, features, support, future)
                elapsed[name].append((perf_counter()-before)*1000)
                inputs[name].append(live)
                stats[name].update(counters)
                logs[name].write(json.dumps(record, allow_nan=False, separators=(",", ":")) + "\n")
    timing = dict(sharedWithLogs=perf_counter()-start, groupMs={k: summarize(v) for k, v in elapsed.items()},
                  duelSeconds={})
    files = {}
    for name, frames in inputs.items():
        before = perf_counter()
        rows = legacy.duel(frames, entry["meta"], topology)
        timing["duelSeconds"][name] = perf_counter()-before
        if name == "original" and runtime.digest(rows) != entry["duel"]:
            raise ValueError("Sai đối chứng Duel")
        # Bản so byte giữ thứ tự trường như bộ gốc. Báo cáo số liệu được sắp riêng.
        files[name] = dict(prediction=legacy.trace.run.publish(sub / (name + ".json"), rows),
                           evidence=runtime.pin(sub / (name + ".jsonl.gz")), counts=stats[name])
        print(key, name, stats[name]["kept"], stats[name]["fallback"], files[name]["prediction"], flush=True)
    return dict(files=files, input=entry["trace"], meta=entry["meta"]), timing


def predict(folder, out, keys, modes):
    index = source.index(folder)
    if (not keys or len(set(keys)) != len(keys) or not set(keys) <= index.keys()
            or "original" not in modes or len(set(modes)) != len(modes)):
        raise ValueError("Phiên hoặc nhánh không hợp lệ")
    config = settings(modes)
    out.mkdir(exist_ok=False, parents=True)
    results, latency = {}, {}
    with legacy.protected():
        stamp, calibration, rig, support, topology = legacy.load()
        for key in keys:
            sub = out / key
            sub.mkdir()
            results[key], latency[key] = snapshot(folder, sub, key, index[key], modes,
                                                  calibration, stamp, rig, support, topology)
    if index != source.index(folder) or config != settings(modes):
        raise ValueError("Đổi mã hoặc nguồn")
    runtime.write(out / "timing.json", dict(results=latency, peakBytes=peak_bytes()))
    print(runtime.write(out / "seal.json", dict(config=config, index=results)))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("a01", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--keys", nargs="+", choices=source.RECORDS, default=tuple(source.RECORDS))
    parser.add_argument("--arms", nargs="+", choices=MODES, default=("robust", "clique", "motion", "uncertain", "joint"))
    args = parser.parse_args()
    predict(args.a01, args.out, args.keys, ["original", *args.arms])
