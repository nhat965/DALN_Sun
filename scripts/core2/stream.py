"""K01 · Phát lại trực tiếp từ A01, không nhận prior hoặc mã đã gán bởi G04."""
import argparse
from collections import Counter
from contextlib import ExitStack
from dataclasses import asdict
import json
from math import dist
from pathlib import Path
from time import perf_counter

from scripts.core2 import legacy, manager, runtime, source, retail_geometry
from packages.core2 import geometry, observations, partition, graph, identity, guidance, pipeline
from scripts.g04_history_latency import peak_bytes, summarize


ARMS = dict(control=guidance.Guidance(False, False, False), split=guidance.Guidance(True, False, False),
            guided=guidance.Guidance(True, True, False), scoped=guidance.Guidance())


def settings(arms):
    modules = (geometry, observations, graph, partition, identity, guidance, pipeline,
               manager, source, legacy, runtime, retail_geometry)
    return dict(algorithm="core2", trace=source.TRACE, release=False, localInput="A01", evidenceVersion=2,
                code={m.__name__: runtime.pin(Path(m.__file__)) for m in modules},
                driver=runtime.pin(Path(__file__)), legacy=legacy.config(), noise=asdict(source.Noise()),
                identity=asdict(identity.IdentityConfig()), graph=asdict(graph.GraphConfig()),
                modes={k: dict(online=True, settings=asdict(ARMS[k])) for k in arms})


def event(output):
    models = manager.events(output.decisions)
    for item, d in zip(models, output.decisions, strict=True):
        item["competitors"] = d.competitors
    support = [dict(center=p, nearest=min([3., *(dist(p, q) for j, q in enumerate(output.support_centers)
                                                    if i != j)]))
               for i, p in enumerate(output.support_centers)]
    return dict(frame=output.frame, decisions=models, support=support,
                votes=[[*k, v.gid, v.advantage, v.distance, v.history] for k, v in sorted(output.hints.items())],
                conflicts=[[e.i, e.j] for e in output.edges if e.reason == "track_conflict"])


def counters(output):
    stats = Counter(e.reason for e in output.edges)
    stats.update(reason for _, reason in output.deferred)
    stats.update(dict(fallback=output.solution.fallback, groupsBefore=len(output.groups),
                      groupsAfter=len(output.decisions), kept=sum(len(d.group.members) for d in output.decisions),
                      deferred=len(output.deferred), votes=len(output.hints)))
    return stats


def retail_support(rig, support):
    return lambda groups, data: legacy.logits(groups, legacy.descriptors(data, rig), support)


def replay(folder, key, entry, sub, arms, calibration, support):
    scope, cams = source.profile(key, entry, *calibration)
    streams = {name: pipeline.Pipeline(scope, ARMS[name], support) for name in arms}
    elapsed, rows, counts = ({m: typ() for m in arms} for typ in (list, list, Counter))
    io = []
    with ExitStack() as log:
        files = {m: [log.enter_context(legacy.trace.output_trace(sub/(m+suffix+".jsonl.gz")))
                     for suffix in ("", "-decisions")] for m in arms}
        inputs = iter(source.stream(folder, key, entry, scope, cams))
        begin = perf_counter()
        for t in range(scope.first_frame, entry["meta"]["stop"]):
            start = perf_counter()
            data, _ = next(inputs)
            io.append((perf_counter()-start)*1000)
            for name, engine in streams.items():
                start = perf_counter()
                result = engine.step(t, data)
                batch = result.points()
                elapsed[name].append(1000*(perf_counter()-start))
                counts[name].update(counters(result))
                rows[name].append(batch)
                for file, item in zip(files[name], (result.evidence(), event(result)), strict=True):
                    file.write(json.dumps(item, separators=(",", ":"), allow_nan=False)+"\n")
        if next(inputs, None) is not None:
            raise ValueError("Dư khung")
    timing = dict(secondsAllWithAudit=perf_counter()-begin, sharedInputMs=summarize(io), modes={})
    index = {}
    for name, engine in streams.items():
        data = rows[name]
        for row in data:
            legacy.trace.run.model.check_frame(row)
        summary = counts[name]
        summary.update(engine.manager.lifecycle)
        times = elapsed[name]
        combined = [a+b for a, b in zip(io, times, strict=True)]
        timing["modes"][name] = dict(compute=summarize(times), replay=summarize(combined),
                                     fpsCompute=1000*len(times)/sum(times), fpsReplay=1000*len(times)/sum(combined))
        index[name] = dict(prediction=runtime.write(sub/(name+".json"), data),
                           evidence=runtime.pin(sub/(name+".jsonl.gz")), counts=summary,
                           audit=dict(decisions=runtime.pin(sub/(name+"-decisions.jsonl.gz"))))
        print(key, name, summary["track_conflict"], summary["kept"], summary["new"],
              index[name]["prediction"], flush=True)
    return dict(meta=entry["meta"], input=entry["trace"], files=index), timing


def run(folder, out, keys, arms, check=None):
    if check is None or "control" not in arms:
        raise ValueError("Thiếu đối chứng G02R")
    index = source.index(folder)
    if (len(set(keys)) != len(keys) or len(set(arms)) != len(arms) or not arms
            or not keys or not set(arms) <= set(ARMS) or not set(keys) <= index.keys()):
        raise ValueError("Sai giao thức")
    cfg = settings(arms)
    out.mkdir(exist_ok=False, parents=True)
    control = runtime.verify(check[0]/"seal.json", check[1])
    parent = control["config"]
    if (parent["trace"] != source.TRACE or parent["algorithm"] != "core2" or parent["release"] is not False
            or parent.get("oracle") or parent.get("parent") != "graph_duel"
            or not parent["modes"]["joint_causal"]["online"]):
        raise ValueError("Sai nguồn G02R")
    cfg["reference"] = check[1]
    with legacy.protected():
        stamp, cal, rig, support, _ = legacy.load()
        results, timing = {}, {}
        for key in keys:
            sub = out/key
            sub.mkdir()
            results[key], timing[key] = replay(folder, key, index[key], sub, arms, (cal, stamp),
                                               retail_support(rig, support))
            known = control["index"][key]["files"]["joint_causal"]
            new = results[key]["files"]["control"]
            if any(new[k] != known[k] for k in ("prediction", "evidence")):
                raise ValueError("Khác luồng G02R đã ghim")
    if (source.index(folder) != index or settings(arms) != {k: v for k, v in cfg.items() if k != "reference"}
            or (check and runtime.pin(check[0]/"seal.json") != check[1])):
        raise ValueError("Thay mã, dữ liệu hoặc nguồn đối chứng")
    runtime.write(out/"timing.json", dict(results=timing, peakBytes=peak_bytes()))
    print(runtime.write(out/"seal.json", dict(config=cfg, index=results)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("a01", type=Path)
    p.add_argument("out", type=Path)
    p.add_argument("--arms", nargs="+", choices=ARMS, default=list(ARMS))
    p.add_argument("--keys", nargs="+", choices=source.RECORDS, default=tuple(source.RECORDS))
    p.add_argument("--check", required=True, nargs=2, metavar=("PARENT", "PIN"))
    args = p.parse_args()
    run(args.a01, args.out, args.keys, args.arms, None if not args.check else (Path(args.check[0]), args.check[1]))
