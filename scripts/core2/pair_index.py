"""D11R. Chứng minh hai đường tạo cặp theo từng khung, không dùng trong dự đoán."""
import argparse
from collections import defaultdict, Counter
import hashlib
from itertools import combinations
import json
from math import dist
from pathlib import Path

from . import ballot_stability as d11, intervals, runtime, score, witness_score as d10
from packages.core2 import witnesses

D10 = "e15b38a1240719b31d134b2335f7b72d915d513d176393a0f0a6f7d6e3000c73"
D11 = "6aea4247223fbcccbce4678800a8462eb78ba5767e98e4c5564bf14927c1c5c9"


def _rect(b, dx=0, dy=0):
    x0,y0,x1,y1 = b
    return max(0,x0+dx),max(0,y0+dy),min(640,x1+dx),min(360,y1+dy)


def _area(a):
    return max(0,a[2]-a[0])*max(0,a[3]-a[1])


def _iou(a, b):
    inter = (max(a[0],b[0]),max(a[1],b[1]),min(a[2],b[2]),min(a[3],b[3]))
    area = _area(inter)
    return area/max(1, _area(a)+_area(b)-area)


def mutual(values, rivals):
    if not values:
        return None
    j = max(range(len(values)),key=values.__getitem__)
    if (values[j] >= .5 and values[j] - max((x for i,x in enumerate(values) if i != j),default=0.) >= .1
            and values[j] - rivals[j] >= .1):
        return j
    return None


def ballot_table(local, boxes):
    """Tính lại toàn ma trận hộp, độc lập với hàm IoU của D11."""
    ids = [str(x) for x in boxes]
    refs = [_rect(b) for b in boxes.values()]
    sources = [s[0] for s in local]
    if len(set(ids)) != len(ids) or len(set(sources)) != len(sources):
        raise ValueError("Trùng hộp nguồn hoặc tham chiếu")
    candidates = [s[1:5] for s in local]
    ious = [[_iou(_rect(box),ref) for ref in refs] for box in candidates]
    votes, state = {}, {}
    for i,(token,box) in enumerate(zip(sources,candidates,strict=True)):
        others = [max((r[j] for k,r in enumerate(ious) if k != i),default=0.) for j in range(len(refs))]
        winner = mutual(ious[i], others)
        if winner is None:
            continue
        votes[token] = ids[winner]
        changes = set()
        for d in (-3,3):
            for shifted in (_rect(box,d,0),_rect(box,0,d)):
                changes.add(mutual([_iou(shifted,r) for r in refs],others))
        state[token] = ("changed" if changes-{None,winner} else "unstable" if None in changes else "stable")
    return votes,state


def independent_starts(trace):
    last, history = {}, []
    for i,record in enumerate(trace):
        if record["t"] != i:
            raise ValueError("Đảo thời gian")
        frame = {}
        for camera, packet in record["detector"].items():
            for local, _, status, kind, restart in packet["tracks"]:
                if status != "ACTIVE" or kind != "OBSERVED":
                    continue
                key = int(camera),local
                if key in frame:
                    raise ValueError("Trùng local")
                previous,begin = last.get(key,(-99,None))
                first = begin if not restart and previous == i-1 else i
                frame[key] = first
                last[key] = i,first
        if set(frame) != {(z["camera"],z["local"]) for z in record["observations"]}:
            raise ValueError("Sai tập local")
        history.append(frame)
    return history


