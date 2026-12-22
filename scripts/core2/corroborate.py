"""K11. Phát lại cùng các ứng viên K10 đã khóa, không nhận nhãn hoặc đầu vào bộ chấm."""
from dataclasses import asdict
import argparse
import json
from pathlib import Path
from time import perf_counter

from packages.core2 import corroboration as test, geometry, observations, rescue
from . import evidence, legacy, rescue as previous, retail_geometry, runtime, source
from scripts.g04_history_latency import peak_bytes

PARENT = "b45a9bfe54bc41109825269be1615f89ac2c2ec72b9228503f65377d3a126500"
# Kích thước ảnh đã chỉnh méo của riêng bộ A01. Không truyền sang adapter khác.
RULE = test.Rule((640, 360), source.Noise().pixel)


def config():
    return dict(algorithm="core2", release=False, oracle=False, trace=source.TRACE, sourcePin=PARENT,
                sourceRun="K10", primary="control", evidenceVersion="3-SUPPORT+TEMPORAL",
                driver=runtime.pin(Path(__file__)), rule=asdict(RULE) | {"resolution": list(RULE.resolution)},
                code={m.__name__: runtime.pin(Path(m.__file__)) for m in
                      (test, geometry, observations, rescue, legacy, previous, source, runtime, retail_geometry, evidence)},
                modes={m: dict(online=m == "control", wholeSession=m != "control", check=m) for m in test.MODES})


def checked(a01, parent):
    index = source.index(a01)
    seal = runtime.verify(parent/"seal.json", PARENT)
    if seal["config"] != previous.config() or seal["index"].keys() != index.keys():
        raise ValueError("Khác khóa K10")
    for k, v in index.items():
        item = seal["index"][k]
        if v["trace"] != item["input"] or item["meta"] != v["meta"]:
            raise ValueError("Lệch phiên")
    return index, seal["index"]


def plans(rows, groups, events, packets, cameras, hz):
    candidates, checks = [{} for _ in rows], []
    owners = [{p["id"]: p for p in row} for row in rows]
    for event in events:
        t, j = event["tick"], event["group"]
        if not 0 <= t < len(rows) or not 0 <= j < len(groups[t]) or j in candidates[t]:
            raise ValueError("Lặp hoặc sai chỉ số ứng viên")
        x, y, sources, score = groups[t][j]
        if (event["id"] in owners[t] or event["raw"] != [x, y] or not score == event["supportLogit"] < 0
                or event["slot"] != len(rows[t])+len(candidates[t])):
            raise ValueError("Khác ứng viên gốc")
        spec = {k: v for k,v in event.items() if k not in ("group", "tick", "slot")}
        spec["raw"] = x, y
        details = test.evaluate(t, sources, spec, owners, packets, cameras, hz, RULE)
        candidates[t][j] = (spec, details)
        checks.append(dict(tick=t, group=j, id=event["id"], **details))
    return candidates, checks


def replay(a01, parent, out, key, entry, item, calibration):
    scope, cameras = source.profile(key, entry, *calibration)
    prefix, folder = parent/key, out/key
    folder.mkdir()
    start = perf_counter()
    base, prior = (item["files"][k] for k in ("control", "isolated"))
    rows = runtime.verify(prefix/"control.json", base["prediction"])
    events = runtime.verify(prefix/"isolated-recoveries.json", prior["recoveries"])
    original = prefix/"control.jsonl.gz"
    groups = list(evidence.records(evidence.frozen(original, base["evidence"])))
    packets = [{o.sample.token: o for o in frame}
               for frame, _ in source.stream(a01, key, entry, scope, cameras)]
    if not len(packets) == len(rows) == len(groups) == entry["frames"]:
        raise ValueError("Độ dài phiên")
    io = perf_counter()-start
    start = perf_counter()
    options, checks = plans(rows, groups, events, packets, cameras, scope.fps)
    elapsed = dict(load=io, check=perf_counter()-start, elapsed={})
    proof = runtime.write(folder/"checks.json", checks)
    files = {}
    for mode in test.MODES:
        start = perf_counter()
        choices = [{j: q for j,(q,r) in batch.items() if test.permit(mode, r)} for batch in options]
        output, raw, edits = rescue.apply(rows, groups, choices, "isolated")
        elapsed["elapsed"][mode] = perf_counter()-start+elapsed["check"]
        if len(edits) != sum(map(len, choices)) or any(
                new[:len(old)] != old for old,new in zip(rows,output,strict=True)):
            raise ValueError("Thay điểm cũ hoặc mất ứng viên")
        kept = sum(len(legacy.trace.run.model.check_frame(r)) for r in output)
        if kept != base["counts"]["kept"] + sum(len(raw[d["tick"]][d["group"]][2]) for d in edits):
            raise ValueError("Số nguồn không khớp")
        pred = runtime.write(folder/(mode+".json"), output)
        edits_pin = runtime.write(folder/(mode+"-recoveries.json"), edits)
        log = folder/(mode+".jsonl.gz")
        if mode == "control":
            if groups != raw:
                raise ValueError("Sai log tắt")
            previous.intervals.evidence_copy(original, log, base["evidence"])
        else:
            with legacy.trace.output_trace(log) as stream:
                for batch in raw:
                    stream.write(json.dumps(batch, separators=(",", ":"), allow_nan=False)+"\n")
        files[mode] = dict(prediction=pred, evidence=runtime.pin(log), recoveries=edits_pin,
                           counts=dict(kept=kept, eligible=len(events), recovered=len(edits)))
        if mode in ("control", "isolated") and any(files[mode][k] != item["files"][mode][k]
                                                    for k in ("prediction", "evidence", "recoveries")):
            raise ValueError("Đối chứng K10 khác byte "+mode)
        print(key, mode, kept, len(edits), flush=True)
    return dict(meta=item["meta"], input=item["input"], checks=proof, files=files), elapsed


def run(a01, out, parent):
    inputs, base = checked(a01, parent)
    index, timing, cfg = {}, {}, config()
    out.mkdir(exist_ok=False)
    with legacy.protected():
        _, pins, cal = legacy.engine.m.read_source()
        for k, entry in inputs.items():
            index[k], timing[k] = replay(a01, parent, out, k, entry, base[k], (cal, pins["calibration"].sha256))
    if checked(a01, parent) != (inputs, base) or cfg != config():
        raise ValueError("Thay mã hoặc đầu vào")
    timing_pin = runtime.write(out/"timing.json", dict(peakBytes=peak_bytes(), results=timing))
    print(runtime.write(out/"seal.json", dict(config=cfg, index=index, timing=timing_pin)))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for n in ("a01", "out", "parent"):
        parser.add_argument(n, type=Path)
    run(**vars(parser.parse_args()))
