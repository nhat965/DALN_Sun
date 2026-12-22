"""S04. Phát lại ngoại tuyến từng tình huống S03 trên cùng nguồn, không mở tham chiếu."""
import argparse
from collections import Counter
import json
from pathlib import Path
from time import perf_counter

from . import stress, source, legacy, stream, runtime, crossing, ownership, intervals
from . import lifted as replay
from packages.core2 import perturb, pipeline, edits, lifted
from scripts.g04_history_latency import peak_bytes, summarize

STRESS = "626203844b21e8e91217a63b275fbad457c20582eb4952ced1db8d2935d27929"
K13 = "d03243f38c5ed905a5479ee7358002040f98c82611c7825b0d7374cf5eb7c3e4"
ARMS = ("peer_duel","stable")


def config():
    return json.loads(json.dumps(dict(
        release=False, oracle=False, source=STRESS, parent=K13, trace=source.TRACE, arms=ARMS,
        pipeline=stream.settings(["control"]), k07=replay.config(), k12=crossing.config(),
        k13=ownership.config(), driver=runtime.pin(Path(__file__)), stage="post_local_post_projection",
        perturb=runtime.pin(Path(perturb.__file__)), provenance="synthetic_stress",
        physicalSyncVerified=False),sort_keys=True))


def checked(a01,root):
    original=source.index(a01)
    suite=runtime.verify(root/"S03/seal.json",STRESS)
    trial=runtime.verify(root/"K13/seal.json",K13)
    s=suite["config"]
    if (s!=json.loads(json.dumps(stress.config(s["keys"],s["cases"],s["control"])))
            or trial["config"]!=config()["k13"] or s["upstream"]!=config()["pipeline"]
            or set(s["cases"])!=set(stress.SCENARIOS) or set(original)!=set(suite["index"])
            or set(original)!=set(trial["index"])):
        raise ValueError("Sai cấu hình S03 hoặc K13")
    for key,item in original.items():
        for d in (suite,trial):
            if item["trace"]!=d["index"][key]["input"] or item["meta"]!=d["index"][key]["meta"]:
                raise ValueError("Sai phiên S03 hoặc K13")
    return original,suite,trial


def case_record(root,suite,key,name):
    entry=suite["index"][key]
    digest=entry["tests"][name]
    base=root/"S03"/key/name
    record=runtime.verify(base/"seal.json",digest)
    if (record["trace"]!=entry["input"] or record["key"]!=key or record["case"]!=name
            or record["config"]!=runtime.digest(suite["config"])
            or any(runtime.pin(base/f)!=record["results"][tag] for f,tag in
                   (("control.json","control"),("sources.jsonl.gz","sources"),("duel.json","duel")))):
        raise ValueError("Sai hồ sơ tình huống")
    return digest,record["results"]


def run_one(scope,samples,case,meta,models,folder,prior,expect):
    rig,network,topology=models
    core=pipeline.Pipeline(scope,stream.ARMS["control"],stream.retail_support(rig,network))
    stats,elapsed=Counter(),[]
    rows,groups,joint,frames,starts=[],[],[],[],[]
    start=perf_counter()
    with legacy.trace.output_trace(folder/"sources.jsonl.gz") as log:
        for t,(batch,keys) in enumerate(perturb.batches(samples,scope,case,stats)):
            log.write(json.dumps(keys,separators=(",",":"))+"\n")
            then=perf_counter()
            result=core.step(scope.first_frame+t,batch)
            rows.append(result.points())
            elapsed.append(1000*(perf_counter()-then))
            joint.append([g.point() for g,v in zip(result.groups,result.scores,strict=True) if v>=0])
            groups.append(result.evidence())
            frames.append({o.sample.token:o for o in batch})
            starts.append({o.sample.token:o.start-scope.first_frame for o in batch})
            stats["outside"]+=sum(o.sample.xy is None for o in batch)
    online=perf_counter()-start
    source_pin=runtime.pin(folder/"sources.jsonl.gz")
    online_sha=runtime.write(folder/"control.json",rows)
    if dict(stats)!=prior["counts"] or source_pin!=prior["sources"] or online_sha!=prior["control"]:
        raise ValueError("Dữ liệu hoặc đầu ra trực tuyến khác S03")
    then=perf_counter()
    peer=legacy.duel(joint,meta,topology)
    peer_time=perf_counter()-then
    then=perf_counter()
    whole=intervals.intervals.collect(rows,starts,scope.fps,whole=True)
    changed,moves,details=lifted.refine(rows,whole,[peer],scope.fps)
    offline=perf_counter()-then
    del whole,peer
    then=perf_counter()
    _,eligible=crossing.candidates(changed,groups,frames,starts,scope.fps,rig,network)
    _,_,actions,_=crossing.apply(changed,groups,eligible,"owner",scope.fps)
    final,segments=ownership.ownership.run(changed,actions,"stable",scope.fps,lifted.Config(),source.Noise().floor)
    solving=perf_counter()-then
    intervals.immutable(rows,changed)
    intervals.immutable(changed,final)
    diff=edits.delta(changed,final,scope.fps,lifted.Config())
    stored=dict(peer_duel=runtime.write(folder/"peer_duel.json",changed),
                stable=runtime.write(folder/"stable.json",final))
    if expect and (stored["peer_duel"]!=expect["control"]["prediction"]
                   or stored["stable"]!=expect["stable"]["prediction"]):
        raise ValueError("Sai nhánh sạch")
    with legacy.trace.output_trace(folder/"evidence.jsonl.gz") as f:
        for row in groups:
            f.write(json.dumps(row,separators=(",",":"),allow_nan=False)+"\n")
    diagnostics=runtime.write(folder/"decisions.json",
                              dict(moves=moves,stats=details,proofs=actions,segments=segments,transitions=diff))
    costs=dict(onlineMs=dict(summarize(elapsed),totalMs=sum(elapsed)),fpsCompute=len(elapsed)*1000/sum(elapsed),
               onlineReplay=online,peer=peer_time,lifted=offline,arbitration=solving,peakBytes=peak_bytes())
    return dict(**stored,sources=source_pin,control=online_sha,counts=stats,decisions=diagnostics,
                evidence=runtime.pin(folder/"evidence.jsonl.gz"),timing=runtime.write(folder/"timing.json",costs))


