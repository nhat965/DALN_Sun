"""S05. Bằng chứng gốc, chuyển tiếp, nhóm và điểm theo từng phép can thiệp."""
import argparse
from pathlib import Path
import json

from . import stress_stable as trial, offline_assess as prior, score, runtime, stress_score, windows
from packages.core2 import lifted, edits, guarded

K14 = "5711f6b2d8a54d7e4933f357324b02dc5961919c28d6bd3452441497d86cb879"
S04_SCORE = "d47bf1c7e1158860846e3894f5f576f55a4b4cc5137f69189a48989715d40833"


def same(a,b):
    return json.dumps(a,sort_keys=True,allow_nan=False)==json.dumps(b,sort_keys=True,allow_nan=False)


def verify(a01,root,folder,pin):
    state = trial.anchors(a01,root)
    raw = runtime.verify(folder/"seal.json",pin)
    if (raw["config"]!=trial.settings() or raw["release"] is not False or raw["index"].keys()!=state[0].keys()
            or raw["timing"]!=runtime.pin(folder/"timing.json")):
        raise ValueError("Sai cấu hình hoặc nguồn")
    for k,cases in raw["index"].items():
        if cases.keys()!=state[2]["index"][k].keys():
            raise ValueError("Thiếu tình huống")
        for name,item in cases.items():
            if item["previous"]!=state[2]["index"][k][name]:
                raise ValueError("Sai nguồn đầu vào")
            loc = folder/k/name
            for col,file in (("prediction","stable"),("segments","segments"),("transitions","transitions")):
                if item[col]!=runtime.pin(loc/(file+".json")):
                    raise ValueError("Đổi tệp truy vết")
    return raw,state


def run(a01,root,folder,pin,out):
    def settings():
        return dict(driver=runtime.pin(Path(__file__)),pin=pin,score=score.settings(),
                    code={m.__name__:runtime.pin(Path(m.__file__)) for m in (prior,stress_score,windows,trial)},
                    previous=S04_SCORE,clean=K14)
    original = settings()
    locked = verify(a01,root,folder,pin)
    raw,state = locked
    clean = runtime.verify(root/"K14R-score-metrics.json",K14)
    baseline = runtime.verify(root/"S04-score-metrics.json",S04_SCORE)
    if (baseline["source"]!=trial.S04 or original["score"]!=baseline["score"] or
            clean["config"]!=original["score"] or clean["seal"]!=trial.settings()["baseline"] or
            baseline["driver"]!=runtime.pin(Path(prior.__file__))):
        raise ValueError("Đổi bộ chấm")
    results = {}
    for key,entry in state[0].items():
        meta,truth,labels,strict = score.metric.cohort(key)
        if entry["meta"]!=meta:
            raise ValueError("Sai nhãn phiên")
        table = {}
        mapping = trial.mapping(a01,key)
        sources = [{z:v[0] for z,v in t.items()} for t in mapping]
        for name in state[2]["cases"]:
            record = raw["index"][key][name]
            saved = folder/key/name
            loc,files,_ = trial.base_case(root,key,name,state)
            if record["evidence"]!=files["evidence"]:
                raise ValueError("Sai bằng chứng gốc")
            clocks = list(trial.records(loc/"sources.jsonl.gz"))
            rule = trial.previous.stress.SCENARIOS[name]
            starts = trial.clocks(clocks,mapping,rule)
            tags = stress_score.tags_on_clock(clocks,labels,rule,sources)
            ballots = stress_score.tags_on_clock(clocks,strict,rule,sources)
            parent = runtime.verify(loc/"peer_duel.json",files["peer_duel"])
            rows = runtime.verify(saved/"stable.json",record["prediction"])
            actions = runtime.verify(loc/"decisions.json",files["decisions"])["proofs"]
            fresh,segments,_ = trial.rebuild(parent,actions,starts,meta["fps"])
            changes = guarded.transitions(parent,rows,meta["fps"],lifted.Config())
            old = baseline["results"][key][name]
            if (rows!=fresh or not same(segments,runtime.verify(saved/"segments.json",record["segments"])) or
                    not same(changes,runtime.verify(saved/"transitions.json",record["transitions"]))
                    or prior.score_evidence(loc,files,clocks,ballots,[parent,rows])!=old["counts"]):
                raise ValueError("Sai nhóm hoặc nhật ký")
            diff = edits.delta(parent,rows,meta["fps"],lifted.Config())
            if any(len(changes[k])!=len(diff[k]) for k in diff):
                raise ValueError("Sai cạnh")
            record_score,hits = score.evaluated(rows,(meta,truth,tags,ballots))[:2]
            actual = record_score["metrics"]
            if (actual["strictMixed"]!=old["counts"]["mixed"] or actual["twoVotes"]!=old["counts"]["twoVotes"]):
                raise ValueError("Sai phiếu")
            if name=="clean":
                reference = clean["results"][key]["stable"]
                if (tags!=labels or ballots!=strict or rows!=runtime.verify(root/"K14R"/key/"stable.json",
                        state[3][key]["prediction"]) or
                        any(record_score[k]!=reference[k] for k in ("metrics","trajectories","extra"))):
                    raise ValueError("Đổi đối chứng sạch")
            else:
                record_score.update(prior.loss(actual,table["clean"]["metrics"],key))
            record_score["recovery"] = windows.gaps(rows,hits,ballots)
            record_score["matchesS04"] = record["prediction"]==files["stable"]
            table[name] = record_score
            print(key,name,round(100*actual["idf1"],4),actual["switches"],actual["known_other"],
                  actual["known_missing"],record_score.get("observedWarnings",[]),flush=True)
        results[key] = table
    if locked!=verify(a01,root,folder,pin) or original!=settings():
        raise ValueError("Khác nguồn")
    print(runtime.write(out,dict(results=results,config=original,release=False)))


if __name__=="__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for key in ("a01","root","folder","pin","out"):
        p.add_argument(key,type=str if key=="pin" else Path)
    run(**vars(p.parse_args()))
