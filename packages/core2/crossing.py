"""K12. So sánh phân hoạch một và hai người trên đoạn nhập tạm thời, ngoại tuyến."""
from collections import Counter, defaultdict
from dataclasses import dataclass
from itertools import combinations, product
from math import dist, isfinite, log

from . import graph
from .rescue import Config, segment, xy
from .geometry import isotropic

MODES = ("control", "owner", "strict", "bracket", "guide", "leave_out")


@dataclass(frozen=True)
class Episode:
    tick: int
    slot: int
    owners: tuple[str, str]
    left: int
    right: int
    seeds: tuple[tuple[tuple[int, str], ...], tuple[tuple[int, str], ...]]
    conflicting: int


def episode(t, slot, item, history):
    """Chỉ can thiệp nếu có một cặp chủ duy nhất và thiếu một người trong cặp."""
    pairs, present = [], history.maps[t]
    for a,b in combinations(sorted(map(tuple,item["sources"])),2):
        proof = history.proof(t,a,b)
        if proof.bridge is None:
            continue
        x,y = proof.bridge
        if y.tick-x.tick > history.radius or item["id"] not in x.owners:
            continue
        if all(g in present for g in x.owners):
            continue
        pairs.append((y.tick-x.tick,x.tick,y.tick,dict(zip(x.owners,(a,b),strict=True))))
    if not pairs:
        return None, "no_pair"
    owners = tuple(sorted(pairs[0][-1]))
    if any(sorted(z[-1]) != list(owners) for z in pairs):
        return None, "three_owners"
    _,l,r,ref = min(pairs, key=lambda z:z[:3])
    # Các cặp có thời điểm khác có thể ủng hộ cùng chủ nhưng không được dùng làm
    # chứng cứ hai đầu nếu không đồng hiện tại chính l và r.
    seeds = [set() for _ in owners]
    for _,_,_,d in pairs:
        for i,g in enumerate(owners):
            z = d[g]
            if all(history.index[u].get(z) == g and history.starts[u][z] == history.starts[t][z]
                   for u in (l,r)):
                seeds[i].add(z)
    if not all(seeds) or seeds[0] & seeds[1]:
        return None, "inconsistent"
    return Episode(t,slot,owners,l,r,tuple(tuple(sorted(p)) for p in seeds),len(pairs)), None


def proposals(rows, history):
    found, stats = [], Counter()
    for t,row in enumerate(rows):
        pending, touched = [], Counter()
        for i,item in enumerate(row):
            q, reason = episode(t,i,item,history)
            if q is None:
                stats[reason] += 1
            else:
                pending.append(q)
                touched.update(q.owners)
        for q in pending:
            if any(touched[g] != 1 for g in q.owners):
                stats["competing"] += 1
            else:
                found.append(q)
                stats["eligible"] += 1
    if stats.total() != sum(map(len, rows)):
        raise ValueError("Thiếu trạng thái nhóm")
    return found, stats


def anchors(owners, data, q, exclude=False):
    """Đường nối từ hai quan sát cũ. Nhánh loại góc không có đường thay thế thì chờ."""
    paths = []
    for team, name in enumerate(q.owners):
        ends = []
        for t in (q.left,q.right):
            item = owners[t][name]
            if exclude:
                omit = {z[0] for z in q.seeds[team]}
                members = tuple(data[t][tuple(z)] for z in item["sources"] if z[0] not in omit)
                if not members:
                    return None
                ends.append(graph.fuse(members,robust=True).xy)
            else:
                ends.append(xy(item))
        paths.append(tuple(ends))
    return paths


def loss(point, ref, covariance):
    """Sai số Mahalanobis với phần đuôi tuyến tính. Chưa hiệu chuẩn xác suất."""
    v = covariance.distance2(point[0]-ref[0],point[1]-ref[1])
    return v if v <= 2.25 else 3*v**.5-2.25