def validate_case(folder,config_sha,inputs,prior,key,name,digest):
    seal=runtime.verify(folder/"seal.json",digest)
    if (seal["config"]!=config_sha or seal["input"]!=inputs or seal["parentCase"]!=prior
            or seal["session"]!=key or seal["case"]!=name):
        raise ValueError("Sai khóa con")
    files=seal["files"]
    for n in ("control",*ARMS,"decisions","sources","timing","evidence"):
        path=folder/(n+(".jsonl.gz" if n in ("sources","evidence") else ".json"))
        if runtime.pin(path)!=files[n]:
            raise ValueError("Chứng cứ thay đổi "+n)
    return files


def run(a01,out,root,keys,cases):
    original,suite,trial=checked(a01,root)
    if (not cases or not keys or cases[0]!="clean" or len(set(cases))!=len(cases) or len(set(keys))!=len(keys)
            or not set(keys)<=set(original) or not set(cases)<=set(stress.SCENARIOS)):
        raise ValueError("Sai danh mục kiểm bền")
    cfg=config()
    cfg_pin=runtime.digest(cfg)
    out.mkdir(exist_ok=False)
    seals={}
    with legacy.protected():
        stamp,cal,rig,network,topology=legacy.load()
        for key in keys:
            entry=original[key]
            scope,cams=source.profile(key,entry,cal,stamp)
            inputs=entry["trace"]
            samples=[tuple(o.sample for o in batch) for batch,_ in source.stream(a01,key,entry,scope,cams)]
            seals[key]={}
            (out/key).mkdir()
            for name in cases:
                start=perf_counter()
                folder=out/key/name
                folder.mkdir()
                prior,record=case_record(root,suite,key,name)
                expected=trial["index"][key]["files"] if name=="clean" else None
                files=run_one(scope,samples,stress.SCENARIOS[name],entry["meta"],(rig,network,topology),
                              folder,record,expected)
                if config()!=cfg or (prior,record)!=case_record(root,suite,key,name):
                    raise ValueError("Thay mã hay nguồn")
                digest=runtime.write(folder/"seal.json",dict(config=cfg_pin,input=inputs,parentCase=prior,
                                     session=key,case=name,files=files))
                validate_case(folder,cfg_pin,inputs,prior,key,name,digest)
                seals[key][name]=digest
                print(key,name,round(perf_counter()-start,2),digest,flush=True)
            del samples
    if checked(a01,root)!=(original,suite,trial) or cfg!=config():
        raise ValueError("Sai thí nghiệm")
    print(runtime.write(out/"seal.json",dict(config=cfg,index=seals,cases=cases,release=False)))


if __name__=="__main__":
    cli=argparse.ArgumentParser(description=__doc__)
    for arg in ("a01","out","root"):
        cli.add_argument(arg,type=Path)
    cli.add_argument("--keys",nargs="+",choices=source.RECORDS,default=list(source.RECORDS))
    cli.add_argument("--cases",nargs="+",choices=stress.SCENARIOS,default=list(stress.SCENARIOS))
    run(**vars(cli.parse_args()))
