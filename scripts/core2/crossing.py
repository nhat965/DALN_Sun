"""K12. Xét lại nguồn trước Fusion khi hai đường đi nhập tạm thời."""
import argparse
from collections import Counter
from dataclasses import asdict
import json
from pathlib import Path
from time import perf_counter

from . import runtime, source, intervals, legacy, evidence, retail_geometry
from packages.core2 import crossing, witnesses, graph, observations, geometry, rescue
from scripts.g04_history_latency import peak_bytes

PARENT = "ba298c1c9827c1d94bd4768609e0bcd7110bffcd1c1ea529018682ac8a029234"
ARM = "peer_duel"


def config():
    return dict(algorithm="core2", release=False, oracle=False, trace=source.TRACE, primary=ARM,
                sourcePin=PARENT, sourceRun="K07", legacy=legacy.config(), noise=asdict(source.Noise()),
                bounds=asdict(rescue.Config()), evidenceVersion="4-CROSSING", driver=runtime.pin(Path(__file__)),
                code={m.__name__:runtime.pin(Path(m.__file__)) for m in
                      (runtime, source, intervals, legacy, evidence, retail_geometry, crossing, witnesses, graph,
                       observations, geometry, rescue)},
                modes={m:dict(online=False,wholeSession=True,mode=m) for m in crossing.MODES})


def inputs(a01, root):
    items = source.index(a01)
    parent = runtime.verify(root/"seal.json", PARENT)
    cfg = parent["config"]
    if (cfg.get("oracle") or cfg["release"] is not False or cfg["trace"] != source.TRACE
            or set(items)!=set(parent["index"]) or not cfg["modes"][ARM]["wholeSession"]):
        raise ValueError("Sai cấu hình cha")
    for k, entry in items.items():
        case = parent["index"][k]
        if entry["meta"] != case["meta"] or case["input"] != entry["trace"]:
            raise ValueError("Sai phạm vi")
    return items,parent["index"]


def evaluate(episode, fit, row, batch, data, rig, support):
    target = row[episode.slot]["sources"]
    index, = (i for i,g in enumerate(batch) if g[2]==target and g[3]>=0)
    others = [graph.fuse(tuple(data[tuple(z)] for z in group[2]),robust=False)
              for i,group in enumerate(batch) if i != index]
    candidates = [graph.fuse(g.members,robust=False) for g in fit["groups"]]
    all_groups = others + candidates
    observations.partition(tuple(data.values()), [g.members for g in all_groups],
                           [(o,"outside") for o in data.values() if o.sample.xy is None])
    return legacy.logits(all_groups,legacy.descriptors(data.values(),rig),support)[-2:]


def candidates(rows, raw, frames, starts, hz, rig, support):
    history = witnesses.History(rows, starts, hz)
    owners = [{p["id"]:p for p in row} for row in rows]
    eligible, totals = crossing.proposals(rows,history)
    details = []
    for q in eligible:
        t = q.tick
        info = {}
        for omit in (False,True):
            fit, issue = crossing.alternatives(q,rows,owners,frames,hz,exclude=omit,floor=source.Noise().floor)
            logits = None if issue else evaluate(q,fit,rows[t],raw[t],frames[t],rig,support)
            info[omit] = fit,issue,logits
        details.append((q,info))
    return totals,details


