"""EXT-D10. Phân biệt liên tục về hộp, tracklet và mã toàn phiên trên góc khác."""
from collections import Counter
from pathlib import Path
import argparse
from time import perf_counter

from . import runtime,transfer_check as qa,transfer_factors as factors,transfer_gaps as gaps

POLICY = qa.REPORT/"EXTERNAL_BRIDGE_PROTOCOL.md"
D7 = "a48c58a4c11c34f04408615524ef3d93924c99b7420ddfa893383ec3d854d1c4"
CONTRASTS = ("duel__K14R","duel__graph_mean_duel","duel__fixed","K01R__K14R")


def anchors(z,hits,starts):
    """Không xem ID toàn cục khi chọn tập camera có thể hỗ trợ."""
    common = None
    cameras = None
    for t in range(z.start,z.stop+1):
        keys = {v[0] for c,row in hits[t].items() if c!=z.left[0] and (v:=row.get(z.actor))
                and (z.rule=="full" or v[1])}
        visible = {k[0] for k in keys}
        cameras = visible if cameras is None else cameras & visible
        members = {(k,starts[t][k]) for k in keys}
        common = members if common is None else common & members
    return bool(cameras),{k for k,_ in common}


def status(z,keys,owner):
    old,new = owner[z.start][z.left],owner[z.stop][z.right]
    if not keys:
        return "noTracklet",old!=new
    codes = [{owner[t][k] for t in range(z.start,z.stop+1)} for k in keys]
    if any(len(v)>1 for v in codes):
        return "changed",old!=new
    if len(set.union(*codes))>1:
        return "disagree",old!=new
    tag, = codes[0]
    return {(True,True):"both",(False,False):"neither",(True,False):"start",(False,True):"end"}[
        (tag==old,tag==new)],old!=new


def tally(items,hits,starts,owners,reference):
    table = Counter()
    for z in items:
        seen,keys = anchors(z,hits,starts)
        qa.check(seen==z.bridge,"Lệch hỗ trợ")
        if not z.bridge:
            qa.check(not keys,"Còn tracklet khi mất góc hỗ trợ")
            continue
        states = {a:status(z,keys,o) for a,o in owners.items()}
        for name in CONTRASTS:
            (first,before),(last,after) = [states[a] for a in name.split("__")]
            table[name,z.rule,min(len(keys),2),first,last,before,after] += 1
    rows = [dict(contrast=k,rule=r,anchorsCapped=n,before=b,after=a,switchedBefore=old,switchedAfter=new,count=x)
            for (k,r,n,b,a,old,new),x in sorted(table.items())]
    for name in CONTRASTS:
        for rule in ("full","stable"):
            expected, = [v for v in reference[name] if v["kind"]=="gap" and v["rule"]==rule and
                         v["axis"]=="bridge" and v["value"]=="1"]
            bank = [v for v in rows if v["contrast"]==name and v["rule"]==rule]
            qa.check(sum(v["count"] for v in bank)==expected["opportunities"],"Sai tập cơ hội")
            for a,b,m in ((1,1,"both"),(0,1,"appeared"),(1,0,"stopped"),(0,0,"neither")):
                qa.check(sum(v["count"] for v in bank if v["switchedBefore"]==a and v["switchedAfter"]==b)
                         ==expected[m],"Khác D7 "+m)
    return rows


def run(root,out):
    engine,trace = factors.start(True)
    from . import transfer_boxes as boxes,transfer_video,transfer_wild,transfer_integrity,transfer_gap_events
    from scripts.g04_history_latency import peak_bytes
    base,_,pin,_ = factors.BASE["wild"]
    source = runtime.verify(root/base/"seal.json",pin)
    prev = runtime.verify(root/"EXT-D7a/metrics.json",D7)
    old = runtime.verify(root/"EXT-D7a/seal.json",prev["seal"])
    extra = (trace,trace.pair_index,trace.pairs,boxes,qa,gaps,factors,transfer_video,transfer_wild,
             transfer_integrity,transfer_gap_events)
    def config():
        return dict(pipeline=trace.scoring.config(Path(__file__),"wild",extra),parent=D7,seed=22012,
                    policy=runtime.pin(POLICY),release=False)
    out.mkdir(parents=True,exist_ok=False)
    cfg = config()
    policy = runtime.write(out/"config.json",cfg)
    begin = perf_counter()
    with factors.source(root,"wild",engine,source) as (scope,streams,proj,floor,labels,audit):
        data = [{o.sample.token:o for o in f} for f in engine.frames(scope,streams,proj)]
        rows,_,_ = engine.run(scope,[tuple(f.values()) for f in data],floor=floor)
        rows.update(factors.factorial(engine,trace,scope,data,floor)[0])
        trace.scoring.verify(rows,old["predictions"])
        starts = [{k:o.start for k,o in f.items()} for f in data]
        stamp = runtime.digest([[(*k,v) for k,v in f.items()] for f in starts])
        seal = runtime.write(out/"seal.json",dict(policy=policy,starts=stamp,predictions=old["predictions"],release=False))
        print("Đã khóa",seal,flush=True)
        projected = [{k for k,o in f.items() if o.sample.xy is not None} for f in data]
        owners = {k:boxes.keys(rows[k],projected) for k in sorted({a for c in CONTRASTS for a in c.split("__")})}
        _,_,views = labels()
        refs = [trace.camera_boxes(v,streams) for v in views]
        _,hits = gaps.pack(boxes,trace,streams,refs,projected)
        items = [z for z in gaps.events.pairs(hits,refs) if z.kind=="gap"]
        stats = tally(items,hits,starts,owners,prev["comparisons"])
        trace.scoring.verify(rows,old["predictions"])
    qa.check(cfg==config() and runtime.pin(out/"seal.json")==seal,"Lệch băm")
    runtime.write(out/"timing.json",dict(seconds=perf_counter()-begin,peakProcessBytes=peak_bytes(),
                                        peakGPU=engine.wild.torch.cuda.max_memory_allocated(),audit=audit))
    print(runtime.write(out/"metrics.json",dict(seal=seal,counts=stats,release=False)))


if __name__=="__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("root",type=Path)
    p.add_argument("out",type=Path)
    run(**vars(p.parse_args()))
