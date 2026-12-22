"""K03 · Dự đoán trên recording khác, không nhập các hàm chấm hoặc nguồn nhãn."""
import argparse
from collections import Counter
from contextlib import ExitStack
from dataclasses import asdict
import json
from pathlib import Path
from time import perf_counter

from packages.core2 import graph, identity, link, observations, partition
from scripts.core2 import approvals, edge_model, legacy, runtime, source
from scripts.g04_history_latency import peak_bytes, summarize


MODES = ("control", "space", "time", "rivals", "penalty")


def settings(weights, reference):
    if (reference != approvals.CONTROL or set(weights) != set(approvals.FIT)
            or any(v not in approvals.FIT[k] for k, v in weights.items())):
        raise ValueError("Đối chứng hoặc mô hình chưa được duyệt")
    modules = (identity, partition, legacy, approvals)
    return dict(algorithm="core2", release=False, trace=source.TRACE,
                upstream=edge_model.canonical(), legacy=legacy.config(),
                code={m.__name__: runtime.pin(Path(m.__file__)) for m in modules},
                driver=runtime.pin(Path(__file__)), identity=asdict(identity.IdentityConfig()),
                modes={k: dict(online=True, edge=k != "control", reject=k not in ("control", "penalty"))
                       for k in MODES}, fit=weights, reference=reference)


def forward(data, t, groups, edges, solution, manager, descriptors, support):
    counters = Counter(e.reason for e in edges)
    counters["fallback"] = solution.fallback
    base = [graph.fuse(g.members, robust=False) for g in groups]
    values = legacy.logits(base, descriptors, support)
    evidence, live = [], []
    deferred = [(o, "outside") for o in data if o.sample.xy is None]
    for g, v in zip(groups, values, strict=True):
        evidence.append([*g.xy, list(map(list, g.sources)), v])
        if v >= 0:
            live.append(g)
        else:
            deferred.extend((o, "support") for o in g.members)
    observations.partition(data, [g.members for g in live], deferred)
    result = manager.step(t, live)
    counters.update(dict(groupsBefore=len(groups), groupsAfter=len(live), kept=sum(len(g.members) for g in live),
                         deferred=len(deferred)))
    return [r.point(smoothed=True) for r in result], evidence, counters


def batch(a01, key, root, entry, cal, stamp, rig, support, models, raster):
    scope, cams = source.profile(key, entry, cal, stamp)
    engine = link.Extract(scope, raster)
    inputs = source.stream(a01, key, entry, scope, cams)
    managers = {n: identity.Manager(scope) for n in MODES}
    elapsed, rows, counts = ({m: typ() for m in MODES} for typ in (list, list, Counter))
    shared = []
    begin = perf_counter()
    with ExitStack() as files:
        logs = {m: files.enter_context(legacy.trace.output_trace(root/(m+".jsonl.gz"))) for m in MODES}
        diagnostics = files.enter_context(legacy.trace.output_trace(root/"scores.jsonl.gz"))
        for t, (data, _) in enumerate(inputs, scope.first_frame):
            start = perf_counter()
            descriptors = legacy.descriptors(data, rig)
            base, edges, solution = engine.step(t, data)
            values = {k: {ij: model.value(f) for ij, f in engine.features.items()} for k, model in models.items()}
            shared.append(1000*(perf_counter()-start))
            codes = link.nodes(data)
            sample = [[codes[i].sample.token, codes[j].sample.token, *(values[k][i, j] for k in link.SETS)]
                      for i, j in sorted(engine.features)]
            diagnostics.write(json.dumps(sample, allow_nan=False, separators=(",", ":"))+"\n")
            for k in MODES:
                start = perf_counter()
                if k == "control":
                    groups, partitioned, revised = base, solution, edges
                else:
                    evidence = values["rivals" if k == "penalty" else k]
                    groups, partitioned, revised = link.regroup(data, edges, evidence, penalty=k == "penalty")
                points, record, stats = forward(data, t, groups, revised, partitioned, managers[k], descriptors, support)
                elapsed[k].append(1000*(perf_counter()-start))
                counts[k].update(stats)
                rows[k].append(points)
                logs[k].write(json.dumps(record, allow_nan=False, separators=(",", ":"))+"\n")
    index = {}
    timings = dict(shared=summarize(shared), allWithAudit=perf_counter()-begin, modes={})
    for name, track in managers.items():
        for row in rows[name]:
            legacy.trace.run.model.check_frame(row)
        counts[name].update(track.lifecycle)
        times = [a+b for a, b in zip(elapsed[name], shared, strict=True)]
        timings["modes"][name] = dict(pipeline=summarize(times), fpsCompute=1000*len(times)/sum(times))
        index[name] = dict(counts=counts[name], prediction=runtime.write(root/(name+".json"), rows[name]),
                           evidence=runtime.pin(root/(name+".jsonl.gz")))
        print(key, name, counts[name]["kept"], counts[name]["edge_model"], counts[name]["new"], flush=True)
    return dict(files=index, input=entry["trace"], meta=entry["meta"], trainedOn=edge_model.fold(key),
                scores=runtime.pin(root/"scores.jsonl.gz")), timings