def periods(rows, starts):
    """Tra từng đoạn qua thời gian. Tách khi chỉ số nhóm khác nhau, không so giá trị mã."""
    index, angles = defaultdict(dict), []
    keys = set()
    for t,(frame,current) in enumerate(zip(rows,starts,strict=True)):
        views = []
        for j,p in enumerate(frame):
            members = sorted((c,z,current[c,z]) for c,z in p["sources"])
            seen = {z[0] for z in members}
            if not members or len(members)!=len(seen):
                raise ValueError("Nhóm thiếu hoặc lặp camera")
            views.append(seen)
            for segment in members:
                if t in index[segment]:
                    raise ValueError("Đoạn xuất hiện hai lần tại một mốc")
                index[segment][t] = j
            keys.update(combinations(members,2))
        angles.append(views)
    separate, competitors = {},{}
    for pair in sorted(keys):
        x,y = (index[k] for k in pair)
        ts = sorted(t for t in x.keys() & y.keys() if x[t]!=y[t])
        separate[pair] = ts
        contests = []
        for t in ts:
            overlap = sorted(angles[t][x[t]] & angles[t][y[t]])
            if overlap:
                contests.append((t,tuple(overlap)))
        competitors[pair] = contests
    return separate,competitors


def assert_periods(splits,rivals,history):
    if splits != history.splits:
        raise ValueError("Thay giờ tách hoặc nhân chứng")
    if rivals != {k:[(v.tick,v.rivals) for v in vv] for k,vv in history.rivals.items()}:
        raise ValueError("Đổi nguồn đối thủ")


def verify_votes(raw, boxes, actual, states):
    known,qualities = [],[]
    for t,bank in enumerate(boxes):
        by_cam,stability = {},{}
        for c in bank:
            who,health = ballot_table(raw[c][t],bank[c])
            by_cam.update({(c,k):v for k,v in who.items()})
            stability.update({(c,k):v for k,v in health.items()})
        if by_cam!=actual[t] or states[t]!=stability:
            raise ValueError("Sai từng phiếu ở một góc")
        known.append(by_cam)
        qualities.append(stability)
    return known,qualities


def digest(events):
    value = hashlib.sha256()
    for row in events:
        value.update(json.dumps(row,separators=(",",":"),ensure_ascii=False).encode()+b"\n")
    return value.hexdigest()


def event_table(rows, starts, votes, stable, splits, *, history=None):
    records = []
    for t,(frame,clock,labels,state) in enumerate(zip(rows,starts,votes,stable,strict=True)):
        events = []
        for entry in frame:
            for a,b in combinations(sorted(map(tuple,entry["sources"])),2):
                pair = (((*a,clock[a]),(*b,clock[b])) if history is None else history.proof(t,a,b).pair)
                category = ("unknown" if a not in labels or b not in labels else
                            "same" if labels[a]==labels[b] else "different")
                events.append((t,pair,category,state.get(a),state.get(b),bool(splits[pair])))
        records.extend(sorted(events))
    return records


def report(records,votes,clock,truth,trace):
    summary, cam, pair = Counter(),defaultdict(Counter),defaultdict(Counter)
    prior, by_tick = {},defaultdict(set)
    targeted = []
    for t,(frame,begin) in enumerate(zip(votes,clock,strict=True)):
        for z,who in frame.items():
            token = *z,begin[z]
            previous = prior.get(token)
            if previous and previous[1]!=who:
                by_tick[t].add(z)
                summary["voteTransitions"] += 1
                summary["adjacentTransitions"] += int(previous[0]==t-1)
            prior[token] = t,who
    sources = [{(o["camera"],o["local"]):o["projected"] for o in frame["observations"]} for frame in trace]
    floors = [{p["id"]:(p["x"],p["y"]) for p in row} for row in truth]
    for r in records:
        t,(u,v),kind,first,second,separate = r
        for c in (u[0],v[0]):
            cam[c][kind] += 1
        pair[f"{u[0]}-{v[0]}"][kind] += 1
        summary[kind] += 1
        if kind != "different":
            continue
        a,b = u[:2],v[:2]
        summary["onChange"] += int(bool({a,b} & by_tick[t]))
        if separate:
            continue
        targeted.append(r)
        fixed = first == second == "stable"
        x,y = (floors[t][votes[t][z]] for z in (a,b))
        da = dist(x,sources[t][a][:2])-dist(y,sources[t][a][:2])
        db = dist(y,sources[t][b][:2])-dist(x,sources[t][b][:2])
        summary["stable"] += int(fixed)
        summary["stableAndDisagree"] += int(fixed and max(da,db)>0)
        summary["bothStrictlyCloser"] += int(max(da,db)<0)
        summary["oneTied"] += int(da==0 or db==0)
        summary["changeWhileTogether"] += int(bool({a,b} & by_tick[t]))
    return dict(summary=summary,cameras=cam,pairs=pair,allSHA=digest(records),subsetSHA=digest(targeted),
                neverSeparate=len(targeted))


