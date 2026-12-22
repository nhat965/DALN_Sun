"""T37 · Chấm phiếu hộp duy nhất ở hai đầu sau niêm phong. Không xuất tên tham chiếu."""
import argparse
from collections import Counter, defaultdict
import json
from pathlib import Path
import sys

if __name__=="__main__":
    sys.path[:0] = [str(Path(__file__).resolve().parents[1]/".tools"/s) for s in ("ss-cu121","ss-box-test")]

from scripts import g04_flow_pairs as study, multiview_score as audit
from scripts.simulation.market_ai_release import sha,require


def unique(row,camera,votes):
    names = [votes.get((camera,b[0])) for b in row]
    count = Counter(names)
    return {i:k for i,k in enumerate(names) if k is not None and count[k]==1}


def metrics(data,mode,left,right,a,b):
    links = data[mode]
    require(all(type(i) is int and 0<=i<len(left) and type(j) is int and 0<=j<len(right)
                for i,j in links) and all(len({p[x] for p in links})==len(links) for x in (0,1)),
            "Sai hoặc lặp liên kết")
    expected = {(i,j) for i,x in a.items() for j,y in b.items() if x==y}
    changed = {(i,j) for i,j in expected if left[i][0]!=right[j][0]}
    known = {(i,j) for i,j in links if i in a and j in b}
    return Counter(pairs=1,candidates=len(links),eligible=len(expected),good=len(known & expected),
                   bad=len(known - expected),unknown=len(links)-len(known),miss=len(expected-known),
                   changed=len(changed),rescued=len(known & changed),boxes=len(left),
                   supported=sum(n>=4 for n in data["support"]))


def score_file(path,camera,stream,tags):
    counts = defaultdict(Counter)
    ticks = ((t,d) for t in range(len(stream)) for d in study.LAGS if t>=d and t%d==0)
    observed = [unique(row,camera,v) for row,v in zip(stream,tags,strict=True)]
    with path.open(encoding="utf-8") as f:
        for (t,d),line in zip(ticks,f,strict=True):
            data=json.loads(line)
            require((data["t"],data["lag"])==(t,d) and len(data["support"])==len(stream[t-d]),
                    "Lệch mốc hoặc số hộp")
            require(data["both"]==[p for p in data["raw"] if p in data["flow"]],"Sai phép giao")
            for mode in study.BRANCHES:
                row=metrics(data,mode,stream[t-d],stream[t],observed[t-d],observed[t])
                counts[d,mode].update(row)
    return {str(d):{mode:counts[d,mode] for mode in study.BRANCHES} for d in study.LAGS}


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("folder",type=Path)
    p.add_argument("pin")
    args=p.parse_args()
    run=study.trial.run
    run.source.engine.torch.set_num_threads(1)
    seal=run.source.read(args.folder/"seal.json",args.pin)
    require(seal["policy"]==study.policy() and tuple(seal["index"])==study.trial.KEYS
            and tuple(run.CFG["development"])==study.trial.KEYS
            and not set(study.trial.KEYS)&set(run.CFG["evaluation"]),"Khác nguồn")
    paths={}
    for key,record in seal["index"].items():
        require(list(record["files"])==list(map(str,study.video.q.CAMS))
                and record["images"]==study.video.source(key)[2].pin.sha256,"Khác camera hoặc ảnh")
        for camera,pin in record["files"].items():
            paths[key,camera]=path=args.folder/key/f"C{camera}.jsonl"
            require(sha(path)==pin,"Sai dự đoán")
    results={}
    for key,record in seal["index"].items():
        local,_,_,meta=run.inputs(key)
        require(meta==record["meta"],"Khác luồng hộp")
        _,boxes=audit.references(key)
        tags=audit.votes(local,boxes)
        measured={}
        for camera,pin in record["files"].items():
            path=paths[key,camera]
            measured[camera]=score_file(path,int(camera),local[int(camera)],tags)
            require(sha(path)==pin,"Thay tệp khi chấm")
        results[key]=measured
        print(key,[(m,sum(c["1"][m]["good"] for c in measured.values())) for m in study.BRANCHES],
              flush=True)
    require(sha(args.folder/"seal.json")==args.pin and seal["policy"]==study.policy(),"Thay dấu")
    print(run.publish(args.folder/"pairs.json",dict(study="T37",seal=args.pin,release=False,
        scorer=sha(Path(__file__)),votes=sha(Path(audit.__file__)),input="real",
        reference="reconstructed",independent=False,physicalSyncVerified=False,results=results)))


if __name__=="__main__":
    main()
