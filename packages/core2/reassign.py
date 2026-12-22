"""K18. Thay thành viên giữa hai nhóm đang được theo dõi, giữ tập nguồn và số tâm."""
from dataclasses import dataclass, replace
from itertools import combinations
from math import fsum,isfinite

from . import affinity, exchange, graph, guidance, observations, pipeline

MODES = ("control","xy","axis","past","steady")


def local(i,j,a,b):
    """Liệt kê trực tiếp lân cận hoán đổi cùng góc hoặc dời một nguồn."""
    a,b = exchange.canonical(a),exchange.canonical(b)
    if not 0<=i<j or set(a)&set(b):
        raise ValueError("Sai trật tự hoặc trùng nguồn")
    x,y = ({s[0]:s for s in group} for group in (a,b))
    changes = set()
    for camera in sorted(x.keys()|y.keys()):
        u,v = x.get(camera),y.get(camera)
        left = tuple(sorted((set(a)-{u})|({v} if v else set())))
        right = tuple(sorted((set(b)-{v})|({u} if u else set())))
        if not left or not right or left in (a,b):
            continue
        role,after = exchange.orient((a,b),(left,right))
        if role not in (1,2):
            raise ValueError("Sai lân cận")
        changes.add(exchange.Change(i,j,(a,b),after,role))
    return tuple(sorted(changes))


def partition_info(initial,groups):
    if initial.groups==groups:
        return initial.solution
    ids = {key:i for i,key in enumerate(sorted(o.sample.token for o in initial.data if o.sample.xy is not None))}
    blocks = tuple(tuple(ids[key] for key in g.sources) for g in groups)
    edge_map = {(e.i,e.j):e.value for e in initial.edges if e.allowed}
    if sorted(i for block in blocks for i in block)!=list(range(len(ids))):
        raise ValueError("Không đủ điểm chiếu")
    pairs = [k for block in blocks for k in combinations(block,2)]
    if not set(pairs)<=edge_map.keys():
        raise ValueError("Vi phạm cạnh cấm")
    return replace(initial.solution,blocks=blocks,value=sum(edge_map[p] for p in pairs))


def proposals(base):
    owner = {z:i for i in base.live for z in base.groups[i].sources}
    contests = {tuple(sorted((owner[a],owner[b]))) for a,b in base.features if owner[a]!=owner[b]}
    choices = []
    for i,j in sorted(contests):
        for op in local(i,j,base.groups[i].sources,base.groups[j].sources):
            if op.pairs("after")<=base.features.keys():
                choices.append(op)
    return choices


def advantage(removed, inserted, quality):
    if not removed or not inserted or set(removed)&set(inserted):
        raise ValueError("Phép sửa không phân biệt được cạnh cũ và mới")
    x,y = [[quality[e] for e in sorted(z)] for z in (removed,inserted)]
    if not all(isfinite(q) and 0<=q<=1 for q in x+y):
        raise ValueError("Điểm liên kết sai")
    return fsum(1-q for q in x)-fsum(1-q for q in y),fsum(y)-fsum(x)


def keys(pairs, tracks):
    return frozenset(tuple(sorted((tracks[a],tracks[b]))) for a,b in pairs)


def confirmed(signature, previous):
    old,new = signature
    return any(old&a and new&b for a,b in previous)


@dataclass(frozen=True, slots=True)
class Update:
    robust: tuple
    reference: tuple
    scores: tuple
    plan: tuple
    inspected: int
    denied: int
    fallback: bool


