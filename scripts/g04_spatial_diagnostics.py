"""D01 · Kiểm tra cạnh gán sàn và phép chiếu sau niêm phong, chỉ xuất số tổng."""
import argparse
from collections import Counter, defaultdict
from math import dist, isfinite
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path[:0] = [str(ROOT / ".tools" / s) for s in ("ss-cu121", "ss-box-test")]

import numpy as np
from scipy.spatial.distance import cdist

from scripts import core30_train, g04_crossing_study as driver, multiview_score as audit
from scripts.simulation.market_ai_release import require, sha

qa = core30_train.r.ft.qa


def margin(frame, refs, matches, t, index):
    """Chênh tổng mét nếu mất cạnh. None nếu buộc giảm số khớp."""
    actors, x = qa.positions(refs, t)
    names, y = qa.positions(frame, t)
    d = cdist(x, y)
    edges = [(actors.index(key), names.index(frame[i]["id"])) for i, key in matches.items()]
    before = sum(d[e] for e in edges)
    d[actors.index(matches[index]), names.index(frame[index]["id"])] = np.inf
    other = qa.pairs(d, .5)
    if len(other) < len(edges):
        return None
    delta = sum(d[e] for e in other)-before
    require(len(other) == len(edges) and delta >= -1e-8, "Không khớp phép gán cũ")
    return float(max(0., delta))


def votes(point, actor, tags):
    values = [tags.get(tuple(source)) for source in point["sources"]]
    known = set(values) - {None}
    if len(known) > 1:
        return "mixed"
    if not known:
        return "unknown"
    if actor not in known:
        return "other"
    return "partial" if None in values else "supported"


def quantiles(values):
    if not values:
        return dict(n=0, median=None, p95=None)
    require(all(map(isfinite, values)), "Không hữu hạn")
    return dict(n=len(values), median=float(np.median(values)), p95=float(np.percentile(values, 95)))


def inspect_edges(rows, truth, tags):
    pairings = [audit.matches(row, ref, t) for t, (row,ref) in enumerate(zip(rows,truth,strict=True))]
    counts, costs = defaultdict(Counter), defaultdict(list)
    last, memo = {}, {}
    for t,(row,matched) in enumerate(zip(rows,pairings,strict=True)):
        for i,actor in matched.items():
            prev = last.get(actor)
            last[actor] = (t,i)
            if prev is None:
                continue
            k,j = prev
            a,b = rows[k][j], row[i]
            change = a["id"] != b["id"]
            group = ("adjacent" if k == t-1 else "gap") if change else "stable"
            if not change and k < t-1:
                continue
            stat = counts[group]
            stat["total"] += 1
            va, vb = votes(a,actor,tags[k]), votes(b,actor,tags[t])
            stat["votes_"+va+"_"+vb] += 1
            for kind in {"other","mixed","unknown","partial"} & {va,vb}:
                stat["any_"+kind] += 1
            shared = set(map(tuple, a["sources"])) & set(map(tuple, b["sources"]))
            stat["shared_"+str(len(shared))] += 1
            stat["sharedSupported"] += int(any(
                tags[k].get(z)==actor==tags[t].get(z) for z in shared))
            if change:
                stat["coexist"] += int(any(p["id"]==a["id"] for p in row)
                                       or any(p["id"]==b["id"] for p in rows[k]))
            alternatives = []
            for h,l in ((k,j),(t,i)):
                if (h,l) not in memo:
                    memo[h,l] = margin(rows[h],truth[h],pairings[h],h,l)
                if memo[h,l] is not None:
                    alternatives.append(memo[h,l])
            stat["replaceableEnds_"+str(len(alternatives))] += 1
            if alternatives:
                cost = min(alternatives)
                costs[group].append(cost)
                stat["tie"] += int(cost<=1e-9)
                stat["within5cm"] += int(cost<=.05)
                stat["within10cm"] += int(cost<=.1)
                stat["within20cm"] += int(cost<=.2)
    return {k:dict(counts=dict(c), alternativeCostM=quantiles(costs[k])) for k,c in counts.items()}


