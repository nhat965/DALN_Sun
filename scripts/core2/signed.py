"""K04. Phát lại điểm cạnh đã ghim từ K03. Không truy cập bộ chấm hoặc đáp án."""
import argparse
from collections import Counter
from contextlib import ExitStack
import json
from pathlib import Path
from time import perf_counter

from scripts.core2 import runtime, source, legacy, edge_replay, edge_model, evidence, approvals
from packages.core2 import graph, identity, link, multicut
from scripts.g04_history_latency import peak_bytes, summarize


MODES = {"control": (None, False), "signed_time": ("time", False),
         "signed_rivals": ("rivals", False), "history": ("rivals", True)}


def config(parent, digest):
    settings = edge_replay.settings(parent["config"]["fit"], parent["config"]["reference"])
    if ((digest != approvals.ORIGINAL and parent["config"] != json.loads(json.dumps(settings)))
            or parent["config"].get("oracle")):
        raise ValueError("Nguồn điểm cạnh không khớp quy ước K03")
    return dict(algorithm="core2", release=False, trace=source.TRACE, upstream=digest,
                code=runtime.pin(Path(__file__)), snapshots=runtime.pin(Path(evidence.__file__)),
                solver=runtime.pin(Path(multicut.__file__)),
                modes={name: dict(tier=v[0], past=v[1], online=True) for name, v in MODES.items()})


def points(row, nodes):
    codes = {o.sample.token: i for i, o in enumerate(nodes)}
    result = {tier: {} for tier in link.SETS}
    for left, right, *values in row:
        i, j = codes[tuple(left)], codes[tuple(right)]
        if i >= j or (i, j) in result["time"]:
            raise ValueError("Sai thứ tự cạnh")
        for tier, value in zip(result, values, strict=True):
            result[tier][i, j] = value
    return result


def batch(path, a01, out, item, key, entry, rig, support, cal, stamp):
    packet = evidence.frozen(path, item["scores"])
    if (item["trainedOn"] != edge_model.fold(key)
            or item["input"] != entry["trace"] or item["meta"] != entry["meta"]):
        raise ValueError("Không được ghép nguồn khác recording hoặc lệch khung")
    scope, cams = source.profile(key, entry, cal, stamp)
    base = graph.Graph(scope)
    variants = {k: multicut.Evidence(scope, base.lags if past else ())
                for k, (n, past) in MODES.items() if n}
    manager = {k: identity.Manager(scope) for k in MODES}
    streams = source.stream(a01, key, entry, scope, cams)
    elapsed, rows, counts = ({m: typ() for m in MODES} for typ in (list, list, Counter))
    start = perf_counter()
    with ExitStack() as files:
        logs = {m: files.enter_context(legacy.trace.output_trace(out/(m+".jsonl.gz"))) for m in MODES}
        raw = evidence.records(packet)
        for t, ((data, _), row) in enumerate(zip(streams, raw, strict=True), scope.first_frame):
            t0 = perf_counter()
            desc = legacy.descriptors(data, rig)
            initial, edges, solution = base.step(t, data)
            values = points(row, link.nodes(data))
            shared = perf_counter()-t0
            for m, (tier, _) in MODES.items():
                clock = perf_counter()
                if tier:
                    groups, solved, hints = variants[m].step(t, data, edges, values[tier])
                else:
                    groups, solved, hints = initial, solution, edges
                pred, trace_row, stats = edge_replay.forward(data, t, groups, hints, solved, manager[m], desc, support)
                elapsed[m].append(1000*(shared+perf_counter()-clock))
                positions = {i: j for j, part in enumerate(solved.blocks) for i in part}
                for e in hints:
                    if positions[e.i] == positions[e.j]:
                        if not e.allowed:
                            raise ValueError("Cạnh cấm trong một nhóm")
                        stats["negativeInside"] += int(e.value < 0)
                    if e.allowed:
                        stats["negative"] += int(e.value < 0)
                counts[m].update(stats)
                rows[m].append(pred)
                logs[m].write(json.dumps(trace_row, allow_nan=False, separators=(",", ":"))+"\n")
    index = {}
    timing = dict(allWithAudit=perf_counter()-start, edgeModelCached=True, modes={})
    for name in MODES:
        for row in rows[name]:
            legacy.trace.run.model.check_frame(row)
        counts[name].update(manager[name].lifecycle)
        index[name] = dict(counts=counts[name], prediction=runtime.write(out/(name+".json"), rows[name]),
                           evidence=runtime.pin(out/(name+".jsonl.gz")))
        timing["modes"][name] = dict(pipeline=summarize(elapsed[name]),
                                    fpsCompute=1000*len(elapsed[name])/sum(elapsed[name]))
        print(key, name, counts[name]["kept"], counts[name]["negativeInside"], counts[name]["new"], flush=True)
    if (runtime.pin(path) != item["scores"] or any(index["control"][k] != item["files"]["control"][k]
                                                   for k in ("prediction", "evidence"))):
        raise ValueError("Sai đối chứng K03")
    return dict(files=index, input=entry["trace"], meta=entry["meta"]), timing


def run(a01, out, previous, pin):
    inputs = source.index(a01)
    parent = runtime.verify(previous/"seal.json", pin)
    cfg = config(parent, pin)
    if set(parent["index"]) != set(source.RECORDS):
        raise ValueError("Thiếu phiên")
    out.mkdir(exist_ok=False)
    index, times = {}, {}
    with legacy.protected():
        stamp, cal, rig, support, _ = legacy.load()
        for key in source.RECORDS:
            folder = out/key
            folder.mkdir()
            index[key], times[key] = batch(previous/key/"scores.jsonl.gz", a01, folder, parent["index"][key],
                                            key, inputs[key], rig, support, cal, stamp)
    if source.index(a01) != inputs or config(runtime.verify(previous/"seal.json", pin), pin) != cfg:
        raise ValueError("Đổi phiên hoặc đầu vào")
    runtime.write(out/"timing.json", dict(results=times, peakBytes=peak_bytes()))
    print(runtime.write(out/"seal.json", dict(config=cfg, index=index)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("a01", type=Path)
    p.add_argument("out", type=Path)
    p.add_argument("previous", type=Path)
    p.add_argument("pin")
    args = p.parse_args()
    run(args.a01, args.out, args.previous, args.pin)
