"""D22B. Kiểm các cặp riêng ở từng bước quyết định và phần thiếu phiếu trong thay đổi."""
import argparse
from collections import Counter, defaultdict
from itertools import combinations
from pathlib import Path

from . import edge_reliability as quality, exchange_checks, runtime, score

AUDIT = "c32eb18a2a4f9f79b474de759cac209165355b73e409e9250c16159c67449608"
DELTA = "dcb0f61c11a0467d6bb17b04cb07da25c42f02a9b013974fea25abd5e595c0d6"
LEVELS = ("available","positive","proposed","chosen")


def replacement(removed,inserted):
    """Điều kiện đồng thời. Không đủ để kết luận cạnh mới thay thế một cạnh cụ thể."""
    old = removed["fp"]>0 and inserted["unknown"]>0 and not inserted["tp"]
    net = old and removed["fp"]>inserted["fp"]
    return Counter(legacy=int(old),netWithUnknown=int(net),
                   noNewError=int(net and not inserted["fp"]),alsoAddsError=int(net and inserted["fp"]))


def frame(raw,tags,measures,counters):
    scores = {tuple(map(tuple,k)):q for k,q in raw["scores"]}
    if len(scores)!=len(raw["scores"]):
        raise ValueError("Cạnh trùng")
    groups = [tuple(map(tuple,b)) for b in raw["base"]]
    def links(blocks):
        return {edge for block in blocks for edge in combinations(block,2)}
    which = defaultdict(set)
    used = set()
    for i,j,rank,after,fp,tp,decision in raw["proposals"]:
        before = links((groups[i],groups[j]))
        after = links([tuple(map(tuple,b)) for b in after])
        old,new = before-after,after-before
        if (not old or not new or not (old|new)<=scores.keys() or rank not in (1,2)
                or decision not in ("applied","candidate","wait","risk")
                or ((fp>0 and tp>=0)!=(decision!="risk"))):
            raise ValueError("Sai đề xuất")
        stop = {"risk":1,"wait":2,"candidate":3,"applied":4}[decision]
        for stage in LEVELS[:stop]:
            which[stage,"inside"].update(old)
            which[stage,"between"].update(new)
        if decision=="applied":
            if {i,j}&used:
                raise ValueError("Áp dụng trùng")
            used.update((i,j))
            counters.update(quality.effect(before,after,tags))
            counters.update(replacement(quality.types(old,tags),quality.types(new,tags)))
    for group,items in which.items():
        for a,b in sorted(items):
            q = scores[a,b]
            measures[group].append((q,int(tags[a]==tags[b]) if a in tags and b in tags else None))


def report(values):
    data = [(q,v) for q,v in values if v is not None]
    total = len(data)
    return dict(quality.measure(data),eligible=len(values),unknown=len(values)-total,
                meanScore=sum(q for q,v in data)/total if total else None,
                sameRate=sum(v for q,v in data)/total if total else None)


def check(result,established,old,pair):
    for field in ("operations","full","netGain","proven","strict","worsened","changedKnown",
                  "replacedByUnknown","lostTP","addedTP","removedFP","addedFP","removedUnknown","addedUnknown"):
        if result[field]!=old.get(field,0):
            raise ValueError("Khác bằng chứng D22 "+field)
    for kind,col in (("correct","tp"),("wrong","fp")):
        trans = pair["transitions"][kind]
        for direction,step in (("inside","linked-apart"),("between","apart-linked")):
            data = established["chosen"][direction]
            n = data["same"] if col=="tp" else data["n"]-data["same"]
            if n!=trans.get(step,0):
                raise ValueError("Khác D23")
    if (result["legacy"]!=result["replacedByUnknown"] or result["netWithUnknown"]>result["legacy"]
            or result["netWithUnknown"]!=result["noNewError"]+result["alsoAddsError"]):
        raise ValueError("Không khớp định nghĩa")
    for name in ("inside","between"):
        for a,b in zip(LEVELS,LEVELS[1:]):
            if any(established[a][name][k]<established[b][name][k] for k in ("eligible","n","unknown","same")):
                raise ValueError("Sai các tầng con")


def run(a01,root,out):
    paths = [Path(m.__file__) for m in (quality,exchange_checks)]+[Path(__file__)]
    cfg = dict(driver=[runtime.pin(p) for p in paths],prior=AUDIT,delta=DELTA)
    ref = runtime.verify(root/"D22-report.json",AUDIT)
    diff = runtime.verify(root/"D23-report.json",DELTA)
    folder = root/"K18"
    trial = runtime.verify(folder/"seal.json",ref["config"]["seal"])
    exchange_checks.check(a01,root,folder,trial)
    if (diff["seal"]!=ref["config"]["seal"] or diff["metric"]!=ref["config"]["metric"]
            or ref["config"]["quality"]!=cfg["driver"][0]
            or diff["score"]!=score.settings() or diff["release"] or ref["release"]):
        raise ValueError("Khác nguồn đối chiếu")
    results = {}
    for key,item in trial["index"].items():
        meta,_,_,votes = score.metric.cohort(key)
        if meta!=item["meta"]:
            raise ValueError("Đổi phiên")
        decisions = {}
        for mode,old in ref["results"][key]["changes"].items():
            measures,counters = defaultdict(list),Counter()
            data = score.read_before(folder/key/(mode+"_live-exchange.jsonl.gz"))
            for tick,(raw,labels) in enumerate(zip(data,votes,strict=True),meta["start"]):
                if tick!=raw["frame"]:
                    raise ValueError("Sai thời điểm")
                frame(raw,labels,measures,counters)
            parts = {s:{d:report(measures[s,d]) for d in ("inside","between")} for s in LEVELS}
            check(counters,parts,old,diff["results"][key][mode])
            decisions[mode] = dict(strata=parts,changes=counters)
        results[key] = decisions
        print(key,[(m,v["changes"]["legacy"],v["changes"]["netWithUnknown"]) for m,v in decisions.items()],
              flush=True)
    exchange_checks.check(a01,root,folder,trial)
    if cfg["driver"]!=[runtime.pin(p) for p in paths]:
        raise ValueError("Thay chương trình")
    print(runtime.write(out,dict(config=cfg,release=False,results=results)))


if __name__=="__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for item in ("a01","root","out"):
        p.add_argument(item,type=Path)
    run(**vars(p.parse_args()))
