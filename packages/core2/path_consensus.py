"""K19. Ghép cổng vào và ra của các khối theo nguồn nhân quả, chỉ dùng ngoại tuyến."""
from collections import defaultdict
from functools import reduce
from dataclasses import asdict,dataclass
from math import dist, isfinite

from . import edits, handover, lifted, offline, trajectory

MODES = ("control","geometry","motion","whole","handover","witness","consensus")


@dataclass(frozen=True,slots=True)
class Link:
    a: int
    b: int
    delay: int
    distance: float
    forward: float
    backward: float
    bound: float
    shared: int
    overlap: float
    multiple: bool
    available: bool

    @property
    def edge(self):
        return self.a,self.b

    def reward(self,mode,hz,cfg):
        if mode not in ("geometry","motion","witness") or hz<=0 or not self.delay>0:
            raise ValueError("Sai chế độ tính điểm")
        if (not self.available or self.distance>self.bound or
                mode!="geometry" and max(self.forward,self.backward)>self.bound):
            return 0
        costs = [(self.delay/(hz*cfg.horizon))**2,(self.distance/self.bound)**2]
        if mode!="geometry":
            costs.append((self.forward**2+self.backward**2)/(2*self.bound**2))
        gain = 1.-sum(costs)/len(costs)
        if mode=="witness":
            gain += self.overlap
        if not isfinite(gain) or gain>2.0000001:
            raise ValueError("Sai miền điểm")
        return max(0,round(cfg.scale*gain))


def side(part,hz,tail):
    ref = part.last if tail else part.first
    subset = [z for z in part.points if 2*abs(z.tick-ref)<hz]
    return trajectory.endpoint(subset,hz,trajectory.Config(),tail=tail)


def graph(blocks,hz,cfg):
    left = [side(b,hz,True) for b in blocks]
    right = [side(b,hz,False) for b in blocks]
    links = {}
    for i,j in handover.candidates(blocks,hz,cfg):
        x,y = left[i],right[j]
        delta = y.endpoint.tick-x.endpoint.tick
        if delta<=0:
            raise ValueError("Cạnh không tăng thời gian")
        dt = delta/hz
        forward = tuple(v+dt*u for v,u in zip(x.xy,x.velocity,strict=True))
        backward = tuple(v-dt*u for v,u in zip(y.xy,y.velocity,strict=True))
        common = len(x.supporters&y.supporters)
        overlap = 2*common/max(1,len(x.supporters)+len(y.supporters))
        available = lifted.feasible(x.endpoint,y.endpoint,hz,cfg)
        both = min(len(x.endpoint.tracks),len(y.endpoint.tracks))>=2
        links[i,j] = Link(i,j,delta,dist(x.xy,y.xy),dist(forward,y.xy),dist(backward,x.xy),
                          cfg.slack+cfg.speed*dt,common,overlap,both,available)
    return links


def validate(edges,n):
    if (len({a for a,_ in edges})!=len(edges) or len({b for _,b in edges})!=len(edges)
            or any(not 0<=a<b<n for a,b in edges)):
        raise ValueError("Phủ đường không hợp lệ")


def solve(n,table,old):
    validate(old,n)
    if (not old<=table.keys() or any(type(x) is not int or x<0 for x in table.values())
            or any(type(i) is not int or type(j) is not int or not 0<=i<j<n for i,j in table)):
        raise ValueError("Sai điểm hoặc thiếu cạnh gốc")
    factor = n+1
    weights = {(a,b):factor*w+int((a,b) in old) for (a,b),w in table.items() if w or (a,b) in old}
    choice = offline.path_cover(n,[(a,b,w) for (a,b),w in sorted(weights.items())])
    result = {(i,j) for j,i in choice.items()}
    validate(result,n)
    if not result<=weights.keys() or sum(weights[e] for e in result)<sum(weights[e] for e in old):
        raise ArithmeticError("Phép gán làm giảm mục tiêu")
    return result


def components(original,trial):
    """Thành phần luân phiên theo cổng. Một khối có thể thuộc hai phần, mỗi cổng chỉ một phần."""
    ports = defaultdict(set)
    unseen = original^trial
    for i,j in unseen:
        ports["out",i].add((i,j))
        ports["in",j].add((i,j))
    while unseen:
        seed = min(unseen)
        component,queue = set(),[seed]
        while queue:
            edge = i,j = queue.pop()
            if edge in component:
                continue
            unseen.remove(edge)
            component.add(edge)
            queue.extend((ports["out",i]|ports["in",j])-component)
        yield component


def winner(table,e):
    i,j = e
    best = max((w for (a,b),w in table.items() if (a==i or b==j) and (a,b)!=e),default=0)
    return table[e]>best


def paths(n,selected):
    validate(selected,n)
    nxt = dict(selected)
    incoming = set(nxt.values())
    for k in range(n):
        if k in incoming:
            continue
        line = [k]
        while line[-1] in nxt:
            line.append(nxt[line[-1]])
        yield line


