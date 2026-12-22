"""Chấm S04 sau niêm phong, đối chiếu đối chứng sạch và các mốc cùng người."""
import argparse
from collections import Counter
from math import isclose
from pathlib import Path
from . import offline_stress as run, runtime, score, stress_score, windows, pairs, source
from packages.core2 import edits, lifted

BASE_SCORE="1676db6c1852d070b60d7a3577eaa6da3ffdf82834b5842d6693c25ed4cce22f"
TRIAL_SCORE="2ff66bc95de1b706296ccc9fe90674cab94587ca9c6b5623d684202c6960296b"


def loss(x,y,key):
    data=stress_score.losses(x,y)
    observed=[]
    for k in ("switches","other","missing"):
        field="known_"+k if key=="63am-retail_3" and k!="switches" else k
        if x[field]>1.25*y[field]:
            observed.append(field)
    if data["delta"]["idf1"]<-.05:
        observed.append("idf1")
    if key!="63am-retail_3" and observed!=data["warnings"]:
        raise ValueError("Cảnh báo sai")
    data["observedWarnings"]=observed
    return data


def score_evidence(loc,records,eligible,ballots,series):
    totals=Counter()
    log=score.read_before(loc/"evidence.jsonl.gz")
    for frame,allowed,votes,batch in zip(log,eligible,ballots,zip(*series,strict=True),strict=True):
        live=[tuple(map(tuple,g[2])) for g in frame if g[3]>=0]
        full=[tuple(map(tuple,g[2])) for g in frame]
        seen,known,_,_,_,_=pairs.outcome(full,votes)
        active,kept,p,mixed,evaluated,_=pairs.outcome(live,votes)
        if (not seen <= {(c,z) for _,c,z,_ in allowed}
                or any([tuple(map(tuple,g["sources"])) for g in row]!=live for row in batch)):
            raise ValueError("Mất nguồn hoặc xáo trộn thứ tự sau lọc")
        totals.update(dict(input=len(seen),voted=len(known),retained=len(active),keptVoted=len(kept),
                           mixed=mixed,twoVotes=evaluated,assessedPairs=len(p),
                           different=sum(votes[a]!=votes[b] for a,b in p)))
    if totals["input"]+records["counts"]["outside"]!=records["counts"]["read"]:
        raise ValueError("Thay mẫu số chiếu")
    return totals


def assess(a01,root,folder,pin,out):
    score.audit.driver.engine.torch.set_num_threads(1)
    registered=run.checked(a01,root)
    inputs,suite,_=registered
    base=runtime.verify(root/"S03-score-metrics.json",BASE_SCORE)
    initial=runtime.verify(root/"K13-score-metrics.json",TRIAL_SCORE)
    seal=runtime.verify(folder/"seal.json",pin)
    cfg=run.config()
    check=score.settings()
    if (seal["config"]!=cfg or seal["release"] is not False or base["config"]["score"]!=check
            or base["config"]["pin"]!=run.STRESS or initial["seal"]!=run.K13 or initial["config"]!=check
            or not set(seal["index"])<=set(inputs) or len(seal["cases"])!=len(set(seal["cases"]))
            or seal["cases"][0]!="clean" or not set(seal["cases"])<=set(run.stress.SCENARIOS)):
        raise ValueError("Không cùng giao thức")
    details={}
    for key,cases in seal["index"].items():
        entry=inputs[key]
        if set(cases)!=set(seal["cases"]):
            raise ValueError("Thiếu kịch bản")
        meta,truth,tags,strict=score.metric.cohort(key)
        if meta!=entry["meta"]:
            raise ValueError("Thay đồng hồ")
        raw=[{(int(cam),z):i for cam,p in tick["detector"].items() for z,(i,_) in source.links(p).items()}
             for tick in score.read_before(a01/key/"source.jsonl.gz")]
        data=details[key]={}
        for name in seal["cases"]:
            loc=folder/key/name
            prior,parent=run.case_record(root,suite,key,name)
            files=run.validate_case(loc,runtime.digest(cfg),entry["trace"],prior,key,name,cases[name])
            if any(files[s]!=parent[s] for s in ("sources","control","counts")):
                raise ValueError("Khác bản S03")
            ticks=list(score.read_before(loc/"sources.jsonl.gz"))
            rule=run.stress.SCENARIOS[name]
            labels=stress_score.tags_on_clock(ticks,tags,rule,raw)
            votes=stress_score.tags_on_clock(ticks,strict,rule,raw)
            if name=="clean" and (labels!=tags or votes!=strict):
                raise ValueError("Sai mốc sạch")
            rows=[runtime.verify(loc/(a+".json"),files[a]) for a in ("control",*run.ARMS)]
            origins=score_evidence(loc,files,ticks,votes,rows)
            report=runtime.verify(loc/"decisions.json",files["decisions"])
            if edits.delta(rows[1],rows[2],meta["fps"],lifted.Config())!=report["transitions"]:
                raise ValueError("Sai nhật ký chuyển tiếp")
            info=runtime.verify(loc/"timing.json",files["timing"])
            n=info["onlineMs"]["n"]
            if (n!=len(ticks) or not isclose(n*1000/info["onlineMs"]["totalMs"],info["fpsCompute"])):
                raise ValueError("Tốc độ sai tổng")
            result=data[name]=dict(counts=origins,timing=info)
            for j,arm in enumerate(run.ARMS):
                prediction=rows[j+1]
                item,pair=score.evaluated(prediction,(meta,truth,labels,votes))[:2]
                m=item["metrics"]
                if (m["strictMixed"]!=origins["mixed"] or m["twoVotes"]!=origins["twoVotes"]):
                    raise ValueError("Khác thành viên đủ phiếu")
                if name=="clean":
                    old=initial["results"][key][("control","stable")[j]]
                    if any(item[k]!=old[k] for k in ("metrics","trajectories","extra")):
                        raise ValueError("Điểm sạch lệch")
                else:
                    item.update(loss(m,data["clean"][arm]["metrics"],key))
                item["recovery"]=windows.gaps(prediction,pair,votes)
                result[arm]=item
            r=result["stable"]
            print(key,name,*(round(100*result[k]["metrics"]["idf1"],3) for k in run.ARMS),
                  r.get("observedWarnings",[]),flush=True)
    if (run.checked(a01,root)!=registered or runtime.pin(folder/"seal.json")!=pin or score.settings()!=check
            or run.config()!=cfg):
        raise ValueError("Đổi nguồn khi chấm")
    code={d.__name__:runtime.pin(Path(d.__file__)) for d in (stress_score,source,windows,pairs,edits,lifted)}
    print(runtime.write(out,dict(results=details,source=pin,score=check,release=False,code=code,
                                  clean=TRIAL_SCORE,baseline=BASE_SCORE,driver=runtime.pin(Path(__file__)))))


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    for n in ("a01","root","folder","pin","out"):
        p.add_argument(n,type=str if n=="pin" else Path)
    assess(**vars(p.parse_args()))
