"""O13. Cận riêng từng người và rủi ro dùng đoạn thiếu bằng chứng làm cầu."""
import argparse
from collections import Counter, namedtuple
from pathlib import Path

from . import handover_oracle as parent, intervals, runtime, score, path_oracle as dag
from packages.core2 import handover, lifted

BASE = "f6cf74fb8f8599da2a2a09109b8168e31e5274d80d7384732b5db9e94bc271de"
MODES = ("direct","voted","silent","free")
Evidence = namedtuple("Evidence","tp other conflict absent supported")


def eligible(stat,mode):
    if mode not in MODES:
        raise ValueError("Sai miền")
    if stat.tp or mode=="free":
        return True
    if stat.other or stat.conflict or mode=="direct":
        return False
    return mode=="silent" or bool(stat.supported)


def evidence(actor,nodes,hits,votes):
    own=other=conflict=absent=supported=0
    for p in nodes:
        owner = hits[p.tick].get(p.slot)
        own += int(owner==actor)
        other += int(owner is not None and owner!=actor)
        labels = votes[p.tick]
        seen = {labels[s] for s in p.sources if s in labels}
        conflict += int(bool(seen-{actor}))
        absent += int(not seen)
        supported += int(seen=={actor})
    if conflict+absent+supported!=len(nodes) or len(nodes)<own+other:
        raise ValueError("Lệch số phiếu")
    return Evidence(own,other,conflict,absent,supported)


def optimize(stats,incoming,mode):
    """Quy hoạch động từ điển. Tối thiểu sai số trên toàn đường sau khi chốt số TP."""
    zero = (0,0,0,0,0)
    values = [zero]*len(stats)
    previous = [-1]*len(stats)
    for j,r in enumerate(stats):
        if not eligible(r,mode):
            continue
        i = max(incoming[j],key=values.__getitem__,default=-1)
        valid = i>=0 and values[i]>zero
        base = values[i] if valid else zero
        v = (base[0]+r.tp,base[1]-r.other,base[2]-r.conflict,base[3]-r.absent,base[4]-1)
        if v>zero:
            previous[j] = i if valid else -1
            values[j] = v
    end = max(range(len(stats)),key=values.__getitem__,default=-1)
    route = []
    if end>=0 and values[end]>zero:
        j = end
        while j>=0:
            route.append(j)
            j = previous[j]
    return tuple(reversed(route))


def describe(route,stats,blocks,incoming,hits,actor,hz,expected):
    result = Counter()
    if (any(i not in incoming[j] or blocks[i].last>=blocks[j].first for i,j in zip(route,route[1:]))
            or any(not eligible(stats[j],expected) for j in route)):
        raise ValueError("Đường vi phạm")
    positive = []
    prev = None
    policy = lifted.Config()
    for j in route:
        r,b = stats[j],blocks[j]
        result.update(r._asdict())
        result["vertices"] += 1
        if not r.tp:
            result.update(bridges=1,bridgeOther=r.other,bridgeConflict=r.conflict,bridgeSilent=r.absent,
                          bridgeSupport=r.supported,bridgeTicks=len(b.points))
        for p in b.points:
            if hits[p.tick].get(p.slot)==actor:
                positive.append(p.tick)
            if prev is not None:
                result["edgeTooLong" if prev[0]!=j else "insideTooLong"] += int(
                    p.tick-prev[1].tick>policy.horizon*hz)
                result["edgeInfeasible" if prev[0]!=j else "insideInfeasible"] += int(
                    not lifted.feasible(prev[1],p,hz,policy))
            prev = j,p
    if len(positive)!=result["tp"]:
        raise ValueError("Thiếu TP")
    result["longestUnmatched"] = max((b-a-1 for a,b in zip(positive,positive[1:])),default=0)
    return result


def evaluate(rows,starts,inputs,old):
    meta,truth,_,votes = inputs
    hz = meta["fps"]
    persons = sorted({p["id"] for row in truth for p in row})
    mapping = {p:i for i,p in enumerate(persons)}
    matches = [score.metric.audit.matches(row,ref,t) for t,(row,ref) in enumerate(zip(rows,truth,strict=True))]
    result = {}
    for cut in handover.CUTS:
        parts = handover.parts(rows,starts,hz,cut)
        arcs = handover.candidates(parts,hz)
        baseline = old["cuts"][cut]["short"]
        counts = parent.matrix(parts,mapping,matches)
        if baseline["graph"]!=parent.ceilings.fingerprint(parts,counts,arcs):
            raise ValueError("Thay đồ thị O12")
        incoming = dag.graph(len(parts),arcs)
        report = {}
        for i,actor in enumerate(persons):
            stats = [evidence(actor,b.points,matches,votes) for b in parts]
            if counts[i]!=[v.tp for v in stats]:
                raise ValueError("Sai ma trận")
            table = {}
            floor = 0
            for m in MODES:
                route = optimize(stats,incoming,m)
                info = describe(route,stats,parts,incoming,matches,actor,hz,m)
                if info["tp"]<floor:
                    raise ValueError("Vi phạm tính đơn điệu")
                floor = info["tp"]
                table[m] = info
            if floor!=baseline["individualUpper"][i]:
                raise ValueError("Không tái lập cận")
            report[f"P{i+1:02d}"] = table
        result[cut] = report
    return result


def run(a01,root,out):
    def spec():
        return dict(driver=runtime.pin(Path(__file__)),base=BASE,parent=parent.settings())
    stamp = spec()
    prior = runtime.verify(root/"O12-report.json",BASE)
    if prior["config"]!=stamp["parent"] or not prior["oracle"] or prior["release"]:
        raise ValueError("Sai nguồn O12")
    frozen = parent.audit.inputs(a01,root)
    _,seal,_,name,arm = frozen
    results = {}
    for k,record in seal["index"].items():
        rows = runtime.verify(root/name/k/(arm+".json"),record["files"][arm]["prediction"])
        inputs = score.metric.cohort(k)
        if inputs[0]!=record["meta"]:
            raise ValueError("Sai phiên")
        starts = intervals.history(a01/k/"source.jsonl.gz",inputs[0])
        data = evaluate(rows,starts,inputs,prior["results"][k])
        results[k] = data
        print(k,{cut:[sum(v[m]["tp"] for v in table.values()) for m in MODES] for cut,table in data.items()},
              flush=True)
    if stamp!=spec() or parent.audit.inputs(a01,root)!=frozen:
        raise ValueError("Đổi mã hay nguồn")
    print(runtime.write(out,dict(config=stamp,oracle=True,release=False,individualOnly=True,results=results)))


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for field in ("a01","root","out"):
        parser.add_argument(field,type=Path)
    run(**vars(parser.parse_args()))
