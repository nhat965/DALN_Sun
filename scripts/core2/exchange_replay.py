"""K18. Nhân quả tới hết khung hiện tại, sau đó sắp lại mã ở đường ngoại tuyến riêng."""
import argparse
from collections import Counter
from pathlib import Path
from time import perf_counter

from packages.core2 import affinity, exchange, reassign
from . import affinity_data as io, chain, intervals, legacy, runtime, source, stream, edge_model
from scripts.g04_history_latency import summarize, peak_bytes

TRAINER = "1078038eb1690e7901a8245d31548a9301e22be9ebc560b27840532e2ec95941"
TARGETS = "2f6ad50616edb10e40e79d09606e3fd25a74cb0b2f698eb8eb198559818c782e"
FITS = {"retail0-c":"a7f4b2cd31f2c0494c5007dafb07e08d05b15630245cce69c24663f41c4e6cfc",
        "64am-retail_1":"a654f3737ba9014f5430de0da80c6395678e22f8329c4a5f24b97514c9ed032b"}
FOLDERS = {"retail0-c":"K18-fit-A","64am-retail_1":"K18-fit-B"}


def config():
    spec = chain.settings(None,reassign.MODES)
    modes = {}
    for name,desc in spec["modes"].items():
        level = desc.pop("projection")
        modes[name] = dict(desc,correction=level,projection="original")
    return dict(spec,modes=modes,driver=runtime.pin(Path(__file__)),chain=spec["driver"],pilot=False,
                change="fixed-support-v1",affinity=io.config(),fits=FITS,trainer=TRAINER,targets=TARGETS,
                policy=runtime.pin(Path(reassign.__file__)),exchange=runtime.pin(Path(exchange.__file__)),
                exclusions=["detector","local","projection","io","audit","offline"])


def load(root,key,records):
    train = edge_model.fold(key)
    fit = runtime.verify(root/FOLDERS[train]/"fit.json",FITS[train])
    if (fit!=runtime.verify(root/(FOLDERS[train]+"-repeat")/"fit.json",FITS[train]) or
            runtime.pin(Path(__file__).with_name("fit_affinity.py"))!=TRAINER):
        raise ValueError("Hệ số chưa tái lập")
    return io.verify_model(fit,key,records,io.config(),TRAINER,TARGETS)


def inputs(a01,root):
    controls = {}
    original,geometry,base = io.anchors(a01,root)
    for phase,(folder,pin,arm) in chain.CONTROLS.items():
        parent = runtime.verify(root/folder/"seal.json",pin)
        for k,item in original.items():
            entry = parent["index"][k]
            if (entry["meta"]!=item["meta"] or entry["input"]!=item["trace"]
                    or parent["config"]["modes"][arm]["online"]!=(phase=="live")):
                raise ValueError("Sai đối chứng phiên")
            controls.setdefault(k,{})[phase] = entry["files"][arm]
            if controls[k][phase]["evidence"]!=base[k]["files"]["control"]["evidence"]:
                raise ValueError("Sai nhóm gốc")
        if parent["config"]["release"] is not False or parent["config"].get("oracle"):
            raise ValueError("Sai vai trò đối chứng")
    fits = {k:load(root,k,original) for k in original}
    return original,geometry,controls,fits


