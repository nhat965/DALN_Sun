"""T15 · Đối chứng nối đoạn trên ba đầu vào đã khóa, không nạp nhãn khi dự đoán."""
import argparse
from dataclasses import asdict
from pathlib import Path
import sys
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[1]
if __name__=="__main__":
    sys.path[:0]=[str(ROOT/".tools"/s) for s in ("ss-cu121","ss-box-test")]

from scripts import g04_segment_boundary as driver
from scripts.simulation.market_ai_release import sha,require
from packages.identity import paired_relay as relay

run=driver.run
MODES=("off","swap","flow")


def policy():
    return dict(dependencies=driver.policy(),module=sha(Path(relay.__file__)),
                anchor=sha(Path(relay.anchor_relay.__file__)),
                score=sha(ROOT/"scripts/g04_rescue_score.py"),driver=sha(Path(__file__)),modes=list(MODES),release=False,training=False)


def process(parent,out,pins,stored=None):
    doc=run.source.read(parent/"seal.json",driver.PARENT)
    require(doc["policy"]==pins["dependencies"]["upstream"] and
            list(doc["index"])==run.CFG["development"],"Sai đầu vào")
    results={}
    with patch.object(run.source.engine.m.rw,"RetailGroundTruth",side_effect=RuntimeError("Cấm nhãn")):
        for key,data in doc["index"].items():
            local,_,_,meta=run.inputs(key)
            session=driver.prior.prior.Session("MMPTRACK-Retail",meta["session"],meta["calibration"],
                                              "frame-index",meta["start"],meta["stop"],meta["fps"],640,360)
            require(meta==data["meta"] and asdict(session)==data["scope"] and
                    data["files"]["duel"]==run.parent_pin(key),"Sai phiên")
            original=run.source.read(parent/key/"events.json",data["log"])
            previous=original[driver.BASES[-1]]["recovery"]
            protected=sorted({e[k] for e in previous for k in ("owner","other")})
            folder=out/key
            if stored is None:
                folder.mkdir()
            def publish(name,value):
                path=folder/(name+".json")
                if stored is None:
                    return run.publish(path,value)
                pin=stored[key][name]
                require(run.source.read(path,pin)==value,"Sai dự đoán hoặc nhật ký")
                return pin
            files,arms,logs={},{},{}
            for base in driver.BASES:
                frames=run.source.read(parent/key/(base+".json"),data["files"][base])
                session.check(frames)
                for mode in MODES:
                    name=base if mode=="off" else base+"_"+mode
                    rows,events=relay.refine(frames,session.fps,original["breaks"]["cuts"],
                                             mode=mode,protected=protected)
                    for a,b in zip(frames,rows,strict=True):
                        run.model.check_frame(b)
                        require(all(dict(p,id=q["id"])==q for p,q in zip(a,b,strict=True)),"Khác quan sát")
                    logs[name]=dict(base=base,mode=mode,events=events)
                    files[name]=publish(name,rows)
                    if mode=="off":
                        require(files[name]==data["files"][base],"Sai đối chứng")
                    arms[name]=rows
            changes=dict(arms=logs,previous=previous,protected=protected)
            files["events"]=publish("events",changes)
            results[key]=files if stored is None else (meta,local,arms,changes)
            print(key,{k:len(v["events"]) for k,v in logs.items() if v["events"]},flush=True)
    require(policy()==pins,"Mã thay đổi")
    return results


def evaluate(meta,local,arms,changes):
    from scripts import g04_segment_boundary_score as check, g04_rescue_score as score
    truth,_=score.s.audit.references(meta["session"])
    result={}
    for base in driver.BASES:
        group={"duel":arms[base]}
        group.update({k:arms[k] for k,v in changes["arms"].items()
                      if k!=base and v["base"]==base})
        report=score.evaluate(meta,local,group,changes)
        left=group["duel"]
        pairs=[score.s.audit.matches(f,r,t) for t,(f,r) in enumerate(zip(left,truth,strict=True))]
        for k,rows in group.items():
            m=report[k]
            name=base if k=="duel" else k
            require(not m["pairLoss"] and m["fixed"]["idtp"]==m["idtp"],"Sai ghép sàn")
            m["followDelta"]=check.follow_delta(left,rows,pairs,10*meta["fps"])
            details=[]
            for e in changes["arms"][name]["events"]:
                for edge in e["edges"]:
                    refs=[]
                    for j,label in (edge["before"],edge["after"]):
                        i,=[i for i,p in enumerate(left[j]) if p["id"]==label]
                        require(rows[j][i]["id"]==edge["owner"],"Khác chủ")
                        refs.append(pairs[j].get(i))
                    details.append(dict(t=edge["after"][0],boundary="unknown" if None in refs else
                                        "same" if refs[0]==refs[1] else "different"))
            m["details"]=details
            flags=set(m.get("issues",[]))
            if any(z["boundary"]!="same" for z in details):
                flags.add("linkReview")
            for field in ("flips","supportedFlips","afterGap"):
                if m["source"][field]>report["duel"]["source"][field]:
                    flags.add(field)
            m["issuesVsParent"]=sorted(flags)
            result[name]=m
    return result


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("action",choices=("predict","score"))
    p.add_argument("parent",type=Path)
    p.add_argument("out",type=Path)
    p.add_argument("pin",nargs="?")
    args=p.parse_args()
    run.source.engine.torch.set_num_threads(1)
    pins=policy()
    if args.action=="predict":
        args.out.mkdir(exist_ok=False,parents=True)
        index=process(args.parent,args.out,pins)
        print(run.publish(args.out/"seal.json",dict(policy=pins,index=index)))
    else:
        seal=run.source.read(args.out/"seal.json",args.pin)
        require(seal["policy"]==pins and tuple(seal["index"])==driver.prior.KEYS,"Sai lô")
        packets=process(args.parent,args.out,pins,seal["index"])
        results={k:evaluate(*packet) for k,packet in packets.items()}
        require(policy()==pins,"Mã thay đổi khi chấm")
        print(run.publish(args.out/"metrics.json",dict(seal=args.pin,results=results,status="BLOCKED")))


if __name__=="__main__":
    main()
