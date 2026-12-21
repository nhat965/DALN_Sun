"""T06 · Khôi phục hộp có thật qua đoạn ngắn bằng hai phía của Duel thăm dò."""
from itertools import pairwise, permutations
from math import dist, isfinite

from .source_restart import _intact, _iou, _index
from .view_hypotheses import keys, xy


def _boxes(local, n):
    table = [{} for _ in range(n)]
    for c, frames in local.items():
        if type(c) is not int or c <= 0 or len(frames) != n:
            raise ValueError("Sai luồng camera")
        for row, boxes in zip(table, frames, strict=True):
            for box in boxes:
                if len(box)!=6 or not isinstance(box[0], str) or not box[0] or (c,box[0]) in row:
                    raise ValueError("Hộp trùng hoặc sai cấu trúc")
                row[c,box[0]] = box
    return table


def _intact_run(table, token, a, b):
    seq = [r.get(token) for r in table[a:b+1]]
    return all(box and _intact(box) for box in seq) and all(_iou(p,q)>=.5 for p,q in pairwise(seq))


def _hypotheses(track, table, a, t, b, hz):
    predicted = {}
    for name in track[a].keys() & track[b].keys():
        left, right = track[a][name], track[b][name]
        if dist(xy(left),xy(right)) > .15 + 2*(b-a)/hz:
            continue
        shared = keys(left) & keys(right)
        if len(shared)<2:
            continue
        # Mỗi khóa phải có hộp ở cả đoạn. Độ tin cậy tối thiểu của từng hộp
        # chỉ bắt buộc khi bổ sung nguồn vắng trong cụm, kiểm bên dưới.
        if any(not shared <= row.keys() for row in table[a:b+1]):
            continue
        pos = tuple((x*(b-t)+y*(t-a))/(b-a) for x,y in zip(xy(left),xy(right)))
        predicted[name] = shared,pos
    return predicted


def _components(observed, predicted):
    touching = {i:{k for k,(z,_) in predicted.items() if z & members}
                for i,members in enumerate(observed)}
    pending = {i for i,owners in touching.items() if owners}
    while pending:
        points = {min(pending)}
        while True:
            ids = set().union(*(touching[i] for i in points))
            expanded = {i for i in pending if touching[i]&ids}
            if expanded == points:
                break
            points = expanded
        pending -= points
        if len(points)==len(ids) and len(ids)<=3:
            yield sorted(points), sorted(ids)


def _clipped_run(table, token, a, b):
    """Chỉ xác nhận hộp liên tục. Không dùng mép dưới để đo vị trí chân."""
    seq = [r[token] for r in table[a:b+1]]
    for _,x,y,u,v,score in seq:
        if not (all(map(isfinite,(x,y,u,v,score))) and 2<x<u<638
                and 2<y<v<=360 and .15<=score<=1):
            return False
    return any(b[4]>=358 for b in seq) and all(_iou(p,q)>=.5 for p,q in pairwise(seq))


def _route(frame, predicted, table, a, t, b, clipped):
    seen = [keys(p) for p in frame]
    for indices, ids in _components(seen, predicted):
        old = set().union(*(seen[i] for i in indices))
        targets = set().union(*(predicted[k][0] for k in ids))
        if not old <= targets or not targets-old:
            continue
        if any(p["id"] in ids for i,p in enumerate(frame) if i not in indices):
            continue
        options = []
        for order in permutations(ids):
            score = 0.
            for i,k in zip(indices,order):
                z,pos = predicted[k]
                error = dist(xy(frame[i]),pos)
                if not seen[i]&z or error>.5:
                    break
                score += len(seen[i]&z) - error
            else:
                options.append((score,order))
        options.sort(reverse=True)
        if not options or (len(options)>1 and options[0][0]-options[1][0] <= .35):
            continue
        order = options[0][1]
        if all(frame[i]["id"]==k for i,k in zip(indices,order)):
            continue
        if clipped:
            def valid(i,k):
                wanted = predicted[k][0]
                intact = {z for z in wanted if _intact_run(table,z,a,b)}
                return (bool(intact) and
                        all(_clipped_run(table,z,a,b) for z in wanted-seen[i]-intact) and
                        any(z in intact or _clipped_run(table,z,a,b) for z in wanted&seen[i]))
            if not all(valid(i,k) for i,k in zip(indices,order)):
                continue
        else:
            if any(not _intact_run(table,token,a,b) for token in targets-old):
                continue
            if any(not any(_intact_run(table,token,a,b) for token in seen[i]&predicted[k][0])
                   for i,k in zip(indices,order)):
                continue
        yield dict(t=t, left=a, right=b, added=len(targets-old),
                   edits=[dict(i=i, owner=k, sources=[list(z) for z in sorted(predicted[k][0])],
                               position=list(predicted[k][1])) for i,k in zip(indices,order)])


def propose(frames, local, hz, *, enabled=False, clipped=False):
    """Cửa sổ hai phía, khoảng hở tối đa 0,2 giây. Không dùng điểm đã sửa làm neo."""
    if not enabled:
        return []
    if type(hz) is not int or hz<=0:
        raise ValueError("Sai nhịp")
    table = _boxes(local,len(frames))
    track = []
    for frame,row in zip(frames,table):
        if not _index(frame).keys() <= row.keys():
            raise ValueError("Thiếu hộp nguồn")
        names = {p["id"]:p for p in frame}
        if len(names)!=len(frame):
            raise ValueError("Trùng ID")
        track.append(names)
    events = []
    for t, frame in enumerate(frames):
        pending = []
        for gap in range(1,max(1,round(hz*.2))+1):
            for delta in range(1,gap+1):
                a,b = t-delta,t-delta+gap+1
                if a<0 or b>=len(frames):
                    continue
                hypotheses = _hypotheses(track,table,a,t,b,hz)
                pending.extend(_route(frame,hypotheses,table,a,t,b,clipped))
        # Mọi cửa sổ phải thống nhất chủ và nguồn. Ưu tiên đoạn gần nhất.
        used = set()
        def signature(e):
            return tuple((v["i"],v["owner"],tuple(map(tuple,v["sources"]))) for v in e["edits"])
        def resources(e):
            return ({("i",v["i"]) for v in e["edits"]} | {("id",v["owner"]) for v in e["edits"]}
                    | {tuple(z) for v in e["edits"] for z in v["sources"]})
        for e in pending:
            active = resources(e)
            if used & active or any(active & resources(r) and signature(r)!=signature(e) for r in pending):
                continue
            events.append(e)
            used |= active
    return events


def apply(frames, events, *, ids=False, sources=False, position=False):
    if not (ids or sources or position):
        return frames
    result = [list(r) for r in frames]
    for event in events:
        row = result[event["t"]]
        for v in event["edits"]:
            i = v["i"]
            p = dict(row[i])
            if ids:
                p["id"] = v["owner"]
            if sources:
                p["sources"] = v["sources"]
            if position:
                p["x"],p["y"] = v["position"]
            row[i] = p
    for row in result:
        _index(row)
        if len({p["id"] for p in row})!=len(row):
            raise ValueError("Va chạm ID")
    return result