def apply(rows, raw, cases, mode, hz):
    edits, decisions, status, actions = {}, {}, Counter(), []
    for q, options in cases:
        fit, reason, logits = options[mode=="leave_out"]
        item = rows[q.tick][q.slot]
        log = dict(**asdict(q),prior=item["id"])
        if fit:
            edit, reason = crossing.choose(q,mode,item,fit,logits)
            log.update(logits=logits, **{k:v for k,v in fit.items() if k!="groups"})
        if reason is None:
            key = q.tick,q.slot
            edits[key] = edit
            decisions[key] = fit,logits
        log["reason"] = reason
        actions.append(log)
    keep = crossing.coherent(rows,edits,hz) if edits else set()
    for log in actions:
        key = log["tick"],log["slot"]
        if key in keep:
            log.update(reason="applied", output=edits[key])
        elif key in edits:
            log["reason"]="discontinuity"
        status[log["reason"]] += 1
    output, track = [], []
    for t,(before,batch) in enumerate(zip(rows,raw,strict=True)):
        row, replacements = [], {}
        for j,p in enumerate(before):
            key = t,j
            if key not in keep:
                row.append(p)
                continue
            row.extend(edits[key])
            if mode == "owner":
                continue
            fit, scores = decisions[key]
            members = []
            for group,score in zip(fit["groups"],scores,strict=True):
                members.append([*group.xy,list(map(list,group.sources)),max(0.,score),score,
                                "bracket" if score<0 else "support"])
            replacements[tuple(map(tuple,p["sources"]))] = members
        if legacy.trace.run.model.check_frame(row)!=legacy.trace.run.model.check_frame(before):
            raise ValueError("Nguồn thay đổi khi tách nhóm")
        log = []
        for g in batch:
            log.extend(replacements.pop(tuple(map(tuple,g[2])),[g]))
        if replacements or (Counter(tuple(map(tuple,p["sources"])) for p in row)
                            != Counter(tuple(map(tuple,g[2])) for g in log if g[3]>=0)):
            raise ValueError("Sai thành viên sau tách")
        track.append(log)
        output.append(row)
    return output,track,actions,status


def replay(a01,parent,key,entry,base,folder,params):
    folder.mkdir()
    cal,sha,rig,support = params
    start = perf_counter()
    scope,cams = source.profile(key,entry,cal,sha)
    old = parent/key
    rows = runtime.verify(old/(ARM+".json"),base["prediction"])
    original = old/(ARM+".jsonl.gz")
    raw = list(evidence.records(evidence.frozen(original, base["evidence"])))
    frames = [{o.sample.token:o for o in frame} for frame,_ in source.stream(a01,key,entry,scope,cams)]
    starts = [{k:o.start-scope.first_frame for k,o in data.items()} for data in frames]
    io = perf_counter()-start
    start = perf_counter()
    stats,cases = candidates(rows,raw,frames,starts,scope.fps,rig,support)
    times = dict(load=io,candidates=perf_counter()-start,elapsed={})
    files = {}
    for m in crossing.MODES:
        t = perf_counter()
        result,logs,actions,counts = apply(rows,raw,cases,m,scope.fps)
        times["elapsed"][m]=perf_counter()-t+times["candidates"]
        pin=runtime.write(folder/(m+".json"),result)
        stamp=runtime.write(folder/(m+"-crossing.json"),actions)
        path = folder/(m+".jsonl.gz")
        if m in ("control","owner"):
            if logs!=raw or (m=="control" and pin!=base["prediction"]):
                raise ValueError("Phân hoạch đối chứng thay đổi")
            intervals.evidence_copy(original,path,base["evidence"])
        else:
            with legacy.trace.output_trace(path) as stream:
                for batch in logs:
                    stream.write(json.dumps(batch,separators=(",",":"),allow_nan=False)+"\n")
        files[m]=dict(prediction=pin,evidence=runtime.pin(path),crossing=stamp,
                      counts=dict(stats,decisions=counts,kept=base["counts"]["kept"]))
        print(key,m,counts,flush=True)
    return dict(meta=entry["meta"],input=entry["trace"],files=files),times


def run(a01, out, parent):
    entries,base = inputs(a01,parent)
    cfg=config()
    index, timing = {},{}
    out.mkdir(exist_ok=False)
    with legacy.protected():
        stamp,cal,rig,support,_ = legacy.load()
        for key, entry in entries.items():
            index[key],timing[key] = replay(a01,parent,key,entry,base[key]["files"][ARM],out/key,
                                            (cal,stamp,rig,support))
    if inputs(a01,parent)!=(entries,base) or cfg!=config():
        raise ValueError("Đổi mã hoặc dữ liệu")
    duration = runtime.write(out/"timing.json",dict(peakBytes=peak_bytes(),results=timing))
    print(runtime.write(out/"seal.json",dict(config=cfg,index=index,timing=duration)))


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    for arg in ("a01","out","parent"):
        p.add_argument(arg,type=Path)
    run(**vars(p.parse_args()))
