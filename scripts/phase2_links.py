"""E02 · Kiểm người ghép trên sàn cho từng đoạn, không ghi mã tham chiếu."""
import argparse
import json
from collections import Counter
from pathlib import Path
import sys

if __name__=="__main__":
    sys.path[:0]=[str(Path(__file__).resolve().parents[1]/".tools"/s) for s in ("ss-cu121","ss-box-test")]

from scripts import phase2_sensitivity as protocol
from scripts.simulation.market_ai_release import sha,require


def classify(values):
    labels=set(values)-{None}
    return "conflict" if len(labels)>1 else "unknown" if None in values or not labels else "consistent"


def review(rows,cohort,edits):
    _,refs,_,votes=cohort
    counts=Counter()
    cases=[]
    for edit in edits:
        l,r=edit["left"],edit["right"]
        labels=[]
        boxes=[]
        for t in range(l,r+1):
            gid=edit["target"] if t in (l,r) else edit["donor"]
            i,=[i for i,p in enumerate(rows[t]) if p["id"]==gid]
            hits=protocol.owner.audit.metric.audit.matches(rows[t],refs[t],t)
            label=hits.get(i)
            labels.append(str(label) if label is not None else None)
            boxes.extend(votes[t].get(tuple(z)) for z in rows[t][i]["sources"])
        floor=classify(labels)
        joint=classify(labels+boxes)
        cases.append(dict(left=l,right=r,floor=floor,joint=joint))
        counts["floor_"+floor]+=1
        counts["joint_"+joint]+=1
    return dict(counts=counts,cases=cases)


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("root",type=Path)
    p.add_argument("output",type=Path)
    args=p.parse_args()
    base=protocol.owner
    base.c5.parent.trace.engine.torch.set_num_threads(1)
    seals={k:protocol.read(args.root/k/"seal.json",pin)
           for k,pin in [("C05",base.PIN),("C06",protocol.PIN)]}
    require(seals["C06"]["config"]==base.config(),"Lệch cấu hình")
    results={}
    for key,arms in seals["C06"]["index"].items():
        cohort=base.audit.metric.cohort(key)
        for arm,modes in arms.items():
            rows=protocol.read(args.root/"C06"/key/arm/"off.json",modes["off"]["sha"])
            result=results.setdefault(key,{})[arm]={}
            for name in protocol.ARMS:
                stage="C05" if name=="two" else "C06"
                sealed=seals[stage]["index"][key][arm][name]
                actual,edits=protocol.direct(rows,base.run.CFG["fps"],name)
                require(actual==protocol.read(args.root/stage/key/arm/(name+".json"),sealed["sha"])
                        and json.loads(json.dumps(edits))==sealed["events"],"Phát lại khác")
                result[name]=review(rows,cohort,edits)
            print(key,arm,result["both"]["counts"],flush=True)
    require(not args.output.exists(),"Đã có đầu ra")
    print(base.run.publish(args.output,dict(source=protocol.PIN,driver=sha(Path(__file__)),
                                            results=results,release=False)))


if __name__=="__main__":
    main()