def session(a01,root,key,entry,known,former):
    rows = runtime.verify(root/"K13"/key/"stable.json",entry["files"]["stable"]["prediction"])
    old = runtime.verify(root/"K07"/key/"peer_duel.json",former["files"]["peer_duel"]["prediction"])
    intervals.immutable(old,rows)
    local,_,_,meta = score.metric.run.inputs(key)
    truth,boxes = score.metric.audit.references(key)
    labels = score.metric.audit.votes(local,boxes)
    strict = score.metric.alignment.reciprocal(local,boxes,labels)
    if meta!=entry["meta"] or former["meta"]!=meta:
        raise ValueError("Đổi phiên")
    path = a01/key/"source.jsonl.gz"
    starts = intervals.history(path,meta)
    clock = independent_starts(score.read_before(path))
    if clock != starts:
        raise ValueError("Sai khóa đoạn")
    splits, rivals = periods(rows,clock)
    first,second = (witnesses.History(r,starts,meta["fps"]) for r in (rows,old))
    for history in (first,second):
        assert_periods(splits,rivals,history)
    quality,frequency = d11.robustness(local,boxes,strict)
    votes,state = verify_votes(local,boxes,strict,quality)
    independent = event_table(rows,clock,votes,state,splits)
    for p,h in ((rows,first),(old,second)):
        if independent != event_table(p,starts,strict,quality,h.splits,history=h):
            raise ValueError("Sai thời điểm, cặp, phiếu hoặc camera")
    output = report(independent,votes,clock,truth,score.read_before(path))
    check10 = d10.summarize(old,strict,second)
    hits = [score.metric.audit.matches(f,gt,t) for t,(f,gt) in enumerate(zip(rows,truth,strict=True))]
    check11 = d11.summarize(rows,starts,meta["fps"],strict,quality,truth,hits,score.read_before(path))
    check11["votes"] = frequency
    if (check10!=known[0] or check11!=known[1] or output["neverSeparate"]!=check10["alwaysTogether"]
            or output["summary"]["different"]!=check10["pairs"]["different"]):
        raise ValueError("Sai tổng D10 hoặc D11")
    return output


def run(a01,root,out):
    parent,former = (score.validate(a01,root/n,pin,"core2")[0]
                     for n,pin in (("K13",d11.PARENT),("K07",d10.PARENT)))
    prior = [runtime.verify(root/(name+"-report.json"),pin) for name,pin in (("D10",D10),("D11",D11))]
    spec = score.settings()
    data = {}
    for key,v in parent["index"].items():
        known = [f["results"][key] for f in prior]
        r = session(a01,root,key,v,known,former["index"][key])
        print(key,r["summary"],r["neverSeparate"],r["subsetSHA"],flush=True)
        data[key] = r
    if (runtime.pin(root/"K13/seal.json")!=d11.PARENT or runtime.pin(root/"K07/seal.json")!=d10.PARENT
            or spec!=score.settings()):
        raise ValueError("Đổi bộ chấm")
    print(runtime.write(out,dict(results=data,d10=D10,d11=D11,score=spec,release=False,
                                 driver=runtime.pin(Path(__file__)),code={m.__name__:runtime.pin(Path(m.__file__))
                                                                        for m in (d10,d11,witnesses,intervals)})))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for name in ("a01","root","out"):
        p.add_argument(name,type=Path)
    run(**vars(p.parse_args()))
