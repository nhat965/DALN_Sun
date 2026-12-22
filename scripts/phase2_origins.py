"""E03 · Chẩn đoán vùng giao giữa lỗi nhóm và nối ID."""
import argparse
from pathlib import Path
import sys

if __name__=="__main__":
    sys.path[:0]=[str(Path(__file__).resolve().parents[1]/".tools"/s) for s in ("ss-cu121","ss-box-test")]

from scripts import phase2_links as evidence
from scripts.simulation.market_ai_release import require,sha

protocol=evidence.protocol
audit=protocol.owner.audit
E02="35937fa1c7caa95931d58c4b13fa82148508f0ca05024b73cd0113790d5cb117"
C03="503575b8ec6969b56f026dafc89596f248475a42046f3fbe0753ab0bc1f5cedb"


def mixed(groups,labels,keys):
    return [sorted(c for c,k in g) for g in groups if g&keys
            and len({labels[k] for k in g if k in labels})>1]


def evaluate(data,edited,rows,truth,votes,events,cases):
    findings=[]
    for e,case in zip(events,cases,strict=True):
        l,r=e["left"],e["right"]
        require((l,r)==(case["left"],case["right"]),"Lệch đoạn")
        details=[]
        previous={}
        for t in range(l,r+1):
            gid=e["target"] if t in (l,r) else e["donor"]
            idx,=[i for i,p in enumerate(rows[t]) if p["id"]==gid]
            label=audit.metric.audit.matches(rows[t],truth[t],t).get(idx)
            keys=set(map(tuple,rows[t][idx]["sources"]))
            groups=[set(map(tuple,p["sources"])) for p in data[t]["groups"] if p["logit"]>=0]
            other=[set(map(tuple,p["sources"])) for p in edited[t]]
            tags=votes[t]
            require(keys<=set().union(*groups),"Không truy về được nguồn")
            old=mixed(groups,tags,keys)
            new=mixed(other,tags,keys)
            rivals=sorted(c for c,k in keys if label is not None and (c,k) in tags and tags[c,k]!=str(label))
            changes=sorted(z[0] for z in previous.keys()&keys&tags.keys() if previous[z]!=tags[z])
            previous={z:tags[z] for z in keys if z in tags}
            details.append(dict(t=t,before=old,motion=new,rivals=rivals,flips=changes))
        findings.append(dict(**case,details=details))
    return dict(cases=findings,anyEvidence={k:sum(any(row[k] for row in item["details"])
                for item in findings) for k in ("before","motion","rivals","flips")})


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("root",type=Path)
    p.add_argument("output",type=Path)
    args=p.parse_args()
    root=args.root
    audit.driver.engine.torch.set_num_threads(1)
    e02=protocol.read(root/"E02.json",E02)
    current=protocol.read(root/"C06"/"seal.json",protocol.PIN)
    edited=protocol.read(root/"C03"/"seal.json",C03)
    first=audit.checked(root/"A01")
    results={}
    for key,r in current["index"].items():
        _,truth,_,votes=audit.metric.cohort(key)
        motion=protocol.read(root/"C03"/key/"motion.json",edited["index"][key]["files"]["motion"])
        data=list(audit.driver.stream(root/"A01",key,first["index"][key]))
        for arm,item in r.items():
            rows=protocol.read(root/"C06"/key/arm/"off.json",item["off"]["sha"])
            cases=e02["results"][key][arm]["both"]["cases"]
            report=evaluate(data,motion,rows,truth,votes,item["both"]["events"],cases)
            results.setdefault(key,{})[arm]=report
            print(key,arm,len(cases),report["anyEvidence"],flush=True)
        del data
    require(not args.output.exists(),"Đã có báo cáo")
    print(protocol.owner.run.publish(args.output,dict(source=E02,release=False,results=results,
                                                      driver=sha(Path(__file__)))))


if __name__=="__main__":
    main()
