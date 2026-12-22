"""D34. So trực tiếp với G04 Duel trên cùng người và cùng thời điểm, không thay cổng chính."""
import argparse
from collections import Counter, defaultdict
from pathlib import Path

from . import runtime, catalog, gate, pair_proof, score, phase_seal, windows, source, tabulate

INDEX = "944dc31198ea24bc0f21c5cd81723c8981cdedca8fbdd02152fa7330a6f8f195"
CASES = {"G01R":"joint", "K01R":"control", "K20":"joint_live", "K07":"peer_split",
         "K14R":"stable", "K19":"handover"}
FIELDS = ("metrics","trajectories","extra")


def comparison(first, second):
    """Khóa (người, khung trước, khung sau). So đổi ID khi cùng có cơ hội."""
    shared = first.keys() & second.keys()
    left, right = first.keys() - shared, second.keys() - shared
    n10 = sum(first[z] and not second[z] for z in shared)
    n01 = sum(not first[z] and second[z] for z in shared)
    n11 = sum(first[z] and second[z] for z in shared)
    old_only = sum(first[z] for z in left)
    new_only = sum(second[z] for z in right)
    if (old_only+n10+n11 != sum(first.values()) or new_only+n01+n11 != sum(second.values())
            or n10+n01+n11 > len(shared)):
        raise ValueError("Không khép số lần đổi theo người và mốc")
    return dict(common=len(shared), beforeOnly=len(left), afterOnly=len(right),
                stopped=n10, appeared=n01, both=n11, beforeOnlyChanges=old_only,
                afterOnlyChanges=new_only, reductionOnCommon=n10-n01)


def transitions(rows, matched, events):
    last, pairs, changed = {}, {"adjacent":{}, "gap":{}}, set()
    for t,(frame,hits) in enumerate(zip(rows,matched,strict=True)):
        if len(set(hits.values())) != len(hits):
            raise ValueError("Trùng người khớp")
        for i, actor in hits.items():
            current = frame[i]["id"]
            if actor in last:
                u, old = last[actor]
                kind = "adjacent" if u == t-1 else "gap"
                pairs[kind][actor,u,t] = old != current
                if old != current:
                    changed.add((t,actor,kind))
            last[actor] = t,current
    if changed != events:
        raise ValueError("Tập đổi ID không khớp bộ chấm")
    return pairs


def by_actor(first, second, people):
    before,after = defaultdict(dict),defaultdict(dict)
    for bank, block in ((first,before),(second,after)):
        for (actor,u,t), value in bank.items():
            block[actor][u,t] = value
    totals = comparison(first,second)
    result = {alias:comparison(before[who],after[who]) for who,alias in people.items()}
    if any(sum(r[k] for r in result.values()) != v for k,v in totals.items()):
        raise ValueError("Thiếu người khi tách mốc")
    return dict(total=totals, people=result)


def verify(result, report):
    gate.consistent(report)
    if any(result[0][k] != report[k] for k in FIELDS):
        raise ValueError("Sai điểm hoặc số mốc khi chấm lại")
    return {k:report[k] for k in FIELDS} | {"d16":report["association"]["after"]}


def locks(a01,root):
    index = runtime.verify(root/"Q13-index.json",INDEX)
    raw = source.index(a01)
    b = catalog.verify(root,index["runs"]["B01"]["metrics"])
    if (index["a01"] != source.TRACE or b["config"]["metric"] != score.settings()
            or b["config"]["a01"] != source.TRACE or index["release"] or b["release"]):
        raise ValueError("Khác đối chứng G04 hoặc bộ ghép")
    cases = {}
    for run, arm in CASES.items():
        info = index["runs"][run]
        seal = catalog.verify(root,info["seal"])
        evaluated = catalog.verify(root,info["metrics"])
        if (evaluated["config"] != b["config"]["metric"] or evaluated["release"]
                or evaluated["seal"] != info["seal"]["sha"] or seal["config"]["trace"] != index["a01"]
                or seal["config"]["release"] or seal["config"].get("oracle")
                or raw.keys() != seal["index"].keys() or raw.keys() != evaluated["results"].keys()):
            raise ValueError("Cấu hình không so sánh được")
        cases[run] = {}
        for key,item in seal["index"].items():
            if raw[key]["trace"] != item["input"] or raw[key]["meta"] != item["meta"]:
                raise ValueError("Phiên hoặc cấu hình khác nhau")
            files = item["files"][arm]
            tabulate.verify_files(root,run,key,arm,files)
            cases[run][key] = (files["prediction"], evaluated["results"][key][arm])
    return raw,b["results"],cases


