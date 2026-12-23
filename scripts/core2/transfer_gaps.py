"""EXT-D7. Đo các cơ hội giữ mã theo nguồn đầu cuối và camera khác còn quan sát."""
from collections import Counter
from pathlib import Path
from time import perf_counter
import argparse

from . import runtime,transfer_factors as factors,transfer_check as qa,transfer_gap_events as events

POLICY = qa.REPORT/"EXTERNAL_GAPS_PROTOCOL.md"
D5 = "62d801842a4de615a134fc5494722013987538492921a12a34cf5bbee54d3925"
D1 = "b390303704f9b2cf1cb08693cb36a4bc274b919c56c0d81a9a6a375569810c7e"
CONTRASTS = (("duel","K14R"),("duel","K01R"),("duel","fixed"),("duel","graph_mean_duel"),
             ("graph_mean_duel","graph_robust_duel"),("graph_robust_duel","K01R"),
             ("K01R","K14R"),("K14R","K19"),("duel","duel_K19"),("fixed","K01R"))


def pack(boxes,trace,streams,refs,projected):
    hits = [{} for _ in refs]
    tables = {}
    for c,(local,_) in streams.items():
        tables[c] = boxes.prepare(c,local,refs,projected)
        for t,(names,_,tokens,_,_,pairs) in enumerate(tables[c]):
            votes,states = trace.pair_index.ballot_table(local[t],refs[t][c])
            frame = {}
            for i,j in pairs:
                key = tokens[j][1]
                strong = votes.get(key)==names[i] and states.get(key)=="stable"
                frame[names[i]] = tokens[j],strong
            qa.check(len(frame)==len(pairs)==len(set(v[0] for v in frame.values())),"Khớp hộp không đơn trị")
            hits[t][c] = frame
    return tables,hits


def per_arm(boxes,table,owner,index):
    gt,pred,counts = Counter(),Counter(),Counter()
    for frames in table.values():
        for (actors,_,tokens,_,links,_),ids in zip(frames,owner,strict=True):
            gt.update(actors)
            pred.update(ids[k] for k in tokens)
            counts.update((actors[i],ids[tokens[j]]) for i,j in links)
    metric = boxes.assignment(counts,gt,pred,True)
    for kind in ("adjacent","gap"):
        group = index["full",kind,"total","all"]
        metric[kind] = len(group)
        metric[kind+"Changes"] = sum(owner[z.start][z.left]!=owner[z.stop][z.right] for z in group)
    metric["IDSW"] = metric["adjacentChanges"]+metric["gapChanges"]
    return metric


def run(root,out):
    engine,trace = factors.start(True)
    from . import transfer_boxes as boxes,transfer_video,transfer_wild,transfer_integrity
    from scripts.g04_history_latency import peak_bytes
    base,subset,pin,_ = factors.BASE["wild"]
    source = runtime.verify(root/base/"seal.json",pin)
    first = runtime.verify(root/"EXT-D1Wa/metrics.json",D1)
    original = runtime.verify(root/"EXT-D1Wa/seal.json",first["seal"])
    check = runtime.verify(root/"EXT-D5a/metrics.json",D5)
    previous = runtime.verify(root/"EXT-D5a/seal.json",check["seal"])
    extra = (trace,trace.pair_index,trace.pairs,boxes,qa,events,factors,transfer_video,transfer_wild,transfer_integrity)
    def configuration():
        return dict(pipeline=trace.scoring.config(Path(__file__),"wild",extra),seed=22012,
                    parent=pin,controls=[D1,D5],policy=runtime.pin(POLICY),release=False)
    out.mkdir(parents=True,exist_ok=False)
    cfg = configuration()
    stamp = runtime.write(out/"config.json",cfg)
    start = perf_counter()
    with factors.source(root,"wild",engine,source) as (scope,streams,proj,floor,labels,audit):
        data = [{o.sample.token:o for o in f} for f in engine.frames(scope,streams,proj)]
        rows,info,_ = engine.run(scope,[tuple(f.values()) for f in data],floor=floor)
        trace.scoring.verify(rows,source["predictions"][subset])
        factor_rows,logs,total = factors.factorial(engine,trace,scope,data,floor)
        trace.scoring.verify(factor_rows,original["predictions"])
        del logs
        qa.check(total==original["fallback"] and info["kept"]==previous["kept"],"Đổi số nhóm hoặc nguồn")
        qa.check(runtime.digest({c:v[0] for c,v in streams.items()})==previous["local"],"Đổi local")
        rows.update(factor_rows)
        pins = trace.scoring.pins(rows)
        seal = runtime.write(out/"seal.json",dict(policy=stamp,predictions=pins,release=False))
        print("Đã khóa",seal,flush=True)
        projected = [{k for k,o in f.items() if o.sample.xy is not None} for f in data]
        owners = {k:boxes.keys(v,projected) for k,v in rows.items()}
        _,_,views = labels()
        refs = [trace.camera_boxes(v,streams) for v in views]
        table,hits = pack(boxes,trace,streams,refs,projected)
        index = events.groups(events.pairs(hits,refs))
        scores = {}
        for arm,owner in owners.items():
            m = scores[arm] = per_arm(boxes,table,owner,index)
            if arm in source["predictions"][subset]:
                qa.check(all(check["scores"][arm][k]==v for k,v in m.items()),"Lệch D5 "+arm)
        comparisons = {}
        for a,b in CONTRASTS:
            key = a+"__"+b
            detail = (a,b) in (("duel","K14R"),("duel","fixed"),("duel","graph_mean_duel"),("K01R","K14R"))
            bank = events.comparison(index,owners[a],owners[b],streams,detail)
            for row in bank:
                if row["rule"]=="full" and row["axis"]=="total":
                    k = row["kind"]+"Changes"
                    qa.check(row["before"]==scores[a][k] and row["after"]==scores[b][k],"Lệch số đổi")
                    print(key,row["kind"],row["before"],row["after"],flush=True)
            comparisons[key] = bank
        trace.scoring.verify(rows,pins)
    qa.check(runtime.pin(out/"seal.json")==seal and configuration()==cfg,"Đổi cấu hình")
    runtime.write(out/"timing.json",dict(peakProcessBytes=peak_bytes(),seconds=perf_counter()-start,
                                        audit=audit,peakGPU=engine.wild.torch.cuda.max_memory_allocated()))
    print(runtime.write(out/"metrics.json",dict(seal=seal,scores=scores,comparisons=comparisons,release=False)))


if __name__=="__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("root",type=Path)
    p.add_argument("out",type=Path)
    run(**vars(p.parse_args()))