def choose(initial, options, support):
    """Chỉ áp dụng những phép sửa rời nhau giữ nguyên quyết định ở mọi nhóm."""
    blocks = initial.blocks
    table = {o.sample.token:o for o in initial.data}
    cache = {}
    signs = tuple(v>=0 for v in initial.logits)
    vertices = {z for change,_ in options for z in (change.left,change.right)}
    def evaluate(plan):
        if plan not in cache:
            revised = exchange.apply(blocks,plan)
            if any(not signs[i] and group!=blocks[i] for i,group in enumerate(revised)):
                raise ValueError("Chạm tới nhóm bị loại")
            if any(not c.pairs("after")<=initial.eligible for c in plan):
                raise ValueError("Cạnh cấm")
            groups = tuple(graph.fuse(tuple(table[z] for z in g),robust=False) if g!=blocks[i]
                           else initial.reference[i] for i,g in enumerate(revised))
            scores = affinity.finite_scores(support,groups,initial.data)
            cache[plan] = (groups,scores) if tuple(v>=0 for v in scores)==signs else None
        return cache[plan] is not None
    # Không xấp xỉ khi vượt giới hạn. Giữ nguyên kết quả trước và báo fallback.
    overflow = len(vertices)>22
    plan = () if overflow else exchange.select(options,evaluate)[1]
    if plan:
        ref,logits = cache[plan]
        updated = tuple(graph.fuse(group.members,robust=True) if blocks[i]!=group.sources
                        else initial.groups[i] for i,group in enumerate(ref))
    else:
        ref,logits,updated = initial.reference,initial.logits,initial.groups
    return Update(updated,ref,logits,plan,len(cache),sum(v is None for v in cache.values()),overflow)


class Policy:
    def __init__(self,scope,mode,model):
        tier = "past" if mode=="steady" else mode
        if (mode not in MODES or (mode=="control")!=(model is None) or
                (model is not None and (not isinstance(model,affinity.Model) or model.tier!=tier))):
            raise ValueError("Sai nhánh hoặc bộ hệ số")
        self.scope = scope
        self.model = model
        self.mode = mode
        self.history = ()
        self.manager = guidance.GuidedManager(scope,guidance.Guidance(False,False,False))
        self.stopped = False

    def step(self,initial,choices,support):
        if self.stopped:
            raise RuntimeError("Phiên đã dừng")
        if (initial.frame!=self.manager.frame or
                any(o.scope!=self.scope or o.frame!=initial.frame for o in initial.data)):
            raise ValueError("Đổi phiên hoặc trật tự")
        self.stopped = True
        tracks = {o.sample.token:o.track for o in initial.data}
        scores = {k:self.model(v) for k,v in initial.features.items()} if self.model else {}
        pending,options,records = [],[],[]
        if self.model:
            for c in choices:
                before,after = c.pairs("before"),c.pairs("after")
                old,new = before-after,after-before
                fp,tp = advantage(old,new,scores)
                reason = "risk"
                if fp>0 and tp>=0:
                    signature = keys(old,tracks),keys(new,tracks)
                    pending.append(signature)
                    if self.mode!="steady" or confirmed(signature,self.history):
                        options.append((c,fp))
                        reason = "candidate"
                    else:
                        reason = "wait"
                records.append([c.left,c.right,c.rank,c.after,fp,tp,reason])
        update = choose(initial,options,support)
        selected = set(update.plan)
        for c,r in zip(choices if self.model else (),records,strict=True):
            if c in selected:
                r[-1] = "applied"
        groups,logits = update.robust,update.scores
        deferred = [(o,"outside") for o in initial.data if o.sample.xy is None]
        live = []
        for g,v in zip(groups,logits,strict=True):
            if v>=0:
                live.append(g)
            else:
                deferred.extend((o,"support") for o in g.members)
        observations.partition(initial.data,[g.members for g in live],deferred)
        if ({z for g in live for z in g.sources}!={z for i in initial.live for z in initial.groups[i].sources}
                or len(live)!=len(initial.live)):
            raise ValueError("Đổi số nhóm hoặc nguồn qua lọc")
        hints = self.manager.prepare(initial.frame,initial.data)
        decisions = self.manager.step(initial.frame,live)
        if hints or len(live)!=len(decisions) or len(live)!=len({z.gid for z in decisions}):
            raise ValueError("Mất gán một đối một")
        out = pipeline.Output(initial.frame,groups,logits,initial.edges,partition_info(initial,groups),{},decisions,
                              tuple(deferred),tuple(g.xy for g in update.reference))
        # Cạnh giữ chi phí gốc. Phân hoạch ghi rõ các thay đổi đã qua kiểm support.
        log = dict(frame=initial.frame,base=initial.blocks if records else (),proposals=records,
                   scores=[[k,v] for k,v in sorted(scores.items())],tested=update.inspected,
                   denied=update.denied,fallback=update.fallback)
        self.history = tuple(pending)
        self.stopped = False
        return out,log