def project(view, box, width, height):
    x,y,u,v = map(float,box)
    if not all(map(isfinite,(x,y,u,v))) or x>=u or y>=v:
        return "invalid", None
    if v>=height-2:
        return "bottom", None
    if x<=2 or u>=width-2:
        return "side", None
    if v<=0:
        return "invalid", None
    q = view.plane((x+u)/2, v)
    if q is None or not all(isfinite(a) and 0<=a<=b for a,b in zip(q,view.extent,strict=True)):
        return "outside", None
    return "valid", tuple(map(float,q))


def projections(rig, local, boxes, tags, truth, size):
    width,height = size
    result = {}
    for camera, stream in local.items():
        counts, values = Counter(), defaultdict(list)
        for frame, gt, labels, refs in zip(stream,boxes,tags,truth,strict=True):
            boxes_by_key = {str(k):v for k,v in gt[camera].items()}
            require(len(boxes_by_key)==len(gt[camera]), "Trùng mã hộp sau chuẩn hóa")
            actual = {r["id"]:(r["x"],r["y"]) for r in refs}
            for key, *raw in frame:
                counts["boxes"] += 1
                tag = labels.get((camera,key))
                if tag is None:
                    counts["noVote"] += 1
                    continue
                if tag not in actual:
                    counts["noFloor"] += 1
                    continue
                counts["matched"] += 1
                status, p = project(rig[camera], raw[:4], width,height)
                other, q = project(rig[camera], boxes_by_key[tag], width,height)
                counts["tracker_"+status] += 1
                counts["reference_"+other] += 1
                if p is not None:
                    values["tracker"].append(dist(p,actual[tag]))
                if q is not None:
                    values["reference"].append(dist(q,actual[tag]))
                if p is None or q is None:
                    continue
                col = int(3*(raw[0]+raw[2])/(2*width))
                row = int(3*raw[3]/height)
                region = f"{col},{row}"
                for name,point in (("tracker",p),("reference",q)):
                    err = dist(point,actual[tag])
                    values["paired_"+name].append(err)
                    values[region+"_"+name].append(err)
                values["boxDelta"].append(dist(p,q))
        result[str(camera)] = dict(counts=dict(counts),errorsM={
            key:quantiles(values[key]) for key in sorted(values)})
    return result


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("parent",type=Path)
    p.add_argument("out",type=Path)
    args=p.parse_args()
    run = driver.run
    run.source.engine.torch.set_num_threads(1)
    hashes = {name:driver.reference(args.parent,name) for name in driver.PARENTS}
    pins = {Path(m.__file__).name:sha(Path(m.__file__)) for m in (driver,audit,core30_train,qa)}
    pins["script"] = sha(Path(__file__))
    results={}
    for key in driver.prior.KEYS:
        local,rig,_,meta = run.inputs(key)
        truth,boxes = audit.references(key)
        labels = audit.votes(local,boxes)
        measures={}
        for base,files in hashes.items():
            rows = run.source.read(args.parent/key/(base+".json"), files[key])
            measures[base]=inspect_edges(rows,truth,labels)
            print(key,base,measures[base].get("adjacent",{}).get("counts",{}).get("total",0),flush=True)
        results[key]=dict(meta=meta,arms=measures,geometry=projections(
            rig,local,boxes,labels,truth,(640,360)))
    require(hashes=={name:driver.reference(args.parent,name) for name in driver.PARENTS}
            and pins["script"] == sha(Path(__file__)), "Đầu vào đã đổi")
    print(run.publish(args.out,dict(provenance="reconstructed",input="real",training=False,
          release=False,physicalSyncVerified=False,physicalAccuracy=None,radiusM=.5,
          region="cột,hàng từ 0 theo đáy hộp tracker trên lưới 3x3",
          parent=driver.PARENT,files=hashes,code=pins,results=results)))


if __name__=="__main__":
    main()
