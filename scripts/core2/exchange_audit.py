"""D22. Xét từng cạnh và thay đổi theo phiếu D16 sau khi đã khóa cả hai đường dự đoán."""
import argparse
from collections import Counter
from math import dist
from pathlib import Path

from packages.core2 import affinity, exchange, reassign
from . import edge_reliability as quality, exchange_replay as replay, exchange_checks as checks
from . import gate, legacy, runtime, score, source, stream

ARMS = reassign.MODES[1:]


def inspect(initial,choices,mode,result,observed,expected,tags):
    """So khớp nhật ký và kiểm riêng từng phép sửa, kể cả cặp thiếu phiếu."""
    if (runtime.digest(observed)!=runtime.digest(expected) or expected["frame"]!=initial.frame or
            [k for k,_ in observed["scores"]]!=sorted(initial.features) or
            len(choices)!=len(observed["proposals"]) or
            tuple(v>=0 for v in result.scores)!=tuple(v>=0 for v in initial.logits)):
        raise ValueError("Sai bằng chứng quyết định hoặc thay dấu support")
    counters = Counter(frames=1,options=len(choices),denied=observed["denied"],tested=observed["tested"],
                       fallback=int(observed["fallback"]))
    chosen = []
    for op,record in zip(choices,observed["proposals"],strict=True):
        if record[:4]!=[op.left,op.right,op.rank,op.after]:
            raise ValueError("Thay đổi chỉ mục đề xuất")
        if record[-1]!="applied":
            continue
        old,new = op.pairs("before"),op.pairs("after")
        if (not record[4]>0 or record[5]<0 or not (old|new)<=initial.features.keys()
                or op.left not in initial.live or op.right not in initial.live):
            raise ValueError("Vi phạm miền động tác")
        chosen.append(op)
        counters.update(quality.effect(old,new,tags))
        counters["swap" if op.rank==1 else "move"] += 1
    final = exchange.apply(initial.blocks,chosen)
    if final!=tuple(g.sources for g in result.groups):
        raise ValueError("Khác thành viên đã áp dụng")
    for a,b in zip(initial.groups,result.groups,strict=True):
        if a.sources!=b.sources:
            counters["changed"] += 1
        if a.xy!=b.xy:
            counters["centers"] += 1
            counters["shiftSum"] += dist(a.xy,b.xy)
    if counters["changed"]!=2*len(chosen) or counters["centers"]>counters["changed"]:
        raise ValueError("Số nhóm hoặc tâm bất thường "+mode)
    return counters