def replay(folder,scope,cams,geometry,entry,observations,fit,mode,models,checks):
    start = perf_counter()
    live,offline = mode+"_live",mode+"_offline"
    engine = reassign.Policy(scope,mode,None if mode=="control" else fit["past" if mode=="steady" else mode])
    support = stream.retail_support(*models[:2])
    extractor = affinity.Features(scope,cams,**geometry)
    raw,rows,joint,frames,starts,elapsed = [],[],[],[],[],[]
    stats = Counter()
    paths = [folder/(live+suffix+".jsonl.gz") for suffix in ("","-decisions","-exchange")]
    with (legacy.trace.output_trace(paths[0]) as trace, legacy.trace.output_trace(paths[1]) as decisions,
          legacy.trace.output_trace(paths[2]) as ledger):
        for tick,(frame,_) in enumerate(observations,scope.first_frame):
            begin = perf_counter()
            initial = extractor.step(tick,frame,support)
            choices = reassign.proposals(initial) if mode!="control" else ()
            result,evidence = engine.step(initial,choices,support)
            row = result.points()
            elapsed.append(1000*(perf_counter()-begin))
            rows.append(row)
            raw.append(result.evidence())
            joint.append([g.point() for g,v in zip(result.groups,result.scores,strict=True) if v>=0])
            frames.append({o.sample.token:o for o in frame})
            starts.append({o.sample.token:o.start-scope.first_frame for o in frame})
            stats.update(stream.counters(result))
            stats.update(observations=len(frame),changedXY=0,options=len(choices),tests=evidence["tested"],
                         denied=evidence["denied"],exchangeFallback=int(evidence["fallback"]),
                         changedGroups=sum(a.sources!=b.sources for a,b in zip(initial.groups,result.groups,strict=True)))
            stats.update("move_"+z[-1] for z in evidence["proposals"])
            for log,value in ((trace,raw[-1]),(decisions,stream.event(result)),(ledger,evidence)):
                chain.write_line(log,value)
    if (len(rows)!=entry["frames"] or stats["changedGroups"]!=stats["move_applied"]*2
            or stats["kept"]!=checks["live"]["counts"]["kept"] or stats["changedXY"]):
        raise ValueError("Khác số nguồn, khung hoặc tọa độ")
    for row in rows:
        legacy.trace.run.model.check_frame(row)
    stats.update(engine.manager.lifecycle)
    streamed = dict(prediction=runtime.write(folder/(live+".json"),rows),evidence=runtime.pin(paths[0]),
                    audit=dict(decisions=runtime.pin(paths[1])),exchange=runtime.pin(paths[2]),counts=stats)
    timing = dict(compute=dict(summarize(elapsed),totalMs=sum(elapsed)),fpsCompute=len(elapsed)*1000/sum(elapsed),
                  withAuditAndRead=perf_counter()-start)
    if mode=="control":
        chain.check("live",streamed,checks["live"])
    finished,log,changes,proof,extra = chain.refine(rows,joint,raw,frames,starts,entry["meta"],models)
    intervals.evidence_copy(paths[0],folder/(offline+".jsonl.gz"),streamed["evidence"])
    revised = dict(prediction=runtime.write(folder/(offline+".json"),finished),evidence=streamed["evidence"],
                   counts=dict(kept=stats["kept"],changedXY=0,observations=stats["observations"],
                               changed=sum(len(q["applied"]) for q in log)),
                   segments=runtime.write(folder/(offline+"-segments.json"),log),
                   transitions=runtime.write(folder/(offline+"-transitions.json"),changes),
                   decisions=runtime.write(folder/(offline+"-moves.json"),proof))
    if mode=="control":
        chain.check("offline",revised,checks["offline"])
    extra["auditTotal"] = perf_counter()-start
    print(folder.name,mode,stats["move_applied"],stats["denied"],stats["exchangeFallback"],
          streamed["prediction"][:12],revised["prediction"][:12],flush=True)
    return {live:streamed,offline:revised},{live:timing,offline:extra}


def run(a01,out,root):
    cfg = config()
    context = inputs(a01,root)
    records,geometry,controls,fit = context
    out.mkdir(exist_ok=False)
    index,timings = {},{}
    with legacy.protected():
        stamp,cal,*models = legacy.load()
        for k,item in records.items():
            scope,cams = source.profile(k,item,cal,stamp)
            folder = out/k
            folder.mkdir()
            result,times = {},{}
            for mode in reassign.MODES:
                frames = source.stream(a01,k,item,scope,cams)
                pair,timing = replay(folder,scope,cams,geometry,item,frames,fit[k],mode,models,controls[k])
                result.update(pair)
                times.update(timing)
            if result.keys()!=cfg["modes"].keys():
                raise ValueError("Thiếu nhánh")
            index[k] = dict(meta=item["meta"],input=item["trace"],fit=FITS[edge_model.fold(k)],files=result)
            timings[k] = dict(modes=times)
    if context!=inputs(a01,root) or cfg!=config() or index.keys()!=source.RECORDS.keys():
        raise ValueError("Thay đổi đầu vào, mã hoặc thiếu phiên")
    lock = runtime.write(out/"timing.json",dict(results=timings,peakBytes=peak_bytes()))
    print(runtime.write(out/"seal.json",dict(config=cfg,index=index,timing=lock)))


if __name__=="__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    for name in ("a01","out","root"):
        cli.add_argument(name,type=Path)
    run(**vars(cli.parse_args()))
