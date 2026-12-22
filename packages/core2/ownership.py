"""K13. Chọn chủ trong đoạn cạnh tranh khi chỉ có một tâm quan sát được."""
from collections import defaultdict
from math import dist, log, isfinite
from .crossing import loss
from .geometry import isotropic
from .rescue import xy

MODES = ("control", "owner", "block", "penalized", "smooth", "stable", "vacant")


def sequences(rows, decisions):
    blocks = defaultdict(list)
    seen = set()
    for q in decisions:
        t,j = q["tick"],q["slot"]
        names=q["owners"]
        if (not 0 <= q["left"] < t < q["right"] < len(rows) or (t,j) in seen
                or len(set(names)) != 2 or len(names) != 2 or q["prior"] not in names
                or rows[t][j]["id"] != q["prior"]):
            raise ValueError("Sai mô tả đoạn")
        seen.add((t,j))
        if q["reason"] not in ("kept_owner","applied"):
            continue
        if sum(p["id"] in names for p in rows[t]) != 1:
            raise ValueError("Tranh một mã đã giữ")
        blocks[tuple(names),q["left"],q["right"]].append(q)
    for key,pairs in sorted(blocks.items()):
        buf = []
        for q in sorted(pairs,key=lambda q:q["tick"]):
            if buf and buf[-1]["tick"]+1 != q["tick"]:
                yield tuple(buf)
                buf = []
            buf.append(q)
        if buf:
            yield tuple(buf)


def viterbi(costs, penalty):
    """Quy hoạch động hai trạng thái và phạt một lần khi đổi chủ."""
    if not costs or not isfinite(penalty) or penalty < 0 or any(
            len(q)!=2 or not all(map(isfinite,q)) for q in costs):
        raise ValueError("Chi phí không hợp lệ")
    values = costs[0]
    trace = []
    for cost in costs[1:]:
        # Khi bằng điểm, giữ trạng thái trước thay vì nhảy.
        back = [i if values[i]<=values[1-i]+penalty else 1-i for i in (0,1)]
        values = tuple(cost[i]+values[k]+penalty*(i!=k) for i,k in enumerate(back))
        trace.append(back)
    state = int(values[1]<values[0])
    path = [state]
    for back in reversed(trace):
        path.append(back[path[-1]])
    return values[state],tuple(reversed(path))


def policy(costs, old, mode):
    n = len(old)
    if len(costs)!=n or n==0 or any(v not in (0,1) for v in old):
        raise ValueError("Mất mốc quyết định")
    # Phạt một lần cho mỗi thay đổi cấu trúc. Mô hình dùng 2 tọa độ mỗi tâm.
    penalty = 2*log(2*n)
    penalty0 = 0. if mode=="block" else penalty
    base = sum(q[v] for q,v in zip(costs,old,strict=True))
    if mode=="smooth":
        altered,path = viterbi(costs,penalty)
    else:
        altered,who = min((sum(q[i] for q in costs),i) for i in (0,1))
        path=(who,)*n
        if sum(q[1-who] for q in costs)==altered:
            return tuple(old),0.,penalty0
    gain=base-altered
    if mode in ("stable","vacant"):
        # So với cả phương án giữ mã cũ và phương án đổi sang chủ kia khi bỏ một quan sát.
        who=path[0]
        for others in (old,(1-who,)*n):
            d=[q[v]-q[who] for q,v in zip(costs,others,strict=True)]
            if sum(d)-max(d)<=penalty:
                return tuple(old),gain,penalty0
    return (path if gain>penalty0 else tuple(old)),gain,penalty0


def decide(rows, seq, mode, sigma=.18):
    if mode not in MODES[2:]:
        raise ValueError("Sai chế độ")
    names=seq[0]["owners"]
    old=tuple(names.index(q["prior"]) for q in seq)
    costs = []
    for q in seq:
        p = rows[q["tick"]][q["slot"]]
        if (q["owners"] != names or len(q["guides"])!=2 or any(not all(map(isfinite,z)) for z in q["guides"])):
            raise ValueError("Thay chủ hoặc thiếu hướng")
        costs.append(tuple(loss(xy(p),z,isotropic(sigma)) for z in q["guides"]))
    assigned,gain,penalty=policy(costs,old,mode)
    failure=None
    if mode=="vacant" and assigned!=old:
        winner=names[assigned[0]]
        if any(any(p["id"]==winner for p in rows[t])
               for t in range(seq[0]["left"]+1,seq[0]["right"])):
            failure="not_vacant"
            assigned=old
    edits = {(q["tick"],q["slot"]):names[v] for q,v,u in zip(seq,assigned,old,strict=True) if u!=v}
    return edits,dict(start=seq[0]["tick"],end=seq[-1]["tick"],owners=names,left=seq[0]["left"],
                      right=seq[0]["right"],before=old,after=assigned,costs=costs,gain=gain,
                      penalty=penalty,rejected=failure)


def safe(rows, proposals, hz, cfg):
    """Hủy cả đoạn nếu nảy sinh biên không khả thi, kể cả lỗ mới của mã cũ."""
    changes = {}
    for i, (plan,_) in enumerate(proposals):
        for key,name in plan.items():
            if key in changes:
                raise ValueError("Hai quyết định trùng điểm")
            changes[key]=i,name
    rejected = set()
    while True:
        outgoing = defaultdict(list)
        result=[]
        for t,frame in enumerate(rows):
            new=[]
            for j,point in enumerate(frame):
                i,name = changes.get((t,j),(None,None))
                if i is not None and i not in rejected:
                    outgoing[point["id"]].append((t,i))
                    new.append(dict(point,id=name))
                else:
                    new.append(point)
            result.append(new)
        previous,bad = {},set()
        for t,frame in enumerate(result):
            for j,point in enumerate(frame):
                key = point["id"]
                new = changes.get((t,j),(None,None))[0]
                current = None if new in rejected else new
                if key in previous:
                    u,p,last=previous[key]
                    delta=(t-u)/hz
                    if delta<=0 or delta>cfg.horizon or dist(xy(point),xy(p)) > cfg.slack+cfg.speed*delta:
                        bad.update(v for v in (last,current) if v is not None)
                        bad.update(i for s,i in outgoing[key] if u<s<t)
                previous[key]=t,point,current
        if not bad:
            return result,rejected
        if bad<=rejected:
            raise ValueError("Vòng từ chối không tiến")
        rejected.update(bad)


def run(rows, evidence, mode, hz, cfg, sigma=.18):
    proposals=[decide(rows,s,mode,sigma) for s in sequences(rows,evidence)]
    out, rejected=safe(rows,proposals,hz,cfg)
    logs=[]
    for i,(plan,rec) in enumerate(proposals):
        if i in rejected:
            rec["rejected"]="transition"
        rec["applied"]=[] if rec["rejected"] else [(t,j,name) for (t,j),name in sorted(plan.items())]
        logs.append(rec)
    return out,logs