def compare(samples, seeds, guides, floor=.18):
    """Tìm cấu hình ít tổn thất nhất dưới các cặp chứng cứ tách độc lập."""
    if not isfinite(floor) or floor <= 0 or len(guides)!=2 or not all(seeds):
        raise ValueError("Sai thang hoặc thiếu giả thuyết")
    sources = [p.sample.token for p in samples]
    if (not set(seeds[0]+seeds[1]) <= set(sources) or set(seeds[0]) & set(seeds[1])
            or len({z[0] for z in sources}) != len(sources)):
        raise ValueError("Xung đột nguồn neo")
    cost = [[loss(o.sample.xy, ref, o.sample.uncertainty+isotropic(floor)) for ref in guides] for o in samples]
    single = [sum(c[i] for c in cost) for i in range(2)]
    allowed = [(0,) if z in seeds[0] else (1,) if z in seeds[1] else (0,1) for z in sources]
    # Mô hình hai tâm tốn thêm hai tham số vị trí. Chi phí phân hoạch không phải xác suất.
    penalty = 2*log(len(sources)*2)
    best, flags = min((sum(c[i] for c,i in zip(cost,assign,strict=True))+penalty,assign)
                      for assign in product(*allowed))
    return tuple(single),best,flags


def alternatives(q, rows, owners, data, hz, *, exclude=False, cfg=Config(), floor=.18):
    paths = anchors(owners,data,q,exclude)
    if not paths:
        return None,"no_external"
    item = rows[q.tick][q.slot]
    samples = tuple(data[q.tick][tuple(s)] for s in item["sources"])
    guides = []
    for left,right in paths:
        u = (q.tick-q.left)/(q.right-q.left)
        guide = tuple(x+(y-x)*u for x,y in zip(left,right,strict=True))
        if not segment(left,right,q.left,q.right,q.tick,guide,hz,cfg):
            return None,"anchor_speed"
        guides.append(guide)
    one,two,flags = compare(samples,q.seeds,guides,floor)
    winner = min(range(2), key=lambda i:(dist(xy(item),guides[i]),q.owners[i]!=item["id"]))
    parts = tuple(graph.fuse(tuple(o for o,a in zip(samples,flags,strict=True) if a == i),robust=True)
                  for i in range(2))
    if any(segment(*paths[i],q.left,q.right,q.tick,g.xy,hz,cfg) is None for i,g in enumerate(parts)):
        return None,"speed"
    return dict(paths=paths,guides=guides,one=one,two=two,flags=flags,winner=winner,groups=parts), None


def choose(q, mode, item, fit, logits):
    if mode == "control":
        return None, "control"
    if mode not in MODES:
        raise ValueError("Sai nhánh")
    if mode == "owner":
        i = fit["winner"]
        if q.owners[i] == item["id"]:
            return None, "kept_owner"
        return [dict(item,id=q.owners[i])], None
    if min(fit["one"]) <= fit["two"]:
        return None,"one_path"
    if len(logits)!=2 or not all(map(isfinite,logits)):
        raise ValueError("Thiếu logit hai nhóm")
    if max(logits)<0 or (min(logits)<0 and mode=="strict"):
        return None,"support"
    out = []
    for j,g in enumerate(fit["groups"]):
        x,y = g.xy
        if mode in ("guide","leave_out"):
            x,y = (x+fit["guides"][j][0])*.5,(y+fit["guides"][j][1])*.5
        out.append(dict(g.point(),id=q.owners[j],x=x,y=y))
    return out,None


def coherent(rows, edits, hz, cfg=Config()):
    """Cấm bước nhảy bên cạnh điểm mới. Gỡ ứng viên liên quan đến khi không còn xung đột."""
    keep = set(edits)
    active = {p["id"] for change in edits.values() for p in change}
    while keep:
        last, bad = {}, set()
        for t,row in enumerate(rows):
            seen = set()
            for j,p in enumerate(row):
                key = (t,j) if (t,j) in keep else None
                for current in edits[key] if key else (p,):
                    name = current["id"]
                    if name not in active:
                        continue
                    if name in seen:
                        raise ValueError("Trùng mã")
                    seen.add(name)
                    pos = xy(current)
                    if name in last:
                        i,prev,old = last[name]
                        if key or old:
                            if t-i > hz*cfg.seconds or dist(pos,prev) > cfg.slack + cfg.speed*(t-i)/hz:
                                bad.update(k for k in (key,old) if k is not None)
                    last[name] = t,pos,key
        if not bad:
            break
        keep.difference_update(bad)
    return keep
