"""O11. Oracle sau khóa nguồn. Không chuyển bất kỳ thay đổi nào vào đầu ra vận hành."""
import argparse
from collections import Counter
from itertools import combinations
from math import isfinite
from pathlib import Path

from packages.core2 import graph, exchange
from . import gate, pair_changes, graph_oracle, legacy, runtime, score, stream, source

MODES = ("swap","move","divide")
LEVELS = ("camera","clique","support")


def label_pairs(pairs, ballots):
    good,bad = set(),set()
    for a,b in pairs:
        if a in ballots and b in ballots:
            (good if ballots[a]==ballots[b] else bad).add((a,b))
    return good,bad


def audit_groups(groups, votes):
    return label_pairs((edge for g in groups for edge in combinations(g,2)),votes)


def options(groups, live, compatible, votes):
    """Chỉ xét hai nhóm có thể giảm ít nhất một FP."""
    disputed = {i for i in live if audit_groups([groups[i]],votes)[1]}
    if not disputed:
        return
    for i,j in combinations(sorted(live),2):
        if i not in disputed and j not in disputed:
            continue
        old_tp,old_fp = audit_groups((groups[i],groups[j]),votes)
        for alt in exchange.enumerate_cuts(i,j,groups[i],groups[j]):
            new = alt.pairs("after")
            tp,fp = label_pairs(new,votes)
            if fp < old_fp and len(tp)>=len(old_tp):
                yield alt, len(old_fp)-len(fp), new<=compatible


def account(row, gains, votes, names, before, after, saved, decisions, eligible):
    tp,fp = before
    if (any(op.left not in eligible or op.right not in eligible for op in decisions)
            or len({z for op in decisions for z in (op.left,op.right)})!=2*len(decisions)):
        raise ValueError("Sửa nhóm ngoài miền")
    new_tp,new_fp = audit_groups(after,votes)
    if (not new_fp<=fp or saved!=len(fp-new_fp) or len(new_tp)<len(tp) or
            row.get("saved",0)<0):
        raise ValueError("Sai điều kiện giữ điểm")
    row.update(dict(saved=saved,edits=len(decisions),frames=int(bool(saved)),gainedTP=len(new_tp-tp),
                    lostTP=len(tp-new_tp),deltaTP=len(new_tp)-len(tp)))
    for a,b in sorted(fp-new_fp):
        for x in (a,b):
            gains["paths"][names[votes[x]]] += 1
            gains["cameras"][f"C{x[0]}"] += 1


class Support:
    """Tính lại toàn bộ logit vì khoảng cách đến nhóm gần nhất thay đổi."""
    def __init__(self, frame, keys, rig, network, scores):
        self.items = {o.sample.token:o for o in frame if o.sample.xy is not None}
        self.descriptors = legacy.descriptors(frame,rig)
        self.network = network
        self.live = tuple(v>=0 for v in scores)
        self.groups = {}
        self.tested = 0
        self.memory = {}
        if self.evaluate(keys)!=tuple(scores):
            raise ValueError("Không khớp logit gốc")
        self.memory[keys] = True

    def evaluate(self, keys):
        for g in keys:
            if g not in self.groups:
                self.groups[g] = graph.fuse([self.items[k] for k in g],robust=False)
        out = legacy.logits([self.groups[g] for g in keys],self.descriptors,self.network)
        if len(out)!=len(keys) or not all(map(isfinite,out)):
            raise ValueError("Logit thiếu hoặc sai")
        return tuple(out)

    def accepts(self, keys):
        if keys not in self.memory:
            self.tested += 1
            self.memory[keys] = tuple(v>=0 for v in self.evaluate(keys))==self.live
        return self.memory[keys]


def propose(data, groups, live, votes, compatible, names, totals, details, counts, support):
    ref = audit_groups([groups[j] for j in live],votes)
    counts["tp"] += len(ref[0])
    counts["fp"] += len(ref[1])
    counts["kept"] += sum(len(groups[j]) for j in live)
    counts["known"] += sum(z in votes for j in live for z in groups[j])
    counts["frames"] += 1
    if not ref[1]:
        return
    counts["affected"] += 1
    potential = list(options(groups,live,compatible,votes))
    if not potential:
        return
    counts["proposed"] += 1
    counts["options"] += len(potential)
    counts["legal"] += sum(ok for _,_,ok in potential)
    allowed = None
    if any(ok for _,_,ok in potential):
        allowed = Support(data,groups,*support)
    def accept(plan):
        if allowed is None:
            raise ValueError("Không có giả thuyết hợp lệ")
        return allowed.accepts(exchange.apply(groups,plan))
    for rank,mode in enumerate(MODES,1):
        for level in LEVELS:
            key = mode+"_"+level
            choices = [(op,n) for op,n,clique in potential if op.rank<=rank and
                       (level=="camera" or clique)]
            score_value,edits = exchange.select(choices,accept if level=="support" else None)
            after = exchange.apply(groups,edits)
            if any(after[i]!=g for i,g in enumerate(groups) if i not in live):
                raise ValueError("Can thiệp lên nhóm bị loại")
            if level!="camera" and any(not op.pairs("after")<=compatible for op in edits):
                raise ValueError("Cạnh không hợp lệ")
            if level=="support" and edits and not accept(edits):
                raise ValueError("Đổi dấu support")
            account(totals[key],details[key],votes,names,ref,[after[j] for j in live],score_value,edits,live)
    if allowed:
        counts["signChecks"] += allowed.tested


