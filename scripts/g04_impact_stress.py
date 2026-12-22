"""D19 · Đối chiếu mức tập trung của số lần đổi đã giảm ở từng phiên riêng."""
import argparse
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
import sys

if __name__=="__main__":
    sys.path[:0]=[str(Path(__file__).resolve().parents[1]/".tools"/s) for s in ("ss-cu121","ss-box-test")]

from scripts import g04_cycle_impact as earlier, g04_cycle_replay as replay
from scripts.g04_restart_sweep import save, digest, read

source = replay.source
score,require = earlier.score,earlier.require
PARENT = "63b8269a405de78a02ecf88d4bfd08769db676f0ae412d069b37a680da8d5c0f"


def distribution(rows, truth, expected):
    events = []
    for frames,mode in zip(rows,earlier.MODES,strict=True):
        state=expected[mode]
        pairs=earlier.matched(frames,truth)
        changes=score.changes(frames,pairs)
        adjacent={(t,k) for t,k,kind in changes if kind=="adjacent"}
        require(len(adjacent)==state["switches"] and len(changes)-len(adjacent)==state["changesAfterGap"]
                and sum(map(len,pairs))==state["tp"],"Khác bộ chấm S12")
        events.append(adjacent)
    a,b = events
    require(len(a-b)==expected["adjacent"]["removed"] and len(b-a)==expected["adjacent"]["introduced"],
            "Khác số đổi mới")
    return Counter(k for t,k in a-b),Counter(k for t,k in b-a)


def summarize(counts):
    union=set().union(*(x.keys() for x in counts))
    return dict(trials=len(counts),nonempty=sum(bool(c) for c in counts),distinct=len(union),
                multiple=sum(len(c)>1 for c in counts),total=sum(sum(c.values()) for c in counts))


def run(root,until):
    driver=earlier.phases.parent.run
    driver.source.engine.torch.set_num_threads(1)
    first=driver.source.read(root/"D18-audit.json",PARENT)
    parent=driver.source.read(root/"T48"/"seal.json",earlier.PREDICT)
    keys=list(parent["index"])
    require(tuple(keys)==earlier.phases.parent.KEYS,"Khác phiên")
    truth={}
    for key in keys:
        require(driver.inputs(key)[3]==parent["index"][key]["meta"],"Khác đầu vào")
        truth[key]=score.audit.references(key)[0]
    removed={k:[] for k in keys}
    added={k:[] for k in keys}
    pins=[]
    for i in range(4):
        folder=root/f"S12-{i}"
        metrics=read(folder/"metrics.json")
        pins.append(digest(folder/"metrics.json"))
        require(metrics["seal"]==replay.PINS[i] and not metrics["release"],"Khác dấu")
        for (_,item,path,origin),record in zip(replay.verified(root,i),metrics["cases"],strict=True):
            require(datetime.now(timezone.utc)<until,"Hết giờ D19")
            require(item["case"]==record["case"] and item["source"]==record["source"],"Sai điều kiện")
            label=source.upstream.protocol.joint.case_name(tuple(item["case"]))
            for key in keys:
                before=source.unpack(path/(key+".zlib"),origin["files"][key])["arms"]["id5_gap"]
                after=source.unpack(folder/(label+"-"+key+".zlib"),item["files"][key])
                a,b=distribution([before,after],truth[key],record["results"][key])
                if item["case"][0]=="control":
                    prior=first["results"][key]
                    require(sum(a.values())==prior["removed"] and max(a.values(),default=0)==prior["largestRemoved"],
                            "Không khớp D18")
                removed[key].append(a)
                added[key].append(b)
        print(i,len(removed[keys[0]]),flush=True)
    results={k:dict(removed=summarize(removed[k]),added=summarize(added[k]),
                    noiseRemoved=summarize(removed[k][1:])) for k in keys}
    return dict(study="D19",release=False,independent=False,reference="reconstructed",
                driver=digest(Path(__file__)),parent=PARENT,s12=pins,results=results)


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("root",type=Path)
    p.add_argument("out",type=Path)
    p.add_argument("--until",type=datetime.fromisoformat,required=True)
    args=p.parse_args()
    if args.until.tzinfo is None or args.out.exists():
        p.error("Thiếu múi giờ hoặc đã có đầu ra")
    save(args.out,run(args.root,args.until))
