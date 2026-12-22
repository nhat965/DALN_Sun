"""D12 · Bằng chứng cục bộ tại biên đổi Global ID, chỉ xuất tổng."""
import argparse
from collections import Counter,defaultdict
import json
from pathlib import Path
import sys

if __name__=="__main__":
    sys.path[:0]=[str(Path(__file__).resolve().parents[1]/".tools"/s) for s in ("ss-cu121","ss-box-test")]

from scripts import g04_flow_score as check
from scripts.simulation.market_ai_release import sha,require

PARENTS={"T20":("313ead582f4509093927226cf2cc21e1e7c7a0fb5e94feb693c44c3489b03cd9",
                "2e5dad151b52b880d75c95f371c7fc5818626f37c66aaf342a294b1bae89a953",("duel","id5","id5_gap")),
         "T34":("ea178a1022b4128d7642891cc84492a1fad442372f8c3775a01a948fa8209462",
                "53c2257ea75cfa961b97fd8c17a7386aad7080d3dad976b296543c4267a203aa",("context_union","seen"))}
FLOW="a854db97c9773b2759c8bb44cec2f51ee716abe5886738247494ff7057fd4b77"
PAIRS="06de85ccd393d3a490872355dffdd4479c2d82e81666ecd7bda3895d0ef367df"


def evidence(folder,record,local,tags,boxes):
    n=len(tags)
    unique=[{} for _ in range(n)]
    pair=[defaultdict(set) for _ in range(n)]
    for cam,stream in local.items():
        path=folder/f"C{cam}.jsonl"
        require(sha(path)==record["files"][str(cam)],"Khác dự đoán hộp")
        for i,row in enumerate(stream):
            for idx,ref in check.unique(row,cam,tags[i]).items():
                unique[i][cam,row[idx][0]]=ref
        require(check.score_file(path,cam,stream,tags)==boxes[str(cam)],"Đối chiếu T37 sai")
        with path.open(encoding="utf-8") as handle:
            for line in handle:
                data=json.loads(line)
                if data["lag"]!=1:
                    continue
                t=data["t"]
                for mode in ("raw","flow","both"):
                    for i,j in data[mode]:
                        pair[t][mode].add(((cam,stream[t-1][i][0]),(cam,stream[t][j][0])))
        require(sha(path)==record["files"][str(cam)],"Nguồn đổi khi chấm")
    return unique,pair


def classify(ref,a,b,left,right,votes,links,targets,t,h):
    before,after=set(map(tuple,a["sources"])),set(map(tuple,b["sources"]))
    marks=[votes[j].get(k) for items,j in ((before,t-1),(after,t)) for k in items]
    conflict=any(v is not None and v!=ref for v in marks)
    supported={(p,q) for p in before for q in after if p[0]==q[0]
               and votes[t-1].get(p)==votes[t].get(q)==ref}
    same={(p,q) for p,q in supported if p==q}
    joint=links.get("both",set()) & same
    old,new=a["id"],b["id"]
    coexisting=old in right or new in left
    repeated=False
    for j in range(t+1,min(t+h+1,len(targets))):
        future=targets[j].get(ref)
        if future is None or future["id"] not in (old,new):
            break
        if future["id"]==old:
            repeated=True
            break
    return dict(total=True,shared=bool(before&after),sameLocal=bool(same),
                changedOnly=bool(supported and not same),noSupportedPair=not supported,
                differentCamera=set(p[0] for p in before).isdisjoint(q[0] for q in after),
                sameLocalAndBoth=bool(joint),twoLocalAndBoth=len(joint)>=2,
                localizedConflict=conflict,unresolved=not conflict and None in marks,
                completeAgreement=not conflict and None not in marks,coexisting=coexisting,
                backInSecond=repeated,overlapReturn=coexisting and repeated,
                supportedCoexist=bool(joint) and coexisting,
                clearReturn=bool(joint) and repeated and not conflict,
                clearTransfer=bool(joint) and not coexisting and not conflict and None not in marks)


