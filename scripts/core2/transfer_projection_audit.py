"""EXT-D20. Kiểm toán nguồn vị trí sàn WILDTRACK, không chỉnh sửa phép chiếu hay dự đoán."""
import argparse
from collections import Counter, defaultdict
from math import dist, isfinite
from pathlib import Path
from time import perf_counter

from . import runtime, transfer_check as qa, transfer_factors as factors, transfer_visibility as vis

POLICY = qa.REPORT/"EXTERNAL_ATTRIBUTION_PROTOCOL.md"
D13 = "97870705bca079934382892a16c6bf8fb46d3d75bb3dde1fb10c4b0fffdca1cc"
ARMS = ("duel", "fixed", "K01R", "K14R", "K19")
TP = ("agrees", "different", "mixedTp", "noVoteTp")
FP = ("alreadyHit", "notHit", "mixedFp", "noVoteFp")


def quantile(values, p):
    if not values:
        return None
    z = (len(values)-1)*p
    i = int(z)
    return values[i] + (values[min(i+1,len(values)-1)]-values[i])*(z-i)


def residuals(data, truth, local, hits, stable, cams):
    """Dùng ghép trước chiếu, gồm cả quan sát rơi ngoài sàn. Tách hộp không có phiếu."""
    buckets = defaultdict(Counter)
    errors = defaultdict(list)
    for row, gt, raw, post, strict in zip(data,truth,local,hits,stable,strict=True):
        people = {r["id"]:(r["x"],r["y"]) for r in gt}
        qa.check(len(people)==len(gt) and raw.keys()==post.keys()==strict.keys()==set(cams),
                 "Lặp nhãn hoặc thiếu góc")
        for c in cams:
            ref = {k:v for v,k in raw[c].items()}
            qa.check(len(ref)==len(raw[c]) and ref.keys()<=row.keys() and
                     all(k[0]==c and v in people for k,v in ref.items()),"Khớp nguồn không đơn trị")
            expected = {v:k for k,v in ref.items() if row[k].sample.xy is not None}
            qa.check({v:t[0] for v,t in post[c].items()}==expected and
                     strict[c].items()<=raw[c].items(),"Đổi hộp khi chiếu hoặc lọc ổn định")
            for token,o in row.items():
                if token[0]!=c:
                    continue
                _,top,_,bottom = o.sample.box
                kind = "head" if bottom>=358 and top>2 else "foot"
                actor = ref.get(token)
                xy = o.sample.xy
                for rule in ("full","stable"):
                    if rule=="stable" and actor not in strict[c]:
                        continue
                    for part in ("all",kind):
                        rec = c,part,rule
                        counter = buckets[rec]
                        counter["observed"] += 1
                        if actor is None:
                            counter["noBoxOutside" if xy is None else "noBoxProjected"] += 1
                        elif xy is None:
                            counter["outside"] += 1
                        else:
                            d = dist(people[actor],xy)
                            qa.check(isfinite(d),"Sai tọa độ")
                            errors[rec].append(d)
    results = []
    for c in cams:
        for part in ("all","head","foot"):
            for rule in ("full","stable"):
                rec = c,part,rule
                v = buckets[rec]
                values = sorted(errors[rec])
                n = len(values)
                inlier = sum(d<=.5 for d in values)
                qa.check(v["observed"]==v["outside"]+n+v["noBoxProjected"]+v["noBoxOutside"],
                         "Lệch phân loại nguồn")
                results.append(dict(camera=c,point=part,rule=rule,observed=v["observed"],
                                    noBoxProjected=v["noBoxProjected"],noBoxOutside=v["noBoxOutside"],
                                    matched=n+v["outside"],outside=v["outside"],projected=n,within50=inlier,
                                    share=inlier/n if n else None,p50=quantile(values,.5),p90=quantile(values,.9)))
    return results


def attributes(frame, matches, votes, expected):
    """Mỗi điểm vào đúng một nhóm. Không ngoại suy nhãn cho nguồn chưa khớp hộp."""
    found = set(matches.values())
    qa.check(len(found)==len(matches) and set(matches)<=set(range(len(frame))) and
             set(votes)<=expected,"Sai khớp tham chiếu")
    seen = set()
    for j,p in enumerate(frame):
        keys = [tuple(v) for v in p["sources"]]
        qa.check(keys and len({k[0] for k in keys})==len(keys) and not seen.intersection(keys)
                 and set(keys)<=expected,"Trùng hoặc lạ nguồn")
        seen.update(keys)
        people = {votes[k] for k in keys if k in votes}
        if j in matches:
            state = ("noVoteTp" if not people else "mixedTp" if len(people)>1 else
                     "agrees" if matches[j] in people else "different")
        else:
            state = ("noVoteFp" if not people else "mixedFp" if len(people)>1 else
                     "alreadyHit" if people<=found else "notHit")
        yield len(keys),keys[0][0] if len(keys)==1 else 0,state
    qa.check(seen==expected,"Thất thoát nguồn khi phân loại")