def verify(totals, details, counts):
    prev = Counter()
    for mode in MODES:
        last = counts["fp"]
        for level in LEVELS:
            key = mode+"_"+level
            row = totals[key]
            n = row["saved"]
            if (not prev[level]<=n<=last or row["deltaTP"]!=row["gainedTP"]-row["lostTP"] or
                    any(details[key][v].total()!=2*n for v in ("paths","cameras"))):
                raise ValueError("Vi phạm thứ tự cận hoặc tổng")
            last = prev[level] = n


def examine(k,item,a01,root,base,reference,cal,stamp,rig,network):
    scope,cams = source.profile(k,item,cal,stamp)
    inputs = score.metric.cohort(k)
    if inputs[0]!=item["meta"] or base["meta"]!=item["meta"] or base["input"]!=item["trace"]:
        raise ValueError("Sai phiên")
    labels = inputs[-1]
    names = {a:f"P{i+1:02d}" for i,a in enumerate(sorted({r["id"] for row in inputs[1] for r in row}))}
    src = source.stream(a01,k,item,scope,cams)
    path = root/"K01R"/k/"control.jsonl.gz"
    known = base["files"]["control"]
    if runtime.pin(path)!=known["evidence"]:
        raise ValueError("Sai nguồn nhóm")
    totals = {m+"_"+n:Counter() for m in MODES for n in LEVELS}
    details = {m:dict(paths=Counter(),cameras=Counter()) for m in totals}
    counts = Counter()
    solver = graph.Graph(scope)
    for idx,((data,_),log,votes) in enumerate(zip(src,score.read_before(path),labels,strict=True)):
        candidates,edges,_ = solver.step(idx+scope.first_frame, data)
        tokens = sorted(o.sample.token for o in data if o.sample.xy is not None)
        legal = {(tokens[e.i],tokens[e.j]) for e in edges if e.allowed}
        groups = tuple(g.sources for g in candidates)
        saved = tuple(tuple(map(tuple,x[2])) for x in log)
        if (groups!=saved or any(list(g.xy)!=r[:2] for g,r in zip(candidates,log,strict=True)) or
                any(exchange.canonical(g)!=g or not set(combinations(g,2))<=legal for g in groups)):
            raise ValueError("Sai phân hoạch hoặc cạnh nền")
        live = tuple(j for j,r in enumerate(log) if r[3]>=0)
        propose(data,groups,live,votes,legal,names,totals,details,counts,(rig,network,[x[3] for x in log]))
    verify(totals,details,counts)
    if (any(counts[m]!=reference[n] for m,n in (("fp","fp"),("tp","tp"),("kept","sourceKept"),
            ("known","knownKept"))) or counts["frames"]!=item["frames"] or runtime.pin(path)!=known["evidence"]):
        raise ValueError("Sai tổng đối chứng")
    print(k,counts,[(m,r["saved"]) for m,r in totals.items()],flush=True)
    return dict(counts=counts,results=totals,attribution=details)


def locks(a01,root):
    entries = score.audit.checked(a01)["index"]
    base = runtime.verify(root/"K01R/seal.json",pair_changes.CONTROL)
    table = runtime.verify(root/"K16R-score-metrics.json",graph_oracle.METRICS)
    spec = score.settings()
    if (spec!=table["config"] or base["config"]["trace"]!=source.TRACE or
            base["config"]["release"] is not False or table["release"] is not False):
        raise ValueError("Đổi công thức hoặc phiên")
    config = dict(driver=runtime.pin(Path(__file__)), code={m.__name__:runtime.pin(Path(m.__file__))
             for m in (graph,exchange,source,runtime,legacy,legacy.trace,stream)}, model=legacy.config())
    return entries,base["index"],table["results"],spec,config


def run(a01,root,out):
    frozen = locks(a01,root)
    records,initial,scores,settings,cfg = frozen
    with legacy.protected():
        stamp,cal,rig,network,_ = legacy.load()
    results = {}
    for k,item in records.items():
        results[k] = examine(k,item,a01,root,initial[k],scores[k]["control_live"]["association"]["after"],
                             cal,stamp,rig,network)
    if frozen!=locks(a01,root):
        raise ValueError("Thay đổi nguồn")
    short = [mode for mode in MODES if all(results[k]["results"][mode+"_support"]["saved"]*10>=
                        results[k]["counts"]["fp"] for k in (gate.R0,gate.R1))]
    print(runtime.write(out,dict(trace=source.TRACE,baseline=pair_changes.CONTROL,reference=graph_oracle.METRICS,
                       oracle=True,release=False,results=results,settings=settings,config=cfg,shortlist=short)))


if __name__=="__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for arg in ("a01","root","out"):
        p.add_argument(arg,type=Path)
    run(**vars(p.parse_args()))
