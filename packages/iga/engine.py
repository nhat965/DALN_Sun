"""Bounded-lag image-space IGA. No access to GT, local owners or prior global IDs."""
from dataclasses import dataclass
from itertools import groupby
from math import isfinite
from statistics import median
from .contracts import Observation, validate_batch
from .fragments import evidence, fragments
from .ledger import Ledger
from .solver import Hypothesis, solve, margin


@dataclass(frozen=True)
class Run:
    tokens: dict[str,str]
    final: frozenset[str]
    audit: list
    events: list


@dataclass(frozen=True)
class Config:
    robust_quality: bool = True
    block_s: float = .5
    recovery_s: float = 10.
    birth: float = .58
    min_margin: float = .12
    timeout_s: float = .1
    cap: int = 96

    def __post_init__(self):
        if (not all(isfinite(x) and x>0 for x in (self.block_s,self.recovery_s,self.birth,self.min_margin))
                or not isfinite(self.timeout_s) or self.timeout_s<0 or type(self.cap)!=int or self.cap<1):
            raise ValueError("invalid research configuration")


def _partition(parts, memory, cfg, conflicts, audit):
    # One hypothesis may continue a prefix and cover multiple new atomic fragments.
    candidates, paths, edge_info = [], {}, {}
    penalties = {p.uid: .75/len(part) for part in parts for p in part}
    frontier = [((), token, old.tail, 0., ()) for token,old in memory.items()]
    frontier.append(((), None, (), cfg.birth, ()))
    while frontier:
        path, anchor, left, price, links = frontier.pop()
        for j in range(path[-1]+1 if path else 0,len(parts)):
            right = parts[j]
            extra, more = 0., links
            if left:
                if right[0].t <= left[-1].t:
                    continue
                link = (left[-1].uid,right[0].uid)
                info = evidence(left,right,cfg.recovery_s)
                if info is None:
                    continue
                edge_info[link] = info
                if not info["supported"] or info["cost"] >= cfg.birth:
                    continue
                extra, more = info["cost"], links+(link,)
            ids = path+(j,)
            obs = tuple(o.uid for i in ids for o in parts[i])
            if anchor is not None and any(conflicts.get(o,set()) & set(obs) for o in memory[anchor].uids):
                continue
            if len(candidates) >= cfg.cap:
                audit.append(dict(action="abstain",reason="candidate_cap",count=len(candidates)))
                return []
            key = str(len(candidates))
            candidates.append(Hypothesis(key,obs,price+extra,more,anchor))
            paths[key] = ids
            frontier.append((ids,anchor,right,price+extra,more))
    cannot = [(a,b) for a in penalties for b in conflicts.get(a,()) if b in penalties]
    options = dict(cannot=cannot,timeout_s=cfg.timeout_s)
    best = solve(candidates,penalties,**options)
    audit.append(dict(action="partition", optimal=best.optimal, selected=best.selected,
                      cost=best.cost, unresolved=best.unresolved,
                      edges=[dict(source=a,target=b,**v) for (a,b),v in edge_info.items()],
                      hypotheses=[dict(key=h.key,anchor=h.anchor,links=h.links,cost=h.cost,
                                       fragments=[parts[i][0].uid for i in paths[h.key]]) for h in candidates]))
    accepted = []
    if best.optimal:
        for key in best.selected:
            h = candidates[int(key)]
            safe = True
            for link in h.links:
                delta = margin(candidates,penalties,best,link,**options)
                gap = edge_info[link]["dt"]
                # Long gaps without calibrated topology or appearance remain proposals.
                ok = delta is not None and delta>=cfg.min_margin and gap<=2.
                audit.append(dict(action="counterfactual",link=link,margin=delta,accepted=ok))
                safe &= ok
            if safe:
                accepted.append((h.anchor,paths[key]))
    return accepted


@dataclass
class _Prefix:
    tail: tuple
    uids: set


def _components(parts, memory, cfg):
    """Connected by feasible links or competition for the same prefix."""
    graph = {i:set() for i in range(len(parts))}
    for i,part in enumerate(parts):
        for key,other in [*((j,parts[j]) for j in range(i)),
                          *((k,v.tail) for k,v in memory.items())]:
            edge = evidence(other,part,cfg.recovery_s)
            if edge and edge["supported"] and edge["cost"] < cfg.birth:
                graph[i].add(key)
                graph.setdefault(key,set()).add(i)
    while graph:
        todo, component = [next(iter(graph))], set()
        while todo:
            k = todo.pop()
            if k not in component:
                component.add(k)
                todo.extend(graph.pop(k))
        yield (sorted(i for i in component if isinstance(i,int)),
               {k:memory[k] for k in sorted(x for x in component if isinstance(x,str))})


def track(obs, *, config=Config(), cannot=()):
    rows = sorted(validate_batch(obs),key=lambda p:(p.t,p.uid))
    if not rows:
        return Run({},frozenset(),[],[])
    if len({(p.camera,p.epoch) for p in rows})!=1:
        raise ValueError("one camera and tracker epoch per image run")
    conflicts = {p.uid:set() for p in rows}
    for a,b in cannot:
        if a not in conflicts or b not in conflicts or a==b:
            raise ValueError("invalid conflict")
        conflicts[a].add(b)
        conflicts[b].add(a)
    ledger = Ledger(rows[0].session)
    tokens, memory, audit, final = {}, {}, [], set()
    serial = 0
    for _,block in groupby(rows,key=lambda p:int((p.t-rows[0].t)/config.block_s)):
        block = list(block)
        memory = {k:v for k,v in memory.items() if block[0].t-v.tail[-1].t<=config.recovery_s}
        parts = []
        for path in fragments(block,audit):
            start, seen = 0,set()
            for i,p in enumerate(path):
                if seen & conflicts[p.uid]:
                    parts.append(path[start:i])
                    start,seen = i,set()
                    audit.append(dict(action="split",uid=p.uid,reason="cannot_link"))
                seen.add(p.uid)
            parts.append(path[start:])
        parts.sort(key=lambda path:(path[0].t,path[0].uid))
        chosen = []
        for indices,prefixes in _components(parts,memory,config):
            local = _partition([parts[i] for i in indices],prefixes,config,conflicts,audit)
            chosen.extend((k,tuple(indices[j] for j in path)) for k,path in local)
        used = {j for _,indices in chosen for j in indices}
        routes = [(anchor,indices,True) for anchor,indices in chosen]
        routes += [(None,(i,),False) for i in range(len(parts)) if i not in used]
        for anchor,indices,selected in routes:
            path = tuple(p for i in indices for p in parts[i])
            if anchor is None:
                serial += 1
                token = f"p{serial}"
            else:
                token = anchor
            quality = median if config.robust_quality else min
            supported = (selected and (anchor is not None or len(path)>=3)
                         and quality(p.confidence for p in path)>=.25)
            reliable = []
            for p in path:
                tokens[p.uid] = token
                ledger.record(p.uid,p.t,token,"provisional","image fragment")
                if supported and p.confidence>=.25:
                    reliable.append(p)
                    final.add(p.uid)
                    ledger.record(p.uid,p.t,token,"final","supported fragment partition")
                else:
                    ledger.record(p.uid,p.t,token,"unresolved","insufficient support")
            if supported:
                old = memory.get(token,_Prefix((),set()))
                memory[token] = _Prefix((old.tail+tuple(reliable))[-6:],old.uids.union(p.uid for p in path))
            audit.append(dict(action="map",token=token,obs=[p.uid for p in path],supported=supported))
    return Run(tokens,frozenset(final),audit,ledger.events)