def classify(scoring, arm, rows, truth, hits, projected, ref):
    stats = defaultdict(Counter)
    for t,(row,gt,v,kept) in enumerate(zip(rows,truth,hits,projected,strict=True)):
        matches = scoring.core30_train.matches(row,gt,t)
        votes = {token:p for cand in v.values() for p,(token,_) in cand.items()}
        qa.check(len(votes)==sum(map(len,v.values())),"Trùng phiếu")
        for n,c,k in attributes(row,matches,votes,kept):
            stats[n,c][k] += 1
    summary = []
    for (n,c),counts in sorted(stats.items()):
        summary.append(dict(arm=arm,sourceCount=n,singleCamera=c,tp=sum(counts[k] for k in TP),
                            fp=sum(counts[k] for k in FP),**{k:counts[k] for k in TP+FP}))
    qa.check(sum(d["tp"] for d in summary)==ref["tp"]==sum(map(len,truth))-ref["fn"] and
             sum(d["fp"] for d in summary)==ref["fp"] and
             sum(d["sourceCount"]*(d["tp"]+d["fp"]) for d in summary)==sum(map(len,projected)),
             "Sai tổng X03")
    return summary


def run(root,out):
    engine,trace = factors.start(True)
    from . import transfer_boxes as boxes,transfer_video,transfer_wild,transfer_integrity
    from scripts.g04_history_latency import peak_bytes
    base,subset,pin,old = factors.BASE["wild"]
    source = runtime.verify(root/base/"seal.json",pin)
    control = runtime.verify(root/base/"metrics.json",old)
    ref = qa.pair(root,"EXT-D13a","EXT-D13b",D13)[3]
    extra = (trace,trace.pair_index,trace.pairs,boxes,qa,factors,vis,vis.gaps,
             transfer_video,transfer_wild,transfer_integrity)

    def config():
        return dict(pipeline=trace.scoring.config(Path(__file__),"wild",extra),parent=pin,scores=old,
                    policy=runtime.pin(POLICY),seed=22012,views=D13,arms=ARMS,release=False)

    out.mkdir(exist_ok=False,parents=True)
    cfg = config()
    policy = runtime.write(out/"config.json",cfg)
    begin = perf_counter()
    with factors.source(root,"wild",engine,source) as (scope,streams,proj,floor,labels,audit):
        data = [{o.sample.token:o for o in f} for f in engine.frames(scope,streams,proj)]
        rows,info,_ = engine.run(scope,[tuple(f.values()) for f in data],floor=floor)
        trace.scoring.verify(rows,source["predictions"][subset])
        qa.check(info==source["diagnostics"][subset] and info["ticks"]==400,"Thay quan sát X03")
        seal = runtime.write(out/"seal.json",dict(policy=policy,predictions=source["predictions"][subset],
                                                  diagnostics=info,release=False))
        print("Đã khóa",seal,flush=True)
        projected = [{k for k,o in f.items() if o.sample.xy is not None} for f in data]
        _,truth,views = labels()
        refs = [trace.camera_boxes(v,streams) for v in views]
        before = vis.before_projection(boxes,streams,refs)
        _,hits = vis.gaps.pack(boxes,trace,streams,refs,projected)
        cameras = vis.count_view(refs,before,hits,projected)
        qa.check(cameras==ref["cameras"],"Lệch D13")
        stable = [{} for _ in data]
        for c,(local,_) in streams.items():
            for t,frame in enumerate(local):
                names,states = trace.pair_index.ballot_table(frame,refs[t][c])
                stable[t][c] = {p:k for p,k in before[t][c].items()
                                if names.get(k[1])==p and states.get(k[1])=="stable"}
        errors = residuals(data,truth,before,hits,stable,scope.cameras)
        for v in cameras:
            c = v["camera"]
            e = next(r for r in errors if (r["camera"],r["point"],r["rule"])==(c,"all","full"))
            qa.check((e["matched"],e["outside"],e["projected"])==(v["local"],v["lost"],v["projected"])
                     and e["observed"]==info["cameras"][str(c)]["observed"],"Lệch số lượng D13")
        result = []
        for arm in ARMS:
            result.extend(classify(trace.scoring,arm,rows[arm],truth,hits,projected,
                                   control["scores"][subset][arm]))
        trace.scoring.verify(rows,source["predictions"][subset])
    qa.check(cfg==config() and runtime.pin(out/"seal.json")==seal,"Thay cấu hình")
    runtime.write(out/"timing.json",dict(seconds=perf_counter()-begin,peakProcessBytes=peak_bytes(),
                                        peakGPU=engine.wild.torch.cuda.max_memory_allocated(),audit=audit))
    print(runtime.write(out/"metrics.json",dict(seal=seal,errors=errors,groups=result,release=False)))


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root",type=Path)
    parser.add_argument("out",type=Path)
    run(**vars(parser.parse_args()))