def measure(frames,truth,votes,links,hz):
    targets=[]
    for t,(row,refs) in enumerate(zip(frames,truth,strict=True)):
        pairs=check.audit.matches(row,refs,t)
        targets.append({str(k):row[i] for i,k in pairs.items()})
        require(len(targets[-1])==len(pairs),"Trùng khóa tham chiếu")
    counts=Counter()
    grouped=Counter()
    for t in range(1,len(frames)):
        left,right=({p["id"] for p in frames[j]} for j in (t-1,t))
        for ref in targets[t-1].keys()&targets[t].keys():
            a,b=targets[t-1][ref],targets[t][ref]
            if a["id"]==b["id"]:
                continue
            flags=classify(ref,a,b,left,right,votes,links[t],targets,t,hz)
            key=tuple(sorted((a["id"],b["id"])))
            counts.update(flags)
            grouped[key]+=1
    require(sum(counts[f] for f in ("changedOnly","sameLocal","noSupportedPair"))==counts["total"]
            and sum(counts[f] for f in ("completeAgreement","unresolved","localizedConflict"))==counts["total"],
            "Không bảo toàn số lần đổi")
    sizes=sorted(grouped.values(),reverse=True)
    return dict(counts=dict(counts),pairs=len(sizes),largest=sizes[0] if sizes else 0,topFive=sum(sizes[:5]),
                onlyOnce=sum(n==1 for n in sizes),repeatedPairs=sum(n for n in sizes if n>1))


def run(root):
    study=check.study
    driver=study.trial.run
    driver.source.engine.torch.set_num_threads(1)
    read=driver.source.read
    flow=read(root/"T37"/"seal.json",FLOW)
    boxes=read(root/"T37"/"pairs.json",PAIRS)
    require(boxes["seal"]==FLOW and not boxes["release"] and flow["policy"]==study.policy()
            and boxes["scorer"]==sha(Path(check.__file__)) and boxes["votes"]==sha(Path(check.audit.__file__))
            and tuple(flow["index"])==study.trial.KEYS==tuple(driver.CFG["development"])
            and not set(study.trial.KEYS)&set(driver.CFG["evaluation"]),"Sai tập hoặc bộ chấm")
    records={}
    for name,(seal,metrics,modes) in PARENTS.items():
        parent=read(root/name/"seal.json",seal)
        result=read(root/name/"metrics.json",metrics)
        require(result["seal"]==seal and tuple(parent["index"])==study.trial.KEYS,"Khác tập thử")
        for key,entry in parent["index"].items():
            require(entry["meta"]==flow["index"][key]["meta"],"Lệch nguồn T37")
            for mode in modes:
                rows=read(root/name/key/(mode+".json"),entry["files"][mode])
                records.setdefault(key,{})[mode]=(rows,result["results"][key][mode]["switches"])
    results={}
    for key,modes in records.items():
        local,_,_,meta=driver.inputs(key)
        record=flow["index"][key]
        require(meta==record["meta"] and not meta["physicalSyncVerified"],"Sai metadata")
        truth,reference=check.audit.references(key)
        votes,links=evidence(root/"T37"/key,record,local,check.audit.votes(local,reference),boxes["results"][key])
        results[key]={}
        for mode,(rows,expected) in modes.items():
            item=measure(rows,truth,votes,links,meta["fps"])
            require(item["counts"].get("total",0)==expected,"Khác tổng đổi")
            results[key][mode]=item
        print(key,[v["counts"]["sameLocal"] for v in results[key].values()],flush=True)
    return dict(study="D12",input="real",release=False,reference="reconstructed",independent=False,
                flow=FLOW,pairs=PAIRS,parents=PARENTS,script=sha(Path(__file__)),results=results)


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("root",type=Path)
    p.add_argument("out",type=Path)
    args=p.parse_args()
    print(check.study.trial.run.publish(args.out,run(args.root)))