def run(a01, out, fit, reference, keys):
    if not keys or len(set(keys)) != len(keys) or not set(keys) <= set(source.RECORDS):
        raise ValueError("Sai tập đánh giá")
    base = source.index(a01)
    raster = runtime.verify(a01/"seal.json", source.TRACE)["config"]["raster"]
    control = runtime.verify(Path(reference[0])/"seal.json", reference[1])
    if (control["config"]["trace"] != source.TRACE or control["config"]["algorithm"] != "core2"
            or control["config"]["release"] is not False or control["config"].get("oracle")):
        raise ValueError("Sai đối chứng")
    weights = {k: fit[k][1] for k in fit}
    config = settings(weights, reference[1])
    out.mkdir(parents=True, exist_ok=False)
    results, timing = {}, {}
    with legacy.protected():
        stamp, cal, rig, support, _ = legacy.load()
        for key in keys:
            model, pin = fit[edge_model.fold(key)]
            models = edge_model.read(model, pin, key, base)
            sub = out/key
            sub.mkdir()
            record, timing[key] = batch(a01, key, sub, base[key], cal, stamp, rig, support, models, raster)
            expected = control["index"][key]["files"]["joint_causal"]
            if any(record["files"]["control"][k] != expected[k] for k in ("prediction", "evidence")):
                raise ValueError("Sai đối chứng G02R")
            results[key] = record
            if models != edge_model.read(model, pin, key, base):
                raise ValueError("Đổi mô hình")
    if (settings(weights, reference[1]) != config or source.index(a01) != base
            or runtime.pin(Path(reference[0])/"seal.json") != reference[1]):
        raise ValueError("Thay dữ liệu hoặc cấu hình")
    runtime.write(out/"timing.json", dict(results=timing, peakBytes=peak_bytes()))
    print(runtime.write(out/"seal.json", dict(config=config, index=results)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("a01", type=Path)
    p.add_argument("out", type=Path)
    p.add_argument("--a", nargs=2, required=True, metavar=("FIT_RETAIL0", "PIN"))
    p.add_argument("--b", nargs=2, required=True, metavar=("FIT_RETAIL1", "PIN"))
    p.add_argument("--check", nargs=2, required=True, metavar=("G02R", "PIN"))
    p.add_argument("--keys", nargs="+", choices=source.RECORDS, default=tuple(source.RECORDS))
    args = p.parse_args()
    run(args.a01, args.out, {"retail0-c": (Path(args.a[0]), args.a[1]),
                            "64am-retail_1": (Path(args.b[0]), args.b[1])}, args.check, args.keys)