def unsupported(blocks,selected,old,links,hz,cfg):
    """Cạnh gốc thiếu chứng cứ cũng tính vào thời gian của cả chuỗi cầu yếu."""
    bad = set()

    def mark(chain):
        if chain and blocks[chain[-1][1]].first-blocks[chain[0][0]].last>hz*cfg.horizon:
            bad.update(set(chain)-old)

    for route in paths(len(blocks),selected):
        chain = []
        for a,b in zip(route,route[1:]):
            # Một khối trung gian có hai nguồn đi suốt nhiều mốc tự làm chứng.
            points = blocks[a].points
            strong = len(points)>1 and len(reduce(frozenset.intersection,(p.tracks for p in points)))>=2
            if links[a,b].shared or strong:
                mark(chain)
                chain = []
            if not links[a,b].shared:
                chain.append((a,b))
        mark(chain)
    return bad


def verify(blocks,old,links,primary,secondary,first,second,hz,cfg):
    plans = []
    for changed in components(old,primary):
        add,drop = changed-old,changed&old
        gains = [sum(t[p] for p in add)-sum(t[p] for p in drop) for t in (first,second)]
        reason = None
        if len(add)<len(drop):
            reason = "lost"
        elif not add<=secondary or drop&secondary:
            reason = "disagree"
        elif min(gains)<0 or max(gains)<=0:
            reason = "gain"
        elif any(not links[e].shared and (not links[e].multiple
                 or not all(winner(v,e) for v in (first,second))) for e in add):
            reason = "weak"
        plans.append(dict(add=sorted(add),drop=sorted(drop),gain=gains,rejected=reason))
    while True:
        selected = old.copy()
        for p in plans:
            if not p["rejected"]:
                selected.difference_update(p["drop"])
                selected.update(p["add"])
        bad = unsupported(blocks,selected,old,links,hz,cfg)
        if not bad:
            break
        refused = [p for p in plans if not p["rejected"] and bad.intersection(p["add"])]
        if not refused:
            raise ArithmeticError("Không gỡ được cầu")
        for p in refused:
            p["rejected"] = "chain"
    if len(selected)<len(old) or not selected-old<=secondary:
        raise ValueError("Vi phạm đồng thuận")
    return selected,plans


def materialize(rows,blocks,selected,old):
    """Giữ mã ở đầu đường nếu chưa dùng, sinh mới trong phiên cho các đầu bị cắt."""
    result = [[dict(p) for p in f] for f in rows]
    used,occupied = set(),{b.parent for b in blocks}
    fresh = 0
    covered = set()
    for route in paths(len(blocks),selected):
        name = blocks[route[0]].parent
        if name in used:
            while f"H{fresh}" in occupied:
                fresh += 1
            name = f"H{fresh}"
            occupied.add(name)
            fresh += 1
        used.add(name)
        last = -1
        for i in route:
            b = blocks[i]
            if last>=b.first:
                raise ValueError("Chồng mốc trong đường")
            for p in b.points:
                if (p.tick,p.slot) in covered or result[p.tick][p.slot]["id"]!=b.parent:
                    raise ValueError("Điểm lặp hoặc đổi mã gốc")
                covered.add((p.tick,p.slot))
                result[p.tick][p.slot]["id"] = name
            last = b.last
    if (len(covered)!=sum(map(len,rows)) or len(used)!=len(blocks)-len(selected)
            or selected==old and result!=rows):
        raise ValueError("Mất điểm hay thay đối chứng")
    return result


def refine(rows,starts,hz,mode,cfg=lifted.Config()):
    if mode not in MODES:
        raise ValueError("Nhánh không tồn tại")
    cut = mode if mode in ("whole","handover") else "witness"
    blocks = handover.parts(rows,starts,hz,cut)
    old = handover.old_edges(blocks)
    links = graph(blocks,hz,cfg)
    primary = mode if mode in ("geometry","motion") else "witness"
    table = {e:v.reward(primary,hz,cfg) for e,v in links.items()}
    result = old if mode=="control" else solve(len(blocks),table,old)
    first,other,plans = result.copy(),set(),[]
    if mode=="consensus":
        secondary = {e:v.reward("motion",hz,cfg) for e,v in links.items()}
        other = solve(len(blocks),secondary,old)
        result,plans = verify(blocks,old,links,result,other,table,secondary,hz,cfg)
    revised = materialize(rows,blocks,result,old)
    changes = edits.delta(rows,revised,hz,cfg)
    for name,which in (("added",result-old),("removed",old-result)):
        actual = {(r["left"],r["i"],r["right"],r["j"]) for r in changes[name]}
        expected = {(blocks[i].last,blocks[i].points[-1].slot,blocks[j].first,blocks[j].points[0].slot)
                    for i,j in which}
        if actual!=expected:
            raise ValueError("Lệch cạnh theo từng vị trí")
    if any(not links[k].available or table[k]<=0 for k in result-old):
        raise ValueError("Thêm cạnh trái dấu hoặc ngoài cổng")
    trace = dict(cut=cut,mode=mode,blocks=[(b.parent,b.first,b.last,len(b.points)) for b in blocks],
                 links=[dict(asdict(v),reward=table[e]) for e,v in links.items()],old=sorted(old),
                 first=sorted(first),second=sorted(other),final=sorted(result),plans=plans)
    return revised,changes,trace
