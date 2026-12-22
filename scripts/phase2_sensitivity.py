"""S01 · Kiểm độ nhạy mốc bắt đầu và nguồn, không sửa tệp dự đoán."""
import argparse
from collections import Counter
from pathlib import Path
import sys
from time import perf_counter

if __name__=="__main__":
    sys.path[:0]=[str(Path(__file__).resolve().parents[1]/".tools"/s) for s in ("ss-cu121","ss-box-test")]

from scripts import phase2_owner as owner
from scripts.g04_history_latency import peak_bytes,summarize
from scripts.simulation.market_ai_release import require,sha

PIN="49fcfd92c8eb5d67fc52439e9ef56eb45587a34780ab6a300cf99760850662a6"
SCORE="160aae0df5c881343152aaf9917ef04295825db4d7f09bb4d1981e0f8cc21f5a"
ARMS=("two","both","buffer")
read=owner.audit.read


def direct(rows,hz,mode,ignored=None):
    if ignored is not None:
        rows=[[dict(p,sources=[s for s in p["sources"] if s[0]!=ignored]) for p in row] for row in rows]
    trial,edits=owner.c5.model.recover(rows,hz,"two")
    if mode=="two":
        return trial,edits
    return owner.apply(rows,edits,hz,mode)


def sweep(rows,pairs,labels,horizon):
    live=[{p["id"]:hits.get(i) for i,p in enumerate(row)}
          for row,hits in zip(rows,pairs,strict=True)]
    counts=[Counter() for _ in range(horizon)]
    for t in range(len(rows)-horizon):
        group=counts[t%horizon]
        for i,actor in pairs[t].items():
            gid=rows[t][i]["id"]
            for k in range(t+1,t+horizon+1):
                current=live[k]
                state=("unknown" if actor not in labels[k] else "missing" if gid not in current else
                       "unpaired" if current[gid] is None else "same" if current[gid]==actor else "other")
                group[state]+=1
    return counts


def assessment(before,after):
    result={}
    for k in ("same","other","missing","unpaired"):
        v=[b[k]-a[k] for a,b in zip(before,after,strict=True)]
        result[k]=dict(positive=sum(x>0 for x in v),negative=sum(x<0 for x in v),
                       low=min(v),high=max(v),total=sum(v))
    return result


def trial(root,key,first,second,scores,repeats):
    def load(mode):
        stage,r=("C05",first) if mode=="two" else ("C06",second)
        return read(root/stage/key/"T50"/(mode+".json"),r[mode]["sha"])
    control=load("off")
    hz=owner.run.CFG["fps"]
    timings={m:[] for m in ARMS}
    runs={}
    for n in range(repeats+1):
        for m in ARMS[n%len(ARMS):]+ARMS[:n%len(ARMS)]:
            start=perf_counter()
            output,edits=direct(control,hz,m)
            elapsed=perf_counter()-start
            if n:
                timings[m].append(elapsed)
            if n in (0,repeats):
                require(output==load(m),"Không tái lập trực tiếp")
            runs[m]=output
    result={}
    for m in ARMS:
        cameras=sorted({c for row in control for p in row for c,_ in p["sources"]})
        result[m]=dict(seconds=summarize(timings[m]),
                       editsWithoutCamera={c:len(direct(control,hz,m,c)[1]) for c in cameras})
    # Chỉ mở nhãn khi toàn bộ hàng đã khớp tệp niêm phong.
    truth,_=owner.audit.metric.audit.references(key)
    pairs=[owner.audit.metric.audit.matches(r,v,t)
           for t,(r,v) in enumerate(zip(control,truth,strict=True))]
    labels=[{p["id"] for p in r} for r in truth]
    before=sweep(control,pairs,labels,hz*10)
    for mode,rows in dict(off=control,**runs).items():
        require(all(all(dict(a,id=b["id"])==b for a,b in zip(p,q,strict=True))
                    for p,q in zip(control,rows,strict=True)),"Đổi ghép")
        after=sweep(rows,pairs,labels,hz*10) if mode!="off" else before
        for k in ("same","missing","other","unpaired"):
            require(after[0][k]==scores[mode]["metrics"]["known_"+k],"Khác pha 0")
        result.setdefault(mode,{})["phases"]=after
        result[mode]["vsControl"]=assessment(before,after)
        print(key,mode,result[mode]["vsControl"]["missing"],flush=True)
    return result


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("root",type=Path)
    p.add_argument("output",type=Path)
    args=p.parse_args()
    root=args.root
    owner.c5.parent.trace.engine.torch.set_num_threads(1)
    first=read(root/"C05"/"seal.json",owner.PIN)
    second=read(root/"C06"/"seal.json",PIN)
    require(second["config"]==owner.config(),"Lệch mã")
    a=read(root/"C05"/"metrics.json","667df33f959b59d03a1827cd9d5e9f64b12f3bc34b0a23979101a1956bb6b939")
    b=read(root/"C06"/"metrics.json",SCORE)
    out={}
    for key in owner.c5.parent.trace.KEYS[:2]:
        scores=dict(b["results"][key]["T50"],two=a["results"][key]["T50"]["two"])
        out[key]=trial(root,key,first["index"][key]["T50"],second["index"][key]["T50"],scores,20)
    require(not args.output.exists() and second["config"]==owner.config(),"Đổi mã hoặc có tệp")
    print(owner.run.publish(args.output,dict(results=out,peakBytes=peak_bytes(),driver=sha(Path(__file__)),
                                              source=PIN,release=False)))


if __name__=="__main__":
    main()