def examine(a01,root,key,entry,base,cases):
    inputs = score.metric.cohort(key)
    if entry["meta"] != inputs[0] or base["prediction"] != entry["duel"]:
        raise ValueError("Sai gốc Duel")
    people = {actor:f"P{i:02d}" for i,actor in
              enumerate(sorted({p["id"] for row in inputs[1] for p in row}),1)}
    original = runtime.verify(a01/key/"duel.json",entry["duel"])
    reference = score.evaluated(original,inputs)
    before = verify(reference,base)
    prior = transitions(original,*reference[1:3])
    phases = pair_proof.PairedPhases(key,inputs,original,entry["duel"])
    result = {}
    for run,arm in CASES.items():
        pin,item = cases[run][key]
        rows = runtime.verify(root/run/key/(arm+".json"),pin)
        fresh = score.evaluated(rows,inputs,reference)
        trial = verify(fresh,item)
        if fresh[0]["vsDuel"] != item["vsDuel"]:
            raise ValueError("Tập thay đổi khác báo cáo trước")
        current = transitions(rows,*fresh[1:3])
        matched = {k:by_actor(prior[k],current[k],people) for k in prior}
        phase = phases.check(rows,pin,item["metrics"])
        old = item["vsDuel"]
        if (sum(phase["before"].values()) != old["commonStarts"]*10*inputs[0]["fps"]
                or phase["before"]["unknown"] != phase["after"]["unknown"]):
            raise ValueError("Pha gốc không cùng mẫu")
        p = matched["adjacent"]["total"]
        c = old["introduced"]["adjacent"]
        if (c["removed"] != p["stopped"] + p["beforeOnlyChanges"]
                or c["introduced"] != p["appeared"] + p["afterOnlyChanges"]):
            raise ValueError("Không khớp sự kiện cũ và mới")
        if any(before["d16"][k] != trial["d16"][k] for k in ("sourceTotal","knownTotal")):
            raise ValueError("Thiếu nguồn")
        result[run] = dict(arm=arm, prediction=pin, **trial, common=phase, transitions=matched,
                           effects=gate.influence(item,base), contrast=old)
        print(key,run,phase["anyWorse"],p["common"],p["stopped"],p["appeared"],flush=True)
    return dict(duel=before, candidates=result, prediction=entry["duel"])


def run(a01,root,out):
    score.audit.driver.engine.torch.set_num_threads(1)
    def config():
        return dict(index=INDEX, score=score.settings(), driver=runtime.pin(Path(__file__)), modes=CASES,
                    code={m.__name__:runtime.pin(Path(m.__file__)) for m in
                          (catalog,gate,pair_proof,phase_seal,windows,source,tabulate)})
    spec = config()
    raw,baseline,cases = locks(a01,root)
    results = {k:examine(a01,root,k,e,baseline[k]["duel"],cases) for k,e in raw.items()}
    if (raw,baseline,cases) != locks(a01,root) or config() != spec:
        raise ValueError("Nguồn thay đổi khi kiểm tra")
    print(runtime.write(out,dict(config=spec, release=False, independent=False, results=results)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for name in ("a01","root","out"):
        p.add_argument(name,type=Path)
    run(**vars(p.parse_args()))
