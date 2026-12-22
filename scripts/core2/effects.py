"""D21. Đối chiếu thiết kế G/S/F đầy đủ trên các điểm đã niêm phong."""
from itertools import product
from math import isclose,isfinite
from pathlib import Path
import argparse

from . import runtime, gate

LOCK = {"K17R/seal.json":"63f8aed82f955c722f313389db3b49cbf446350f36bf1d89b0adccc25ba3eb2b",
        "K17R-score-metrics.json":"0046221668e6ea22ab1819cc701c34619d5a54b63034ccc376887ea3c0673088",
        "D19-report.json":"270b21e62f6fdbaa336a613bfa39e1b5035dd5d09d1db06f76f6f61d91c5fc2b",
        "D19R-report.json":"4199a15f3c78954006da876fbcfceb51c29fb2862de8a7981d1cb6ad25f3ea8b"}
ALL = tuple("".join(k for k,on in zip("GSF",flags,strict=True) if on)
            for flags in product((False,True),repeat=3))


def design(routes):
    columns = ("grouping","support","fusion")
    mapping = {}
    for key,v in routes.items():
        gate.require(v.keys()==set(columns) and all(type(z) is bool for z in v.values()),"Cờ sai")
        mask = "".join(k for k,c in zip("GSF",columns,strict=True) if v[c])
        gate.require(mask not in mapping,"Lặp cấu hình")
        mapping[mask] = key
    gate.require(set(ALL)==mapping.keys(),"Không đủ ma trận")
    return mapping


def contrasts(grid):
    gate.require(grid.keys()==set(ALL) and all(type(x) in (float,int) and isfinite(x)
                                               for x in grid.values()),"Thiếu số đo")
    terms = {}
    for name in ALL:
        terms[name] = sum((-1)**(len(name)-len(k))*v for k,v in grid.items() if set(k)<=set(name))
    for name, original in grid.items():
        estimated = sum(v for k,v in terms.items() if set(k)<=set(name))
        gate.require(isclose(estimated, original,abs_tol=1e-10),"Phân rã sai")
    marginal = {}
    for tag in "GSF":
        values = {}
        for k in ALL:
            if tag in k:
                continue
            both = "".join(c for c in "GSF" if c in k or c==tag)
            values[k or "base"] = grid[both]-grid[k]
        marginal[tag] = dict(delta=values, average=sum(values.values())/4)
    return dict(control=terms.pop(""),terms=terms,marginal=marginal)


def outcome(v):
    m, p = v["metrics"], v["association"]
    data = {k:m[k] for k in ("idf1","idtp","switches","known_other","known_missing","changesAfterGap",
                            "fp","fn","strictMixed","mae")}
    data.update(beforeFP=p["before"]["fp"],afterFP=p["after"]["fp"],afterTP=p["after"]["tp"],
                knownKept=p["after"]["knownKept"])
    return data


def decisions(v, ref, check, level):
    x,y = v["metrics"],ref["metrics"]
    a,b = v["association"]["after"],ref["association"]["after"]
    shared = check[level]["common"]
    sources = check["sources"]
    gate.require(a["knownKept"]==b["knownKept"]-sources["lost"]+sources["added"] and
                 b["knownKept"]==sources["prior"],"Sai tổng nguồn")
    gates = dict(fp=10*a["fp"]<=9*b["fp"],retain=100*sources["lost"]<=2*sources["prior"],
                 recall=a["recall"]>=b["recall"]-.02,idf1=x["idf1"]>=y["idf1"]-.01,
                 other=x["known_other"]<=y["known_other"],missing=x["known_missing"]<=y["known_missing"],
                 otherCommon=shared["after"]["other"]<=shared["before"]["other"],
                 missingCommon=shared["after"]["missing"]<=shared["before"]["missing"])
    gate.require(check[level]["gates"]==gates and check[level]["passed"]==all(gates.values()),
                 "Sai giao diện D19R")
    gates.update(switches=x["switches"]<=y["switches"],phases=shared["anyWorse"]==0)
    return [k for k,v in gates.items() if not v]


def facts(session, proof, level, modes):
    groups = {key:session[m+"_"+level] for key,m in modes.items()}
    cells = {k:outcome(group) for k,group in groups.items()}
    metrics = {name:contrasts({k:v[name] for k,v in cells.items()}) for name in cells[""]}
    trajectories = {k:{t["trajectory"]:t for t in g["trajectories"]} for k,g in groups.items()}
    people = {}
    for person in trajectories[""]:
        gate.require(len({z[person]["referenceTicks"] for z in trajectories.values()})==1,
                     "Thay mẫu số tham chiếu")
        people[person] = {n:contrasts({k:r[person].get(n,0) for k,r in trajectories.items()})
                          for n in ("matches","idtp","switches","known_other","known_missing","changesAfterGap")}
    for n in ("idtp","switches","known_other","known_missing","changesAfterGap"):
        for mask, value in metrics[n]["terms"].items():
            gate.require(sum(d[n]["terms"][mask] for d in people.values())==value,"Sai tổng theo người")
    gates = {m:decisions(groups[k],groups[""],proof[m],level) for k,m in modes.items() if k}
    return dict(contrasts=metrics,paths=people,reasons=gates)


def run(root, out):
    seal,table,delta,report = [runtime.verify(root/n,v) for n,v in LOCK.items()]
    gate.require(table["seal"]==delta["seal"]==report["trial"]==LOCK["K17R/seal.json"]
                 and report["prior"]==LOCK["D19-report.json"]
                 and report["metric"]==delta["metric"]==LOCK["K17R-score-metrics.json"]
                 and report["score"]==delta["score"]==table["config"]
                 and not any(t["release"] for t in (delta,report,table,seal["config"])),"Sai chuỗi đo")
    modes = design(seal["config"]["routes"])
    results = {}
    for k in gate.REFERENCES:
        summary = table["results"][k]
        check = report["results"][k]["modes"]
        results[k] = {side:facts(summary,check,side,modes) for side in ("live","offline")}
        for side,v in results[k].items():
            print(k,side,{col:round(v["contrasts"]["idf1"]["marginal"][col]["average"]*100,3) for col in "GSF"})
    passed = {s:[m for mask,m in modes.items() if mask and
                 all(not results[k][s]["reasons"][m] for k in (gate.R0,gate.R1))] for s in ("live","offline")}
    print("Đạt sàng lọc tại hai phiên",passed)
    print(runtime.write(out,dict(results=results,eligible=passed,design=modes,release=False,
                                 sources=LOCK,driver=runtime.pin(Path(__file__)))))


if __name__=="__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    for k in ("root","out"):
        cli.add_argument(k,type=Path)
    run(**vars(cli.parse_args()))
