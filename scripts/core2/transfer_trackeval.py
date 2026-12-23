"""EXT-D6. Đối chiếu HOTA, Identity, CLEAR tại máy, không kết xuất ID hay hộp."""
import argparse
from pathlib import Path
from time import perf_counter

from . import runtime, transfer_check as qa, transfer_factors as factors, transfer_hota as te
from . import transfer_conditional as joint

POLICY = qa.REPORT/"EXTERNAL_TRACKEVAL_PROTOCOL.md"
X01 = "59fdf3bdec585bed519033ff19383b344c5d44e1014cd202d96f76399c90f361"
ARMS = ("duel","fixed","K01R","K14R","K19","duel_K19")
K20 = ("R0_live","R0_offline","R1_live","R1_offline")


def caviar_frames(xml,key,rows,scoring):
    """Hộp XML ở 384 × 288, hộp dự đoán giữ nguyên như CAVIAR và BOX-T."""
    labels = scoring.prefix(xml,key,len(rows["duel"]))
    frames = {arm:[] for arm in ARMS}
    for t,frame in enumerate(labels):
        ids,ref = [],[]
        for obj in frame.findall("objectlist/object"):
            box = obj.find("box")
            x,y,w,h = (float(box.get(k)) for k in ("xc","yc","w","h"))
            qa.check(w>0 and h>0,"Hộp CAVIAR không hợp lệ")
            ids.append(int(obj.get("id")))
            ref.append(scoring.np.clip([x-w/2,y-h/2,x+w/2,y+h/2],0,[384,288,384,288]))
        boxes = [p[1:5] for p in rows["duel"][t]]
        matrix = te.overlap(ref,boxes)
        for arm in ARMS:
            qa.check(boxes==[p[1:5] for p in rows[arm][t]],"Hộp CAVIAR thay đổi")
            frames[arm].append((ids,[p[0] for p in rows[arm][t]],matrix))
    return frames


def caviar(root,dst,policy,trace):
    from . import transfer_video as video
    index,files = video.checked(root/"X00a",factors.VIDEO)
    parent = runtime.verify(root/"X01a/seal.json",X01)
    before = runtime.verify(root/"X01a/metrics.json",qa.VIDEO)
    qa.check(before["seal"]==X01,"Thay nhãn X01")
    pred = {}
    for key in files:
        if key in video.HALL.cams or key.startswith("retail-"):
            continue
        rows,_,_ = video.single(key,video.detections(root/"X00a",files,index,key),index[key])
        trace.scoring.verify(rows,parent["predictions"][key])
        pred[key] = rows
    qa.check(len(pred)==11,"Sai phạm vi CAVIAR")
    pins = {key:trace.scoring.pins(rows) for key,rows in pred.items()}
    seal = runtime.write(dst/"seal.json",dict(policy=policy,predictions=pins,release=False))
    results = {}
    for key,rows in pred.items():
        frames = caviar_frames(video.labels(key),key,rows,trace.scoring)
        results[key] = {a:te.evaluate(f,before["scores"][key][a]) for a,f in frames.items()}
        trace.scoring.verify(rows,pins[key])
        print(key,te.summary(results[key]["duel"])["HOTA"],flush=True)
    split = {"old":[k for k in results if k not in (*qa.HOLD,qa.DUPLICATE)],
             "extra":qa.HOLD,"duplicate":[qa.DUPLICATE],"all":list(results),
             "noCrowd":[k for k in results if k!="Meet_Crowd"]}
    totals = {s:{a:te.combine({k:results[k][a] for k in items}) for a in ARMS} for s,items in split.items()}
    singles = {k:{a:te.summary(v) for a,v in scores.items()} for k,scores in results.items()}
    return seal,dict(clips=singles,groups=totals),{}


def multiview(packed,owners,prior,flip):
    def scope(c):
        return [(gt,[ids[z] for z in tokens],m) for (gt,tokens,m),ids in zip(packed[c],owners,strict=True)]
    rows = {c:scope(c) for c in packed}
    views = {c:te.evaluate(r,prior["cameras"][str(c)]) for c,r in rows.items()}
    merged = [f for tick in zip(*rows.values(),strict=True) for f in tick]
    all_views = te.evaluate(merged,prior,temporal=False)
    if flip:
        te.compare_order(merged,all_views,len(rows))
    local = te.combine(views)
    qa.check(local["IDTP"]==prior["viewIDTP"],"Lệch đối chứng ghép riêng")
    return dict(globalIDs=te.summary(all_views),separateIDs=local,cameras={c:te.summary(v) for c,v in views.items()})


