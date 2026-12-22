"""A01 · Phát lại đầu vào G04 trên các phiên đã dùng. Chỉ dự đoán."""
import argparse
import gzip
import io
from contextlib import contextmanager
import json
from pathlib import Path
import sys
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[1]
if __name__=="__main__":
    sys.path[:0]=[str(ROOT/".tools"/n) for n in ("ss-cu121","ss-box-test")]

from packages.identity import source_lineage as ledger
from packages.local_tracking import bytetrack
from scripts import g04_duel_fusion_replay as run, abcd_local, retail4_route
from scripts.simulation.market_ai_release import require,sha

source=run.source
engine=source.engine
KEYS=("retail0-c","64am-retail_1","63am-retail_3")
SPLITS=dict(development=["63am/retail_0","64am/retail_1"],retrospective=["63am/retail_3"],
            validation=[],held_out=[])
RECORDS=dict(zip(KEYS,SPLITS["development"]+SPLITS["retrospective"],strict=True))


def config():
    files=[Path(p.__file__) for p in (ledger,bytetrack,engine.n.f,engine.n,engine.e,abcd_local)]
    ledger.split_check(SPLITS)
    require(not set(KEYS)&set(run.CFG["evaluation"]), "Đụng tập đánh giá")
    return dict(policy=run.policy(),driver=sha(Path(__file__)),splits=SPLITS,records=RECORDS,
                sources={p.name:sha(p) for p in files},asset="real",release=False,
                physicalSyncVerified=False,unit="m",raster=[640,360],embedding=False)


def packets(key):
    require(key in KEYS,"Khác giao thức")
    local,rig,prior,meta=run.inputs(key)
    n=meta["stop"]-meta["start"]
    local=ledger.ordered(rig,local,n)
    if key=="retail0-c":
        det=abcd_local.get("mmp","y")
        pins={c:sha(abcd_local.out/f"mmp-{c}-y.json") for c in det}
    else:
        manifest=source.read(source.rs.OUT/"manifest.json",source.rs.MANIFEST)
        rec,=[r for r in manifest["sessions"] if r["key"]==key]
        cal,=[v for v in manifest["calibration"] if v["member"].startswith(rec["split"]+"/")]
        require(cal["sha256"]==meta["calibration"] and rec["recording"]+"/"+rec["session"]==RECORDS[key],
                "Hiệu chuẩn hoặc phiên sai")
        doc=source.read(source.rs.OUT/key/"detections.json",meta["inputs"]["detections"])
        retail4_route.validate(key,doc,rec)
        det=doc["frames"]
        pins=dict(all=meta["inputs"]["detections"])
    require(set(det)==set(map(str,rig)) and meta["fps"]==15,"Lệch camera hoặc FPS")
    tracks={c:ledger.replay_camera(enumerate(det[str(c)]),local[c],meta["fps"]) for c in rig}
    return local,rig,prior,meta,tracks,pins


def projected(local,rig,meta):
    # Chỉ gắn đầu dò trong tiến trình phát lại đơn luồng.
    groups, keep = engine.n.f.group,engine.predictor
    state={}
    def record(points):
        raw=groups(points)
        state.update(points=points,raw=raw,values=[])
        return raw
    def support(*args):
        score=keep(*args)
        def capture(features):
            logits=score(features)
            state["values"]=list(map(float,logits))
            return logits
        return capture
    with patch.object(engine.n.f,"group",record),patch.object(engine,"predictor",support):
        for t,(_,out) in enumerate(source.proposals(local,rig,meta["start"])):
            views={(c,k):[float(xy[0]),float(xy[1]),float(w)] for (c,k),xy,w in state["points"]}
            sources=[dict(x=float(center[0]),y=float(center[1]),sources=list(map(list,tokens)),logit=v)
                     for (center,tokens),v in zip(state["raw"],state["values"],strict=True)]
            owner=ledger.membership(sources,views)
            require(views.keys()==owner.keys() and len(views)==len(state["points"]),"Mất khóa khi gom")
            evidence=[]
            for c,seq in local.items():
                for k,l,y,r,b,s in seq[t]:
                    foot=rig[c].plane((l+r)*.5,b)
                    evidence.append(dict(camera=c,local=k,box=[l,y,r,b],score=s,
                                         foot=None if foot is None else list(map(float,foot)),
                                         projected=views.get((c,k)),group=owner.get((c,k))))
            require([{k:v for k,v in g.items() if k!="logit"} for g in sources if g["logit"]>=0]==out,
                    "Sai quyết định lọc")
            yield dict(t=t,frame=meta["start"]+t,observations=evidence,groups=sources),out


@contextmanager
def output_trace(path):
    with path.open("xb") as stream, \
            gzip.GzipFile(filename="",fileobj=stream,mode="wb",mtime=0,compresslevel=2) as binary, \
            io.TextIOWrapper(binary,encoding="utf8",newline="\n") as text:
        yield text


def generate(key,out,links):
    local,rig,prior,meta,tracks,pins=packets(key)
    folder=out/key
    folder.mkdir()
    raw=[]
    with output_trace(folder/"source.jsonl.gz") as f:
        for t,(entry,points) in enumerate(projected(local,rig,meta)):
            entry["detector"]={str(c):states[t] for c,states in tracks.items()}
            f.write(json.dumps(entry,allow_nan=False,separators=(",",":"))+"\n")
            raw.append(points)
    paired=run.paired(raw,prior)
    if meta["start"]==0:
        require(paired==prior,"Sai tâm hoặc mã đầu vào")
    rows,events=run.model.g04_main.replay(paired,meta["fps"],links,mode="duel")
    for row in rows:
        run.model.check_frame(row)
    pin=run.publish(folder/"duel.json",rows)
    if key in run.CFG["development"]:
        require(pin==run.parent_pin(key),"Duel khác bản gốc")
    return dict(meta=meta,detections=pins,trace=sha(folder/"source.jsonl.gz"),duel=pin,
                events=run.publish(folder/"events.json",events),frames=len(rows))


def stream(root,key,entry):
    p=root/key/"source.jsonl.gz"
    require(key in KEYS and entry["meta"]["variant"]==key and sha(p)==entry["trace"],"Sai dấu truy vết")
    with gzip.open(p,"rt",encoding="utf8") as f:
        for t,line in zip(range(entry["frames"]),f,strict=True):
            d=json.loads(line)
            require(d["t"]==t and d["frame"]==entry["meta"]["start"]+t,"Sai thứ tự khung")
            yield d


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("out",type=Path)
    args=p.parse_args()
    engine.torch.set_num_threads(1)
    settings=config()
    args.out.mkdir(exist_ok=False,parents=True)
    index={}
    with patch.object(engine.m.rw,"RetailGroundTruth",side_effect=RuntimeError("Cấm nhãn")):
        _,links=source.baseline.gt.tr.load("combined")
        for key in KEYS:
            index[key]=generate(key,args.out,links)
            print(key,index[key]["frames"],index[key]["duel"],flush=True)
    require(settings==config(),"Đổi mã")
    print(run.publish(args.out/"seal.json",dict(config=settings,index=index)))


if __name__=="__main__":
    main()
