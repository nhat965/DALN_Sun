"""D16 · So tham chiếu từ hộp và từ sàn mà không thay phép ghép gốc."""
import argparse
from collections import Counter, defaultdict
from itertools import chain
from pathlib import Path
import sys

if __name__ == "__main__":
    sys.path[:0] = [str(Path(__file__).resolve().parents[1]/".tools"/s) for s in ("ss-cu121", "ss-box-test")]

from scripts import g04_collapsed_pairs as prior
from scripts.g04_restart_sweep import digest
from scripts.simulation.market_ai_release import require
from packages.identity.view_hypotheses import keys

source, run = prior.source, prior.run
audit = prior.trial.lab.source.audit
D15 = "d8988f925224f79f1a64ad2039a5e0d378399a7c583f479271cd08a432534a4c"
MODES = ("id5_gap", "context_union")
KINDS = ("noBox", "noMatch", "agree", "conflict")


def reciprocal(local, references, votes):
    """Yêu cầu hộp tham chiếu cũng có duy nhất một hộp tốt nhất đạt cùng điều kiện."""
    results = []
    for t, (cams, tags) in enumerate(zip(references, votes, strict=True)):
        reliable = {}
        for cam, boxes in cams.items():
            persons = {str(label):box for label, box in boxes.items()}
            require(len(persons) == len(boxes), "Trùng tham chiếu sau chuẩn hóa")
            for ref in {v for (c, _), v in tags.items() if cam == c}:
                ranked = sorted(((audit.overlap(box[:4], persons[ref]), token)
                                 for token, *box in local[cam][t]), reverse=True)
                if not ranked or ranked[0][0] < .5 or len(ranked) > 1 and ranked[0][0]-ranked[1][0] < .1:
                    continue
                key = cam, ranked[0][1]
                if tags.get(key) == ref:
                    reliable[key] = ref
        results.append(reliable)
    return results


def align(row, matches, tags):
    result = {}
    for i, p in enumerate(row):
        for z in keys(p):
            require(z not in result, "Nguồn trùng giữa hai nhóm")
            result[z] = ("noBox" if z not in tags else "noMatch" if i not in matches
                         else "agree" if str(matches[i]) == tags[z] else "conflict")
    return result


def assess(data, truth, tables, full, focus):
    rows = data["arms"]
    changes = defaultdict(set)
    for event in data["logs"]["context_union"]["fusion"]:
        t = event["t"]
        indices = {event["origin"], *(m["target"] for m in event["moves"])}
        for i in indices:
            changes[t].update(keys(rows["id5_gap"][t][i]))
    totals = defaultdict(Counter)
    detail = defaultdict(Counter)
    for t in range(len(truth)):
        a, b = (rows[mode][t] for mode in MODES)
        if t not in changes:
            require(a == b, "Thay đổi không ghi log")
            if not full:
                continue
        matches = [audit.matches(r, truth[t], t) for r in (a, b)]
        for name, table in tables.items():
            u, v = (align(r, m, table[t]) for r, m in zip((a, b), matches))
            require(u.keys() == v.keys() and changes[t] <= u.keys(), "Mất khóa gốc")
            if full:
                totals[name+"/allOriginal"].update(u.values())
                totals[name+"/allRevised"].update(v.values())
            for z in changes[t]:
                totals[name+"/edited"][u[z]+">"+v[z]] += 1
                if t in focus:
                    detail[name+"/C"+str(z[0])][u[z]+">"+v[z]] += 1
            require(all(u[z] == v[z] for z in u.keys()-changes[t]), "Ảnh hưởng ngoài cụm")
    return dict(totals), dict(detail)


def measure(root):
    run.source.engine.torch.set_num_threads(1)
    plan, parent = source.pins(root)
    cases = list(chain.from_iterable(source.batch(i) for i in range(4)))
    folders = source.locate(root/"S09", cases)
    manifests = {c:source.verified(folders[c], c, plan)[0] for c in cases}
    d15 = run.source.read(root/"D15-audit.json", D15)
    require(len(manifests) == 97 and d15["script"] == digest(Path(prior.__file__))
            and tuple(plan["keys"]) == tuple(run.CFG["development"]) and
            not set(plan["keys"]) & set(run.CFG["evaluation"]), "Sai nguồn")
    results = {}
    for key in plan["keys"]:
        local, _, _, meta = run.inputs(key)
        require(meta == parent["index"][key]["meta"] and not meta["physicalSyncVerified"], "Khác phiên")
        truth, boxes = audit.references(key)
        votes = audit.votes(local, boxes)
        tables = dict(oneWay=votes, reciprocal=reciprocal(local, boxes, votes))
        focus = {e["t"] for e in d15["results"][key]["events"]}
        records = []
        for case in cases:
            data = source.unpack(folders[case]/(key+".zlib"), manifests[case]["files"][key])
            counts, detail = assess(data, truth, tables, case[0] == "control", focus)
            records.append(dict(case=list(case), counts=counts, focus=detail))
        results[key] = records
        print(key, len(records), records[0]["focus"], flush=True)
    return dict(study="D16", d15=D15, script=digest(Path(__file__)), input="real+synthetic",
                reference="reconstructed", independent=False, release=False, results=results)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("root", type=Path)
    p.add_argument("target", type=Path)
    args = p.parse_args()
    print(run.publish(args.target, measure(args.root)))
