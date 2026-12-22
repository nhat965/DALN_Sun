"""K14. Kiểm ràng buộc trên bộ đề xuất K12 đã khóa. Không mở tham chiếu."""
import argparse
from collections import Counter
from dataclasses import asdict
import json
from pathlib import Path
from time import perf_counter

from . import intervals, evidence, legacy, runtime, source, ownership
from packages.core2 import guarded, lifted, crossing, geometry, edits, rescue, ownership as decision
from scripts.g04_history_latency import peak_bytes


def config():
    return dict(algorithm="core2", release=False, oracle=False, trace=source.TRACE, primary="control",
                sourcePin=ownership.PARENT, sourceRun="K12", driver=runtime.pin(Path(__file__)),
                solver=asdict(lifted.Config()), sigma=source.Noise().floor,
                code={m.__name__:runtime.pin(Path(m.__file__)) for m in
                      (runtime,source,intervals,evidence,legacy,ownership,guarded,decision,
                       geometry,edits,lifted,crossing,rescue)},
                modes={m:dict(online=False,wholeSession=True,mode=m) for m in guarded.MODES})


def read_groups(root, mode, contents):
    return list(evidence.records(evidence.frozen(root/(mode+".jsonl.gz"), contents["evidence"])))


def regroup(original, logs, proposals, old, revised):
    """Giữ bằng chứng gốc của mọi nhóm không bị tách. Không làm giả logit support."""
    edits_by_frame = {}
    for q in logs:
        if not q["applied"]:
            continue
        for t,j,ids in q["applied"]:
            if len(ids) != 2 or len(q["applied"]) != 1:
                raise ValueError("Sai phép tách")
            target = tuple(map(tuple,old[t][j]["sources"]))
            edits_by_frame.setdefault(t,set()).add(target)
    for t,(before,after,row) in enumerate(zip(original,proposals,revised,strict=True)):
        batch = []
        targets = edits_by_frame.get(t,set())
        for group in before:
            members = tuple(map(tuple,group[2]))
            if members not in targets:
                batch.append(group)
                continue
            if group[3] < 0:
                raise ValueError("Tách nhóm đã loại")
            replacements = [g for g in after if set(map(tuple,g[2])) <= set(members) and g[3]>=0]
            if (len(replacements) != 2 or any(len(g)!=6 or g[3]!=max(g[4],0.) for g in replacements)
                    or sorted(tuple(z) for g in replacements for z in g[2]) != sorted(members)):
                raise ValueError("Không khớp đề xuất nguồn")
            batch.extend(replacements)
            targets.remove(members)
        actual = [g[2] for g in batch if g[3] >= 0]
        if targets or actual != [p["sources"] for p in row]:
            raise ValueError("Khác thứ tự, thiếu hoặc thừa nguồn được giữ")
        yield batch


def replay(a01, parent, out, item, cfg):
    out.mkdir()
    files = item["files"]
    base = files["control"]
    t0 = perf_counter()
    starts = intervals.history(a01/"source.jsonl.gz", item["meta"])
    original = runtime.verify(parent/"control.json",base["prediction"])
    groups = read_groups(parent,"control",base)
    hz = item["meta"]["fps"]
    solver = lifted.Config(**cfg["solver"])
    results, durations = {},dict(load=perf_counter()-t0,elapsed={})
    for mode in guarded.MODES:
        split = mode in guarded.SPLITS
        prior = mode if split or mode == "control" else "owner"
        records = runtime.verify(parent/(prior+"-crossing.json"),files[prior]["crossing"])
        raw = read_groups(parent,prior,files[prior]) if split else None
        start = perf_counter()
        plans = guarded.make_plans(original, records, mode, starts, cfg["sigma"])
        rows, logs = guarded.apply(original, plans, hz, solver)
        durations["elapsed"][mode] = perf_counter()-start
        changes = guarded.transitions(original, rows, hz, solver)
        new = out/(mode+".jsonl.gz")
        if split:
            with legacy.trace.output_trace(new) as f:
                for frame in regroup(groups,logs,raw,original,rows):
                    f.write(json.dumps(frame,allow_nan=False,separators=(",",":"))+"\n")
        else:
            intervals.immutable(original, rows)
            direct = edits.delta(original, rows, hz, solver)
            if any(len(changes[k]) != len(direct[k]) for k in ("added","removed")):
                raise ValueError("Kiểm cạnh độc lập không khớp")
            intervals.evidence_copy(parent/"control.jsonl.gz",new,base["evidence"])
        pin = runtime.write(out/(mode+".json"),rows)
        if mode == "control" and pin != base["prediction"]:
            raise ValueError("Sai đối chứng")
        count = sum(len(q["applied"]) for q in logs)
        if split and sum(map(len,rows))-sum(map(len,original)) != count:
            raise ValueError("Số nhóm tách không khớp")
        if not split and count != sum(a["id"] != b["id"] for x,y in zip(original,rows,strict=True)
                                       for a,b in zip(x,y,strict=True)):
            raise ValueError("Số mã đổi không khớp")
        counts = dict(kept=base["counts"]["kept"], changed=count, plans=len(plans),
                      refused=Counter(q["rejected"] for q in logs if q["rejected"]),
                      applied=sum(bool(q["applied"]) for q in logs))
        results[mode] = dict(prediction=pin, evidence=runtime.pin(new), counts=counts,
                             segments=runtime.write(out/(mode+"-segments.json"),logs),
                             transitions=runtime.write(out/(mode+"-transitions.json"),changes))
        print(out.name,mode,count,counts["refused"],len(changes["added"]),flush=True)
    return dict(files=results,meta=item["meta"],input=item["input"]),durations


def run(a01,out,parent):
    cfg = config()
    data = ownership.inputs(a01,parent)
    out.mkdir(exist_ok=False)
    index, timing = {}, {}
    for key,item in data.items():
        index[key],timing[key] = replay(a01/key,parent/key,out/key,item,cfg)
    if data != ownership.inputs(a01,parent) or cfg != config():
        raise ValueError("Đổi nguồn hay cấu hình")
    stamp = runtime.write(out/"timing.json",dict(results=timing,peakBytes=peak_bytes()))
    print(runtime.write(out/"seal.json",dict(index=index,config=cfg,timing=stamp)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for name in ("a01","out","parent"):
        p.add_argument(name,type=Path)
    run(**vars(p.parse_args()))
