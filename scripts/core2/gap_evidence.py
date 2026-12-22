"""D25. Phân biệt thiếu nhãn, thiếu phiếu, chiếu, lọc và ghép sàn trong từng khoảng trống."""
import argparse
from collections import Counter, defaultdict, namedtuple
from pathlib import Path

from . import fragment_audit as master, runtime, score
from packages.core2 import lifted

D24 = "3056c0019385f064f8d416246cd891fc36282f05a8afaf5e5b27242e59165bc3"
Position = namedtuple("Position","tick xy")
REASONS = ("noReference","noVote","outside","support","floor")


def explain(actor,truth,votes,owners):
    if actor not in truth:
        return REASONS[0]
    keys = [z for z,who in votes.items() if who==actor]
    if not keys:
        return REASONS[1]
    projected = [owners[z] for z in keys if z in owners]
    if not projected:
        return REASONS[2]
    return REASONS[4] if any(projected) else REASONS[3]


def describe(t,u,a,b,history,tracks,offered,cfg,hz,offset):
    gap = u-t-1
    if gap<0 or t not in tracks[a] or u not in tracks[b]:
        raise ValueError("Sai mốc nối")
    left = Position(t,tracks[a][t])
    right = Position(u,tracks[b][u])
    proper = a!=b
    both = bool(tracks[a].keys() & tracks[b].keys()) if proper else False
    return dict(frame=t+offset,start=u+offset,gap=gap,changed=proper,
                feasible=lifted.feasible(left,right,hz,cfg),overlap=both,
                usedByOther=bool(history[a]-{offered} or history[b]-{offered}),
                ordered=max(tracks[a])<min(tracks[b]) if proper else None,
                band="adjacent" if not gap else "short" if gap<=hz else "medium" if gap<=10*hz else "long")


def diagnose(rows,evidence,inputs,prior):
    meta,truth,_,votes = inputs
    ids = sorted({p["id"] for row in truth for p in row})
    tracks,by_owner,who = defaultdict(dict),defaultdict(dict),defaultdict(set)
    visible,available = [],[]
    for t,(row,gt,groups) in enumerate(zip(rows,truth,evidence,strict=True)):
        visible.append({p["id"] for p in gt})
        kept = {tuple(z):r[3]>=0 for r in groups for z in r[2]}
        if (len(kept)!=sum(len(r[2]) for r in groups) or
                {z for z,ok in kept.items() if ok}!={tuple(z) for p in row for z in p["sources"]}):
            raise ValueError("Đổi nguồn sau lọc")
        available.append(kept)
        for p in row:
            if t in tracks[p["id"]]:
                raise ValueError("Trùng mã trong khung")
            tracks[p["id"]][t] = master.point(p)
        for j,person in score.metric.audit.matches(row,gt,t).items():
            gid = row[j]["id"]
            by_owner[person][t] = gid
            who[gid].add(person)
    report = {}
    summary = defaultdict(Counter)
    cfg = lifted.Config()
    for idx,person in enumerate(ids,1):
        name = f"P{idx:02d}"
        expected = prior["people"][name]
        history = list(by_owner[person].items())
        records = []
        for (t,a),(u,b) in zip(history,history[1:]):
            if a==b and u==t+1:
                continue
            result = describe(t,u,a,b,who,tracks,person,cfg,meta["fps"],meta["start"])
            stages = Counter(explain(person,visible[j],votes[j],available[j]) for j in range(t+1,u))
            if stages.total()!=result["gap"]:
                raise ValueError("Sai mẫu số")
            result["reasons"] = stages
            records.append(result)
            level = ("change_" if result["changed"] else "same_")+result["band"]
            summary[level].update(stages)
            summary[level].update(events=1,gap=result["gap"],feasible=int(result["feasible"]),
                                  overlap=int(result["overlap"]),other=int(result["usedByOther"]))
        events = [(s["frame"],s["start"]) for s in records if s["changed"]]
        if (events!=[(s["last"],s["start"]) for s in expected["events"]] or
                len(history)!=expected["primary"]+expected["loss"]):
            raise ValueError("Sai biên đổi mã")
        report[name] = records
    for field,items in summary.items():
        if items["gap"]!=sum(items[k] for k in REASONS):
            raise ValueError("Sai tổng nguyên nhân "+field)
    return dict(summary=summary,people=report)


def run(a01,root,out):
    def frozen():
        return dict(driver=runtime.pin(Path(__file__)),code={m.__name__:runtime.pin(Path(m.__file__))
                    for m in (master,lifted)},previous=D24)
    lock = frozen()
    anchor = master.inputs(a01,root)
    _,seal,_,name,arm = anchor
    trace = runtime.verify(root/"D24-report.json",D24)
    if trace["release"] is not False or trace["config"]["driver"]!=runtime.pin(Path(master.__file__)):
        raise ValueError("Sửa D24")
    results = {}
    for k,v in seal["index"].items():
        files = v["files"][arm]
        rows = runtime.verify(root/name/k/(arm+".json"),files["prediction"])
        path = root/name/k/(arm+".jsonl.gz")
        labels = score.metric.cohort(k)
        if runtime.pin(path)!=files["evidence"] or labels[0]!=v["meta"]:
            raise ValueError("Sai phiên hoặc dữ liệu nhóm")
        results[k] = diagnose(rows,score.read_before(path),labels,trace["results"][k])
        if runtime.pin(path)!=files["evidence"]:
            raise ValueError("Đổi bằng chứng")
        print(k,{b:(v["events"],v["gap"],v["noReference"],v["feasible"])
                 for b,v in results[k]["summary"].items()},flush=True)
    if frozen()!=lock or master.inputs(a01,root)!=anchor:
        raise ValueError("Thay mã hoặc dữ liệu")
    print(runtime.write(out,dict(config=lock,release=False,results=results)))


if __name__=="__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    for name in ("a01","root","out"):
        cli.add_argument(name,type=Path)
    run(**vars(cli.parse_args()))
