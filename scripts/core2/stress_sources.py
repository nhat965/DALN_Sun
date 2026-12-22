"""D29. Tính đủ của luồng đầu vào S05 và số cơ hội quan sát hai khung liền kề."""
import argparse
from collections import Counter
from pathlib import Path

from . import runtime, source, legacy, stress, stress_stable as trial, stress_stable_score as scoring, score
from packages.core2 import perturb, observations

S05 = "ea501486f2322a71d8393f80a342c27b957b2902a7ead08995b29f5993bf6900"
SCORED = "d77bff976b7f398ac2cbbe4cd7f19822e2797c0019c9e9acdb89c51ce64dcc25"


def audit_sources(samples,scope,case,logged,mapping):
    if len(logged)!=len(samples) or len(samples)!=len(mapping):
        raise ValueError("Sai số khung")
    starts = trial.clocks(logged,mapping,case)
    stats,by_camera = Counter(),Counter()
    fresh = perturb.batches(samples,scope,case,stats)
    count = 0
    for t,((frame,expected),actual,opened) in enumerate(zip(fresh,logged,starts,strict=True)):
        current = {o.sample.token:o.start-scope.first_frame for o in frame}
        if (any(o.frame!=t+scope.first_frame or o.scope!=scope for o in frame)
                or current!=opened or len(frame)!=len(actual)
                or any(tuple(a)!=e or any(type(v)!=type(w) for v,w in zip(a,e,strict=True))
                       for a,e in zip(actual,expected,strict=True))):
            raise ValueError("Nguồn thiếu hoặc thừa, sai thứ tự, mốc hoặc phát hiện")
        if (not case.shift and not case.blind and not case.dropout and
                {o.sample.token for o in frame}!={s.token for s in samples[t] if s.camera not in case.off}):
            raise ValueError("Thiếu nguồn ở camera hoạt động")
        by_camera.update(o.sample.camera for o in frame)
        count += len(frame)
    if stats["read"]!=count or sum(by_camera.values())!=count:
        raise ValueError("Lệch tổng dòng nguồn")
    return dict(frames=len(samples),stats=stats,cameras=by_camera)


def adjacent(rows,hits,metrics):
    last,opportunities,observed,changed = {},0,0,0
    for row,match in zip(rows,hits,strict=True):
        current = {person:row[i]["id"] for i,person in match.items()}
        if len(current)!=len(match) or len(current)!=len(set(current.values())):
            raise ValueError("Gán lặp")
        observed += len(current)
        shared = last.keys() & current.keys()
        opportunities += len(shared)
        changed += sum(last[a]!=current[a] for a in shared)
        last = current
    if observed!=metrics["tp"] or changed!=metrics["switches"]:
        raise ValueError("Không khớp số lần đổi")
    return dict(matches=observed,adjacent=opportunities,switches=changed,
                conditionalPer1000=1000*changed/opportunities if opportunities else None)


def check(a01,root,key,item,state,stamps,scores,cal,pin):
    with legacy.protected():
        scope,cams = source.profile(key,item,cal,pin)
        mapping = trial.mapping(a01,key)
        samples = [tuple(o.sample for o in batch) for batch,_ in source.stream(a01,key,item,scope,cams)]
        summaries = {}
        for name,case in stress.SCENARIOS.items():
            folder,files,_ = trial.base_case(root,key,name,state)
            logged = list(trial.records(folder/"sources.jsonl.gz"))
            summary = audit_sources(samples,scope,case,logged,mapping)
            if any(v!=files["counts"].get(k,0) for k,v in summary["stats"].items()):
                raise ValueError("Tổng khác sổ S04")
            summaries[name] = summary
    del samples,mapping,logged
    meta,truth,_,_ = score.metric.cohort(key)
    if item["meta"]!=meta:
        raise ValueError("Sai mốc phiên")
    for name,s in summaries.items():
        rows = runtime.verify(root/"S05"/key/name/"stable.json",stamps[name]["prediction"])
        hits = (score.metric.audit.matches(r,ref,t) for t,(r,ref) in enumerate(zip(rows,truth,strict=True)))
        s["switchRate"] = adjacent(rows,hits,scores[name]["metrics"])
    print(key,len(summaries),sum(s["frames"] for s in summaries.values()),summaries["off_4"]["switchRate"],flush=True)
    return summaries


def run(a01,root,out):
    def lock():
        raw,state = scoring.verify(a01,root,root/"S05",S05)
        table = runtime.verify(root/"S05-score-metrics.json",SCORED)
        if (table["config"]["pin"]!=S05 or table["config"]["score"]!=score.settings()
                or table["config"]["driver"]!=runtime.pin(Path(scoring.__file__)) or table["release"]):
            raise ValueError("Sai nguồn chấm")
        return raw,state,table
    def spec():
        return dict(driver=runtime.pin(Path(__file__)),trial=S05,scored=SCORED,
                    code={m.__name__:runtime.pin(Path(m.__file__)) for m in
                          (source,stress,trial,scoring,score,perturb,observations)})
    cfg = spec()
    raw,state,table = lock()
    with legacy.protected():
        pin,cal,*_ = legacy.load()
    result = {}
    for k,entry in state[0].items():
        result[k] = check(a01,root,k,entry,state,raw["index"][k],table["results"][k],cal,pin)
    if cfg!=spec() or lock()!=(raw,state,table):
        raise ValueError("Sai niêm phong sau đọc")
    print(runtime.write(out,dict(config=cfg,release=False,results=result)))


if __name__=="__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for k in ("a01","root","out"):
        p.add_argument(k,type=Path)
    run(**vars(p.parse_args()))
