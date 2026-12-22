"""K15. Phát lại từ P01, tách luồng nhân quả và sửa mã sau phiên. Không đọc nhãn."""
import argparse
from collections import Counter
import json
from pathlib import Path
from time import perf_counter

from . import runtime, legacy, source, project, stream, intervals, crossing, guarded as k14, lifted as k07
from packages.core2 import pipeline, projection, lifted, guarded, edits
from scripts.g04_history_latency import peak_bytes, summarize

CONTROLS = {
    "live": ("K01R", "f77c33b75e706f9523d67aefe45be15a5d50d5a9d22935bbe66e9c2100c4932f", "control"),
    "offline": ("K14R", "351e10049e801a135b26d535e7537c08ce154f8c3208f889f2b083ad656b4a0a", "stable")
}


def settings(pin, modes):
    return json.loads(json.dumps(dict(
        algorithm="core2", trace=source.TRACE, oracle=False, release=False, driver=runtime.pin(Path(__file__)),
        evidenceVersion=2, controls=CONTROLS, projectionSeal=pin, projection=project.settings(),
        onlineEngine=stream.settings(["control"]), relinking=k07.config(), proposals=crossing.config(),
        arbitration=k14.config(), source="A01", latencyExcludes="detector,local,projection,io,audit",
        modes={f"{m}_{phase}":dict(online=phase=="live",wholeSession=phase=="offline",projection=m)
               for m in modes for phase in CONTROLS}),sort_keys=True))


def inputs(a01,root,pin):
    original, alternatives = project.checked(a01,root/"P01",pin)
    checks = {}
    for phase,(name,expected,arm) in CONTROLS.items():
        data = runtime.verify(root/name/"seal.json",expected)
        cfg = data["config"]
        if (cfg["trace"]!=source.TRACE or cfg["release"] is not False or cfg.get("oracle")
                or cfg["modes"][arm]["online"]!=(phase=="live") or data["index"].keys()!=original.keys()):
            raise ValueError("Sai loại đối chứng")
        checks[phase] = {}
        for key,item in data["index"].items():
            if item["meta"]!=original[key]["meta"] or item["input"]!=original[key]["trace"]:
                raise ValueError("Sai gốc đối chứng")
            checks[phase][key] = item["files"][arm]
    return original,alternatives,checks


def check(phase, actual, expect):
    keys = ("prediction","evidence","segments","transitions") if phase=="offline" else ("prediction","evidence","audit")
    if any(actual[k]!=expect[k] for k in keys) or actual["counts"]["kept"] != expect["counts"]["kept"]:
        raise ValueError("Sai đối chứng "+phase+" "+str([k for k in keys if actual[k]!=expect[k]]))


def write_line(file,data):
    file.write(json.dumps(data,allow_nan=False,separators=(",",":"))+"\n")


def refine(rows,joint,groups,frames,starts,meta,models):
    rig,network,topology = models
    hz = meta["fps"]
    solver = lifted.Config()
    begin = perf_counter()
    peer = legacy.duel(joint,meta,topology)
    one = perf_counter()
    whole = intervals.intervals.collect(rows,starts,hz,whole=True)
    changed,moves,details = lifted.refine(rows,whole,[peer],hz)
    two = perf_counter()
    _,eligible = crossing.candidates(changed,groups,frames,starts,hz,rig,network)
    _,_,actions,_ = crossing.apply(changed,groups,eligible,"owner",hz)
    plans = guarded.make_plans(changed,actions,"stable",starts,source.Noise().floor)
    final,segments = guarded.apply(changed,plans,hz,solver)
    three = perf_counter()
    intervals.immutable(rows,changed)
    intervals.immutable(changed,final)
    transitions = guarded.transitions(changed,final,hz,solver)
    direct = edits.delta(changed,final,hz,solver)
    if any(len(transitions[k])!=len(direct[k]) for k in direct):
        raise ValueError("Sai khác trong kiểm cạnh")
    proof = dict(moves=moves,stats=details,prior=edits.delta(rows,changed,hz,solver),
                 intermediate=[[p["id"] for p in row] for row in changed],
                 peer=[[p["id"] for p in row] for row in peer], proposals=actions,revision=direct)
    timing = dict(peer=one-begin,lifted=two-one,arbitration=three-two,total=three-begin)
    return final,segments,transitions,proof,timing