def evaluate(a01,folder,key,item,geometry,fit,prior,models,labels,metrics,files):
    stamp,cal,rig,network = models
    meta,truth,_,votes = labels
    if meta!=item["meta"]:
        raise ValueError("Thiếu thông tin phiên")
    names = {a:f"P{i+1:02d}" for i,a in enumerate(sorted({p["id"] for row in truth for p in row}))}
    scope,cams = source.profile(key,item,cal,stamp)
    reader = source.stream(a01,key,item,scope,cams)
    support = stream.retail_support(rig,network)
    extract = affinity.Features(scope,cams,**geometry)
    bins = {m:quality.Calibration() for m in affinity.SETS}
    totals = {m:Counter() for m in ARMS}
    policies = {m:reassign.Policy(scope,m,fit["past" if m=="steady" else m]) for m in ARMS}
    base = score.read_before(folder/"control_live.jsonl.gz")
    logs = [zip(*(score.read_before(folder/(m+"_live"+tail+".jsonl.gz"))
                  for tail in ("","-exchange","-decisions")),strict=True) for m in ARMS]
    for t,((data,_),tags,ref,*details) in enumerate(zip(reader,votes,base,*logs,strict=True),scope.first_frame):
        initial = extract.step(t,data,support)
        if initial.evidence()!=ref:
            raise ValueError("Thay nhóm gốc")
        owner = {z:i for i in initial.live for z in initial.groups[i].sources}
        if set(initial.features)!={pair for pair in initial.eligible if all(z in owner for z in pair)}:
            raise ValueError("Thiếu cặp hợp lệ")
        choices = reassign.proposals(initial)
        rivals = sorted({tuple(sorted((owner[a],owner[b]))) for a,b in initial.features if owner[a]!=owner[b]})
        exhaustive = {c for i,j in rivals for c in exchange.enumerate_cuts(i,j,initial.blocks[i],initial.blocks[j])
                      if c.rank<=2 and c.pairs("after")<=initial.features.keys()}
        if set(choices)!=exhaustive or len(choices)!=len(exhaustive):
            raise ValueError("Sai lân cận")
        past = None
        for mode,(groups,expected,decisions) in zip(ARMS,details,strict=True):
            result,observed = policies[mode].step(initial,choices,support)
            if (result.evidence()!=groups or runtime.digest(stream.event(result))!=runtime.digest(decisions)
                    or mode=="steady" and observed["scores"]!=past):
                raise ValueError("Đổi vị trí, logit hoặc gán mã")
            if mode=="past":
                past = observed["scores"]
            if mode in bins:
                bins[mode].add(dict(observed["scores"]),owner,tags,names)
            totals[mode].update(inspect(initial,choices,mode,result,observed,expected,tags))
    original = metrics["control_live"]["association"]["after"]
    reports = {mode:bank.report(prior) for mode,bank in bins.items()}
    for m in ARMS:
        z = totals[m]
        arm = m+"_live"
        ref = files[arm]["counts"]
        q = reports[m if m!="steady" else "past"]["inside"]
        current = metrics[arm]["association"]["after"]
        if (z["frames"]!=item["frames"] or q["same"]!=original["tp"] or q["n"]-q["same"]!=original["fp"]
                or original["fp"]-z["removedFP"]+z["addedFP"]!=current["fp"]
                or original["tp"]-z["lostTP"]+z["addedTP"]!=current["tp"]
                or z["operations"]!=ref.get("move_applied",0) or z["changed"]!=ref["changedGroups"]
                or any(z[k]!=ref[v] for k,v in (("options","options"),("denied","denied"),
                       ("tested","tests"),("fallback","exchangeFallback")))):
            raise ValueError("Không khớp cặp D16 hoặc tổng động tác")
    print(key,[(m,v["operations"],v["proven"],v["worsened"]) for m,v in totals.items()],flush=True)
    return dict(edges=reports,changes=totals)


def run(a01,root,out,pin,metric):
    folder = root/"K18"
    def locked():
        seal = runtime.verify(folder/"seal.json",pin)
        records,geometry,_,fit = checks.check(a01,root,folder,seal)
        stats = runtime.verify(root/"K18-score-metrics.json",metric)
        if (stats["seal"]!=pin or stats["config"]!=score.settings() or stats["release"] is not False or
                stats["results"].keys()!=records.keys()):
            raise ValueError("Đổi bộ chấm")
        spec = dict(driver=runtime.pin(Path(__file__)),checks=runtime.pin(Path(checks.__file__)),
                    quality=runtime.pin(Path(quality.__file__)),metric=metric,seal=pin)
        return seal,records,geometry,fit,stats["results"],spec
    freeze = locked()
    seal,records,geometry,fit,metrics,spec = freeze
    results = {}
    with legacy.protected():
        models = legacy.load()[:4]
    for k,item in records.items():
        labels = score.metric.cohort(k)
        train = replay.edge_model.fold(k)
        weight = runtime.verify(root/replay.FOLDERS[train]/"fit.json",replay.FITS[train])
        prior = weight["same"]/weight["voted"]
        with legacy.protected():
            results[k] = evaluate(a01,folder/k,k,item,geometry,fit[k],prior,models,labels,metrics[k],
                                  seal["index"][k]["files"])
    if freeze!=locked():
        raise ValueError("Thay đổi nguồn")
    print(runtime.write(out,dict(config=spec,release=False,results=results)))


if __name__=="__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for key in ("a01","root","out","pin","metric"):
        p.add_argument(key,type=str if key in ("pin","metric") else Path)
    run(**vars(p.parse_args()))
