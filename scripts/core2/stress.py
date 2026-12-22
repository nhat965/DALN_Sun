"""S03 · Phát lại hai đường độc lập dưới cùng nhiễu, không nạp nhãn, có checkpoint từng cặp."""
import argparse
from collections import Counter
from dataclasses import asdict
from pathlib import Path
from time import perf_counter
import json

from scripts.core2 import runtime, source, legacy, stream
from packages.core2 import graph, observations, perturb, pipeline
from scripts.g04_history_latency import peak_bytes


Case = perturb.Intervention
SCENARIOS = {
    "clean": Case(),
    **{f"off_{c}": Case(off=(c,)) for c in range(1, 7)},
    "off_3_6": Case(off=(3, 6)),
    "c4_late": Case(camera=4, shift=5),
    "c4_early": Case(camera=4, shift=-5),
    "c3_late": Case(camera=3, shift=1),
    "c6_early": Case(camera=6, shift=-1),
    "x3": Case(camera=3, dx=.20),
    "y6": Case(camera=6, dy=.20),
    "drop10": Case(dropout=.10),
    "drop40": Case(dropout=.40),
    "obscure": Case(blind=True),
}
ARMS = ("duel", "control")


def config(keys, scenarios, parent):
    return dict(keys=list(keys), cases={k: asdict(SCENARIOS[k]) for k in scenarios}, algorithms=ARMS,
                control=parent, upstream=stream.settings(["control"]), release=False,
                driver=runtime.pin(Path(__file__)), perturb=runtime.pin(Path(perturb.__file__)),
                stage="post_local_post_projection", physicalSyncVerified=False, provenance="synthetic_stress")


def duel_input(data, support):
    proposed = legacy.engine.n.f.group([(o.sample.token, legacy.np.array(o.sample.xy), o.sample.weight)
                                        for o in data if o.sample.xy is not None])
    table = {o.sample.token: o for o in data}
    groups = [graph.fuse([table[z] for z in members], center=tuple(xy), robust=False)
              for xy, members in proposed]
    logits = support(groups, data)
    observations.partition(data, [g.members for g in groups],
                           [(o, "outside") for o in data if o.sample.xy is None])
    return [g.point() for g, value in zip(groups, logits, strict=True) if value >= 0]


def trial(scope, samples, case, meta, topology, support, dest):
    dest.mkdir(exist_ok=False)
    control = pipeline.Pipeline(scope, stream.ARMS["control"], support)
    clean, points, stats = [], [], Counter()
    start = perf_counter()
    with legacy.trace.output_trace(dest/"sources.jsonl.gz") as log:
        for i, (data, keys) in enumerate(perturb.batches(samples, scope, case, stats)):
            t = i+scope.first_frame
            log.write(json.dumps(keys, separators=(",", ":"))+"\n")
            clean.append(duel_input(data, support))
            result = control.step(t, data)
            points.append(result.points())
            stats["outside"] += sum(o.sample.xy is None for o in data)
    challenger = runtime.write(dest/"control.json", points)
    duel = legacy.duel(clean, meta, topology)
    reference = legacy.trace.run.publish(dest/"duel.json", duel)
    elapsed = perf_counter()-start
    records = dict(control=challenger, duel=reference, sources=runtime.pin(dest/"sources.jsonl.gz"), counts=stats)
    return records, elapsed


def run(folder, parent, stamp, out, keys, scenarios):
    base = source.index(folder)
    seal = runtime.verify(parent/"seal.json", stamp)
    if (seal["config"]["trace"] != source.TRACE or seal["config"]["algorithm"] != "core2"
            or seal["config"]["release"] is not False or seal["config"].get("oracle")
            or not keys or len(keys) != len(set(keys)) or not set(keys) <= source.RECORDS.keys()
            or len(scenarios) != len(set(scenarios)) or not scenarios or scenarios[0] != "clean"):
        raise ValueError("Cần đối chứng đầu tiên và các phạm vi tách biệt")
    cfg = config(keys, scenarios, stamp)
    out.mkdir(exist_ok=False, parents=True)
    index, timing = {}, {}
    with legacy.protected():
        cal_pin, cal, rig, model, topology = legacy.load()
        support = stream.retail_support(rig, model)
        for key in keys:
            entry = base[key]
            ctrl = seal["index"][key]
            if entry["trace"] != ctrl["input"] or entry["meta"] != ctrl["meta"]:
                raise ValueError("Sai nguồn đối chứng")
            pred = ctrl["files"]["joint_causal"]["prediction"]
            sub = out/key
            sub.mkdir()
            scope, cams = source.profile(key, entry, cal, cal_pin)
            raw = [tuple(o.sample for o in data) for data, _ in source.stream(folder, key, entry, scope, cams)]
            tests = {}
            timing[key] = {}
            for name in scenarios:
                record, duration = trial(scope, raw, SCENARIOS[name], entry["meta"], topology, support, sub/name)
                if name == "clean" and (record["duel"] != entry["duel"] or record["control"] != pred):
                    raise ValueError("Nhánh sạch lệch SHA")
                item = dict(case=name, key=key, trace=entry["trace"], config=runtime.digest(json.loads(json.dumps(cfg, sort_keys=True))), results=record)
                if config(keys, scenarios, stamp) != cfg:
                    raise ValueError("Đổi mã trong thử nghiệm")
                tests[name] = runtime.write(sub/name/"seal.json", item)
                timing[key][name] = duration
                print(key, name, round(duration, 2), record["counts"], tests[name][:12], flush=True)
            index[key] = dict(input=entry["trace"], meta=entry["meta"], tests=tests)
            del raw
    if cfg != config(keys, scenarios, stamp) or source.index(folder) != base or runtime.pin(parent/"seal.json") != stamp:
        raise ValueError("Đổi mã hoặc nguồn")
    runtime.write(out/"timing.json", dict(results=timing, peakBytes=peak_bytes()))
    print(runtime.write(out/"seal.json", dict(config=cfg, index=index)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("a01", type=Path)
    p.add_argument("out", type=Path)
    p.add_argument("parent", type=Path)
    p.add_argument("pin")
    p.add_argument("--keys", nargs="+", choices=source.RECORDS, default=tuple(source.RECORDS))
    p.add_argument("--cases", nargs="+", choices=SCENARIOS, default=tuple(SCENARIOS))
    args = p.parse_args()
    run(args.a01, args.parent, args.pin, args.out, args.keys, args.cases)
