"""D03 · Các pha bắt đầu bám của một cửa sổ cố định. Chỉ chẩn đoán sau khi niêm phong."""
import argparse
from collections import Counter,defaultdict
import json
from pathlib import Path
import sys

ROOT=Path(__file__).resolve().parents[1]
if __name__=="__main__":
    sys.path[:0]=[str(ROOT/".tools"/s) for s in ("ss-cu121","ss-box-test")]

from scripts import multiview_score as audit, g04_duel_preassociation as parent
from scripts.simulation.market_ai_release import sha,require

FIELDS=("trials","missedStart","started","ticks","same","other","unpaired",
        "missing","everOther","complete","consistent90")


def by_phase(frames,refs,h):
    if type(h) is not int or h<=0 or len(frames)!=len(refs) or h>=len(frames):
        raise ValueError("Cửa sổ sai phạm vi")
    matches=[audit.matches(row,ref,t) for t,(row,ref) in enumerate(zip(frames,refs,strict=True))]
    result=[Counter(dict.fromkeys(FIELDS,0)) for _ in range(h)]
    starts=defaultdict(list)
    # Đường đi của mỗi mã được quy về số lần có mặt và số lần có khớp.
    present=defaultdict(list)
    for t,(row,pairs) in enumerate(zip(frames,matches,strict=True)):
        for i,p in enumerate(row):
            present[p["id"]].append((t,pairs.get(i)))
        if t+h>=len(frames):
            continue
        z=result[t%h]
        z["trials"]+=len(refs[t])
        z["missedStart"]+=len(refs[t])-len(pairs)
        for i,ref in pairs.items():
            starts[row[i]["id"]].append((t,ref))
    # Cửa sổ trượt, mở trái đóng phải (t,t+h]. Không nối sang phiên khác.
    for key,items in starts.items():
        events=present[key]
        counts=Counter()
        a=b=0
        for t,ref in items:
            while b<len(events) and events[b][0]<=t+h:
                counts[events[b][1]]+=1
                b+=1
            while a<b and events[a][0]<=t:
                counts[events[a][1]]-=1
                a+=1
            same=counts[ref]
            unpaired=counts[None]
            other=b-a-unpaired-same
            missing=h-(b-a)
            require(min(same,unpaired,other,missing)>=0,"Đếm trùng")
            result[t%h].update(started=1,ticks=h,same=same,other=other,
                               missing=missing,unpaired=unpaired,everOther=int(other>0),
                               complete=int(same==h),consistent90=int(same>=.9*h and not other))
    total=Counter()
    for z in result:
        require(z["started"]+z["missedStart"]==z["trials"] and
                z["ticks"]==sum(z[f] for f in ("same","other","missing","unpaired")),"Lệch mẫu")
        total.update(z)
    return dict(total=dict(total),phases=[dict(z) for z in result])


def compare(stats,baseline):
    out={}
    for field in ("same","other","unpaired","missing","complete","consistent90"):
        values=[]
        for a,b in zip(stats["phases"],baseline["phases"],strict=True):
            scale="started" if field in ("complete","consistent90") else "ticks"
            if min(a[scale],b[scale]):
                values.append(a[field]*b[scale]-b[field]*a[scale])
        out[field]=dict(higher=sum(v>0 for v in values),lower=sum(v<0 for v in values),
                        equal=sum(v==0 for v in values),defined=len(values))
    return out


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("trial",type=Path)
    p.add_argument("pin")
    p.add_argument("out",type=Path)
    p.add_argument("--parent",type=Path)
    args=p.parse_args()
    read=parent.run.source.read
    seal=read(args.trial/"seal.json",args.pin)
    scores=json.loads((args.trial/"metrics.json").read_bytes())
    require(scores["seal"]==args.pin and tuple(seal["index"])==parent.KEYS
            and set(scores["results"])==set(parent.KEYS),"Sai lô")
    results={}
    for key,v in seal["index"].items():
        reference,_=audit.references(key)
        _,_,_,meta=parent.run.inputs(key)
        require(v["meta"]==meta,"Sai phạm vi")
        baseline=scores.get("control","duel")
        methods=scores["results"][key]
        selected={}
        for mode in [baseline,*[k for k in methods if k!=baseline]]:
            require(Path(mode).name==mode,"Tên nhánh không hợp lệ")
            if mode not in v["files"]:
                from scripts import g04_crossing_study as driver
                require(mode==baseline==seal["policy"]["base"] and args.parent is not None
                        and v["duel"]==driver.reference(args.parent,baseline)[key],"Thiếu nhánh cha")
                rows=read(args.parent/key/(mode+".json"),v["duel"])
            else:
                rows=read(args.trial/key/(mode+".json"),v["files"][mode])
            data=by_phase(rows,reference,10*meta["fps"])
            require(data["phases"][0]=={k:methods[mode][k] for k in FIELDS},"Pha đầu sai")
            selected[mode]=data
            print(key,mode,data["total"]["complete"],data["total"]["other"],flush=True)
        require(baseline in selected and set(selected)==set(methods),"Thiếu nhánh tại thư mục thử")
        for mode,data in selected.items():
            data["vsControl"]=compare(data,selected[baseline])
        results[key]=dict(control=baseline,arms=selected)
    print(parent.run.publish(args.out,dict(seal=args.pin,script=sha(Path(__file__)),
          metrics=sha(args.trial/"metrics.json"),release=False,reference="reconstructed",
          results=results,horizonSeconds=10,independent=False)))


if __name__=="__main__":
    main()
