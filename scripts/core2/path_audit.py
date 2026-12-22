"""D28. Tách khớp sàn khỏi phiếu hai đầu, so từng đường và 150 pha với K14R."""
import argparse
from collections import Counter
from pathlib import Path

from . import runtime, score, gate, ceilings, pair_proof, phase_seal, path_replay, windows
from packages.core2 import edits, lifted

K14R = "5711f6b2d8a54d7e4933f357324b02dc5961919c28d6bd3452441497d86cb879"
K19 = "8dfba03f35459197957dd935d4677182f1a27b8f51701e9629125b61e5f580d0"
METRIC = "7107a07292e739dd3cd98e46db7a0dedad9956b8781723759d153a3be2f352bf"


def detail(row,t,i,matches,votes):
    sources = row[t][i]["sources"]
    labels = [votes[t][tuple(z)] for z in sources if tuple(z) in votes[t]]
    if any(not isinstance(z,str) for z in labels):
        raise ValueError("Sai kiểu phiếu")
    actor = matches[t].get(i)
    if actor is not None and not isinstance(actor,str):
        raise ValueError("Sai kiểu khớp")
    status = "Full" if len(labels)==len(sources) else ("Partial" if labels else "Empty")
    return actor,set(labels),status


def inspect(rows,changes,matches,votes):
    counts,events = Counter(),[]
    for e in changes:
        a,x,u = detail(rows,e["left"],e["i"],matches,votes)
        b,y,v = detail(rows,e["right"],e["j"],matches,votes)
        state = "unknown" if None in (a,b) else "same" if a==b else "different"
        conflict = bool(len(x|y)>1 or (a is not None and x-{a}) or (b is not None and y-{b}))
        grade = ("Conflict" if conflict else "Voted" if u==v=="Full" else
                 "Partial" if x and y else "Insufficient")
        counts.update(("left"+u,"right"+v,"bridges",state,state+grade))
        counts["gap"] += e["left"]+1<e["right"]
        events.append({k:e[k] for k in ("left","i","right","j","parentChanged")} |
                      dict(ground=state,votes=[u,v],grade=grade))
    return dict(counts=counts,events=events)


def verify_links(parent,rows,change,hits,votes,hz):
    if edits.delta(parent,rows,hz,lifted.Config()) != change:
        raise ValueError("Không khớp cạnh đổi")
    subset = [e for e in change["added"] if e["parentChanged"]]
    prior = ceilings.links(parent,rows,hits,votes)
    if prior!=inspect(rows,subset,hits,votes)["counts"]:
        raise ValueError("Lệch phân loại biên nối khác mã")
    return {k:inspect(parent,d,hits,votes) for k,d in change.items()}


def compare(key,candidate,reference,links,phase):
    x,y = candidate["metrics"],reference["metrics"]
    effects = gate.influence(candidate,reference)
    if (candidate["association"]!=reference["association"] or candidate["extra"]!=reference["extra"]
            or any(x[k]!=y[k] for k in ("tp","fp","fn","strictMixed","twoVotes","mae","p95"))
            or phase["lostStarts"] or phase["newStarts"]):
        raise ValueError("Khác nhóm, khớp, tọa độ hoặc mẫu số cửa sổ")
    checks = {k:x[k]<=y[k] for k in
              ("switches","changesAfterGap","known_other","known_missing","duplicateTicks")}
    if key!=gate.R3:
        checks.update({k:x[k]<=y[k] for k in ("other","missing")})
    checks.update(idf1=x["idf1"]>=y["idf1"]+(.01 if key==gate.R1 else 0.),
                  different=links["added"]["counts"].get("different",0)==0,phases=phase["anyWorse"]==0)
    if key==gate.R1:
        checks.update(multiple=sum(p["idtp"]>0 for p in effects.values())>=2,
                      remaining=min(p["remainingIDTP"] for p in effects.values())>0)
    return dict(criteria=checks,passed=all(checks.values()),effects=effects,common=phase,links=links,
                delta={k:x[k]-y[k] for k in ("idf1","idtp","switches","changesAfterGap","known_other",
                                              "known_missing","duplicateTicks","fragments","issued")})


def examine(key,folder,inputs,item,table,parent):
    hz = inputs[0]["fps"]
    files = item["files"]
    control = runtime.verify(folder/"control.json",files["control"]["prediction"])
    if parent!=table["control"] or item["meta"]!=inputs[0]:
        raise ValueError("Sai đối chứng hoặc mốc")
    baseline = score.evaluated(control,inputs)
    audit = pair_proof.PairedPhases(key,inputs,control,files["control"]["prediction"])
    results = {}
    for m,stamps in files.items():
        check = table[m]
        gate.consistent(check,hz)
        rows = runtime.verify(folder/(m+".json"),stamps["prediction"])
        fresh,hits = score.evaluated(rows,inputs)[:2]
        if hits!=baseline[1] or any(fresh[k]!=check[k] for k in ("metrics","trajectories","extra")):
            raise ValueError("Khác khớp hoặc tổng quỹ đạo")
        changes = runtime.verify(folder/(m+"-transitions.json"),stamps["transitions"])
        links = verify_links(control,rows,changes,hits,inputs[-1],hz)
        phase = audit.check(rows,stamps["prediction"],check["metrics"])
        results[m] = result = compare(key,check,parent,links,phase)
        print(key,m,"đạt",result["passed"],"pha xấu",phase["anyWorse"],"khác người",
              links["added"]["counts"].get("different",0),"không rõ",links["added"]["counts"].get("unknown",0),
              flush=True)
    return results


def run(a01,root,out):
    def locked():
        trial = score.validate(a01,root/"K19",K19,"core2")[0]
        before = runtime.verify(root/"K14R-score-metrics.json",K14R)
        after = runtime.verify(root/"K19-score-metrics.json",METRIC)
        if (after["seal"]!=K19 or before["seal"]!=path_replay.PIN or after["config"]!=score.settings()
                or before["config"]!=score.settings() or trial["config"]!=path_replay.config()
                or trial["index"].keys()!=gate.REFERENCES.keys()
                or after["results"].keys()!=before["results"].keys() or after["release"] or before["release"]):
            raise ValueError("Lệch đối chứng hoặc cấu hình")
        return trial,before["results"],after["results"]
    def spec():
        return dict(seal=K19,metric=METRIC,baseline=K14R,score=score.settings(),driver=runtime.pin(Path(__file__)),
                    code={m.__name__:runtime.pin(Path(m.__file__)) for m in
                          (path_replay,gate,ceilings,pair_proof,phase_seal,windows,edits,lifted)})
    cfg = spec()
    trial,before,after = locked()
    path_replay.run(a01,root/"K19",root,check=K19)
    results = {}
    for key,item in trial["index"].items():
        results[key] = examine(key,root/"K19"/key,score.metric.cohort(key),item,after[key],before[key]["stable"])
    if spec()!=cfg or locked()!=(trial,before,after):
        raise ValueError("Lệch băm sau khi đọc")
    print(runtime.write(out,dict(config=cfg,results=results,release=False)))


if __name__=="__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for f in ("a01","root","out"):
        p.add_argument(f,type=Path)
    run(**vars(p.parse_args()))