def replay(folder,mode,scope,entry,read,models,checks,*,transform=None):
    rig,network,_ = models
    live,offline = mode+"_live",mode+"_offline"
    core = pipeline.Pipeline(scope,stream.ARMS["control"],stream.retail_support(rig,network))
    rows,groups,joint,frames,starts = [],[],[],[],[]
    elapsed,stats = [],Counter()
    begin = perf_counter()
    trace_path,decision_path = folder/(live+".jsonl.gz"),folder/(live+"-decisions.jsonl.gz")
    with legacy.trace.output_trace(trace_path) as trace, legacy.trace.output_trace(decision_path) as events:
        for i,(old,choices) in enumerate(read):
            start = perf_counter()
            batch = (projection.apply_frame(old,choices,mode) if transform is None else
                     transform.step(scope.first_frame+i,old,choices,mode))
            result = core.step(scope.first_frame+i,batch)
            rows.append(result.points())
            elapsed.append(1000*(perf_counter()-start))
            if transform is not None:
                transform.record(scope.first_frame+i,old,batch)
            stats.update(stream.counters(result))
            stats["changedXY"] += sum(a.sample.xy!=b.sample.xy for a,b in zip(old,batch,strict=True))
            stats["observations"] += len(batch)
            joint.append([g.point() for g,v in zip(result.groups,result.scores,strict=True) if v>=0])
            groups.append(result.evidence())
            frames.append({o.sample.token:o for o in batch})
            starts.append({o.sample.token:o.start-scope.first_frame for o in batch})
            write_line(trace,groups[-1])
            write_line(events,stream.event(result))
    if len(rows)!=entry["frames"] or (mode=="control" and stats["changedXY"]):
        raise ValueError("Đổi số khung hoặc đổi vị trí đối chứng")
    stats.update(core.manager.lifecycle)
    for row in rows:
        legacy.trace.run.model.check_frame(row)
    streamed = dict(prediction=runtime.write(folder/(live+".json"),rows),evidence=runtime.pin(trace_path),
                    audit=dict(decisions=runtime.pin(decision_path)),counts=stats)
    timing = dict(compute=dict(summarize(elapsed),totalMs=sum(elapsed)),fpsCompute=len(elapsed)*1000/sum(elapsed),
                  withAuditAndRead=perf_counter()-begin)
    if mode=="control":
        check("live",streamed,checks["live"][folder.name])
    finished,log,changes,proof,extra = refine(rows,joint,groups,frames,starts,entry["meta"],models)
    output_trace = folder/(offline+".jsonl.gz")
    intervals.evidence_copy(trace_path,output_trace,streamed["evidence"])
    revised = dict(prediction=runtime.write(folder/(offline+".json"),finished),
                   evidence=runtime.pin(output_trace),counts=dict(kept=stats["kept"],changedXY=stats["changedXY"],
                   observations=stats["observations"],changed=sum(len(q["applied"]) for q in log)),
                   segments=runtime.write(folder/(offline+"-segments.json"),log),
                   transitions=runtime.write(folder/(offline+"-transitions.json"),changes),
                   decisions=runtime.write(folder/(offline+"-moves.json"),proof))
    if mode=="control":
        check("offline",revised,checks["offline"][folder.name])
    print(folder.name,mode,stats["observations"],stats["kept"],stats["changedXY"],
          streamed["prediction"][:12],revised["prediction"][:12],flush=True)
    return {live:streamed,offline:revised},{live:timing,offline:extra}


def validate_keys(keys,modes):
    if (not keys or not modes or modes[0]!="control" or not set(keys)<=source.RECORDS.keys()
            or not set(modes)<=set(projection.MODES) or len(set(keys))!=len(keys) or len(set(modes))!=len(modes)):
        raise ValueError("Sai giao thức phát lại")


def run(a01,out,root,pin,keys,modes):
    validate_keys(keys,modes)
    prior = inputs(a01,root,pin)
    original,alternatives,checks = prior
    cfg = settings(pin,modes)
    out.mkdir(exist_ok=False)
    index,timings = {},{}
    with legacy.protected():
        stamp,cal,*models = legacy.load()
        for key in keys:
            folder = out/key
            folder.mkdir()
            entry = original[key]
            scope,cams = source.profile(key,entry,cal,stamp)
            item = alternatives["index"][key]
            results,times = {},{}
            for mode in modes:
                read = project.read(a01,root/"P01",key,item,entry,scope,cams)
                files,timing = replay(folder,mode,scope,entry,read,models,checks)
                results.update(files)
                times.update(timing)
            index[key] = dict(meta=entry["meta"],input=entry["trace"],alternatives=item["alternatives"],files=results)
            timings[key] = dict(modes=times)
    if cfg!=settings(pin,modes) or prior!=inputs(a01,root,pin):
        raise ValueError("Sai mã, đầu vào hoặc đối chứng")
    clock = runtime.write(out/"timing.json",dict(peakBytes=peak_bytes(),results=timings))
    print(runtime.write(out/"seal.json",dict(config=cfg,index=index,timing=clock)))


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    for name in ("a01","out","root"):
        p.add_argument(name,type=Path)
    p.add_argument("pin")
    p.add_argument("--keys",nargs="+",choices=source.RECORDS,default=list(source.RECORDS))
    p.add_argument("--modes",nargs="+",choices=projection.MODES,default=projection.MODES)
    run(**vars(p.parse_args()))
