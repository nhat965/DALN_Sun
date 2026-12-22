"""O12. Cận tối ưu khi đổi đường đi trên nhóm đã khóa của K14R. Không sinh mã dự đoán."""
import argparse
from collections import defaultdict
from dataclasses import asdict,replace
from itertools import combinations
from pathlib import Path

from . import fragment_audit as audit, runtime, score, intervals, pair_index
from . import path_oracle as dag, oracle_flow, branch_flow, ceilings, optimizer, priced_paths
from packages.core2 import handover, lifted

PRIOR = "3056c0019385f064f8d416246cd891fc36282f05a8afaf5e5b27242e59165bc3"
MODES = ("short","window","unlimited")


def settings():
    return dict(prior=PRIOR,release=False,oracle=True,solver=asdict(lifted.Config()),
                directBudget=128,lpBudget=24,driver=runtime.pin(Path(__file__)),
                code={m.__name__:runtime.pin(Path(m.__file__)) for m in
                      (audit,dag,oracle_flow,branch_flow,ceilings,optimizer,priced_paths,
                       intervals,pair_index,handover,lifted,handover.intervals)})


def any_delay(blocks,weights):
    """Rút gọn đỉnh thưởng 0 trên từng đường. Chỉ dùng trong oracle."""
    if any(len(row)!=len(blocks) for row in weights):
        raise ValueError("Sai chiều trọng số")
    arcs = set()
    for row in weights:
        for i,j in combinations([i for i,c in enumerate(row) if c],2):
            if blocks[i].last<blocks[j].first:
                arcs.add((i,j))
    return sorted(arcs)


def solve(values,arcs):
    first = dag.bounds(values,arcs,budget=128)
    lo,hi = first["lower"],first["upper"]
    results = dict(initial=first)
    if lo<hi:
        lp = oracle_flow.solve(values,arcs,lower=lo,upper=hi)
        lo,hi = lp["lower"],lp["upper"]
        results["lp"] = lp
    if lo<hi:
        split = branch_flow.solve(values,arcs,lo,hi,budget=24)
        lo,hi = split["lower"],split["upper"]
        results["split"] = split
    if not first["lower"]<=lo<=hi<=first["upper"]:
        raise ValueError("Sai thứ tự chứng chỉ")
    incoming = dag.graph(len(values[0]),arcs)
    individual = [dag.optimum(row,incoming,set()).score for row in values]
    if sum(individual)!=first["relaxed"] or hi>sum(individual):
        raise ValueError("Sai cận theo người")
    return dict(results,lower=lo,upper=hi,exact=lo==hi,individualUpper=individual)


def matrix(parts,names,hits):
    weights = [[0]*len(parts) for _ in names]
    for j,b in enumerate(parts):
        for p in b.points:
            person = hits[p.tick].get(p.slot)
            if person is not None:
                weights[names[person]][j] += 1
    return weights


def evaluate(rows,starts,hz,truth,entry,baseline):
    hits = [score.metric.audit.matches(x,y,t) for t,(x,y) in enumerate(zip(rows,truth,strict=True))]
    persons = sorted({p["id"] for row in truth for p in row})
    ids = {v:i for i,v in enumerate(persons)}
    total = sum(map(len,truth))+sum(map(len,rows))
    matched = sum(map(len,hits))
    base = baseline["metrics"]["idtp"]
    if (base!=sum(p["primary"] for p in entry["people"].values()) or matched!=baseline["metrics"]["tp"]
            or total!=baseline["extra"]["idDenominator"] or matched-base!=entry["count"]["matched"]):
        raise ValueError("Khác D20 hoặc D24")
    scores = {}
    for cut in handover.CUTS:
        blocks = handover.parts(rows,starts,hz,cut)
        values = matrix(blocks,ids,hits)
        parents = defaultdict(list)
        for j,b in enumerate(blocks):
            parents[b.parent].append(j)
        grouped = [[sum(row[j] for j in indices) for indices in parents.values()] for row in values]
        check = audit.id_loss.assignment(score.np.asarray(grouped))
        if (check["idtp"]!=base or check["matches"]!=matched or any(max(row)!=entry["people"][f"P{i+1:02d}"]["primary"]
                for i,row in enumerate(grouped))):
            raise ValueError("Sai phân rã ma trận")
        policy = lifted.Config()
        current = {}
        low = base
        for mode in MODES:
            if mode=="unlimited":
                links = any_delay(blocks,values)
            else:
                cfg = policy if mode=="short" else replace(policy,horizon=10)
                links = handover.candidates(blocks,hz,cfg)
            bounds = solve(values,links)
            lower,upper = bounds["lower"],bounds["upper"]
            if (not base<=upper<=matched or upper<low or
                    any(max(row)>cap for row,cap in zip(grouped,bounds["individualUpper"],strict=True))):
                raise ValueError("Vi phạm quan hệ miền")
            low = max(low,lower)
            current[mode] = dict(bounds,graph=ceilings.fingerprint(blocks,values,links),
                                 arcs=len(links),lowerScore=2*lower/total,upperScore=2*upper/total)
            print(cut,mode,len(blocks),len(links),lower,upper,round(200*lower/total,4),flush=True)
        scores[cut] = current
    for mode in MODES:
        for cut,parent in (("handover","whole"),("clock","whole"),("witness","handover")):
            if scores[cut][mode]["upper"]<scores[parent][mode]["lower"]:
                raise ValueError("Sai thứ tự phân nhỏ")
    return dict(base=base,total=total,matched=matched,unrestricted=2*matched/total,cuts=scores)


def run(a01,root,out):
    config = settings()
    prior = runtime.verify(root/"D24-report.json",PRIOR)
    if prior["config"]["driver"]!=runtime.pin(Path(audit.__file__)) or prior["release"] is not False:
        raise ValueError("Sai nguồn D24")
    frozen = audit.inputs(a01,root)
    _,seal,table,parent,arm = frozen
    reports = {}
    for k,item in seal["index"].items():
        print(k,flush=True)
        rows = runtime.verify(root/parent/k/(arm+".json"),item["files"][arm]["prediction"])
        meta,truth,_,_ = score.metric.cohort(k)
        path = a01/k/"source.jsonl.gz"
        starts = intervals.history(path,meta)
        if starts!=pair_index.independent_starts(score.read_before(path)) or meta!=item["meta"]:
            raise ValueError("Khác đoạn camera hoặc phiên")
        reports[k] = evaluate(rows,starts,meta["fps"],truth,prior["results"][k],table["results"][k][arm])
    if frozen!=audit.inputs(a01,root) or config!=settings():
        raise ValueError("Thay đổi khi chạy")
    print(runtime.write(out,dict(config=config,release=False,oracle=True,results=reports)))


if __name__=="__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    for field in ("a01","root","out"):
        cli.add_argument(field,type=Path)
    run(**vars(cli.parse_args()))