def wild(root,dst,policy,engine,trace,digest):
    from . import context_replay as ctx, transfer_rays as rays, transfer_boxes as boxes
    base,subset,original,_ = factors.BASE["wild"]
    parent = runtime.verify(root/base/"seal.json",original)
    expected = runtime.verify(root/"EXT-D5a/metrics.json",digest)
    previous = runtime.verify(root/"EXT-D5a/seal.json",expected["seal"])
    fit = joint.models(root,ctx)
    with joint.source(root,"wild",engine,parent,rays) as (cameras,inputs):
        scope,streams,proj,floor,labels,audit = inputs
        data = [{o.sample.token:o for o in row} for row in engine.frames(scope,streams,proj)]
        rays.verify(cameras,proj,data)
        rows,info,_ = engine.run(scope,[tuple(f.values()) for f in data],floor=floor)
        trace.scoring.verify(rows,parent["predictions"][subset])
        live,history,_ = joint.extract(engine,ctx,rays,scope,data,cameras,fit)
        extra,_ = joint.offline(engine,scope,data,floor,live,history)
        rows.update(extra)
        trace.scoring.verify(rows,previous["predictions"])
        projected = [{k for k,o in row.items() if o.sample.xy is not None} for row in data]
        local = runtime.digest({c:v[0] for c,v in streams.items()})
        qa.check(info["kept"]==previous["kept"]==sum(map(len,projected)) and previous["local"]==local,
                 "Thay đổi nguồn WILDTRACK")
        seal = runtime.write(dst/"seal.json",dict(policy=policy,predictions=trace.scoring.pins(rows),
                                                   local=local,kept=info["kept"],release=False))
        _,_,views = labels()
        refs = [trace.camera_boxes(v,streams) for v in views]
        packed = {}
        for c,stream in streams.items():
            prepared = boxes.prepare(c,stream[0],refs,projected)
            packed[c] = [(ids,tokens,te.overlap(gt,pred)) for ids,gt,tokens,pred,_,_ in prepared]
        scores = {}
        for arm in (*ARMS,*K20):
            scores[arm] = multiview(packed,boxes.keys(rows[arm],projected),expected["scores"][arm],
                                    arm in ("duel","K14R"))
            print(arm,scores[arm]["globalIDs"]["HOTA"],flush=True)
        trace.scoring.verify(rows,previous["predictions"])
    return seal,scores,audit


def run(root,out,part,digest=None):
    engine,trace = factors.start(part=="wild")
    from scripts import dense_hota,mot17_trackeval_compat as compat,mot17_subset_inference,mot17_trackeval_acquire
    from scripts.g04_history_latency import peak_bytes
    from . import transfer_boxes as boxes,transfer_rays as rays,context_replay as ctx
    from . import transfer_video as video,transfer_integrity,transfer_wild
    from packages.core2 import affinity,axes,reassign,exchange
    te.metrics()
    def config():
        extra = (te,qa,factors,trace,boxes,video,video.capture,video.DEV,video.real,video.HALL,video.citic,
                 dense_hota,compat,mot17_subset_inference,mot17_trackeval_acquire,joint,ctx,ctx.io,ctx.model,
                 rays,affinity,axes,reassign,exchange,transfer_integrity,transfer_wild)
        return dict(pipeline=trace.scoring.config(Path(__file__),part,extra),seed=22012,policy=runtime.pin(POLICY),
                    parent=digest or qa.VIDEO,trackeval=te.REV,source=te.SOURCE,fixture=te.FIXTURE,release=False)
    qa.check((part=="wild")==bool(digest),"Cần băm D5 chỉ cho WILDTRACK")
    cfg = config()
    out.mkdir(parents=True,exist_ok=False)
    pin = runtime.write(out/"config.json",cfg)
    start = perf_counter()
    if part=="wild":
        seal,scores,audit = wild(root,out,pin,engine,trace,digest)
    else:
        seal,scores,audit = caviar(root,out,pin,trace)
    qa.check(config()==cfg and runtime.pin(out/"seal.json")==seal and runtime.pin(out/"config.json")==pin,
             "Thay đổi mã hoặc nguồn")
    timing = dict(peakProcessBytes=peak_bytes(),seconds=perf_counter()-start,audit=audit)
    if part=="wild":
        timing["peakGPU"] = engine.wild.torch.cuda.max_memory_allocated()
    runtime.write(out/"timing.json",timing)
    print(runtime.write(out/"metrics.json",dict(seal=seal,scores=scores,release=False)))


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root",type=Path)
    parser.add_argument("out",type=Path)
    parser.add_argument("part",choices=["wild","caviar"])
    parser.add_argument("--digest")
    run(**vars(parser.parse_args()))
