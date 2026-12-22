"""D15 · Hậu kiểm gộp hai điểm được ghép riêng dưới nhiễu đã biết."""
from collections import Counter
from itertools import chain
from math import dist
from pathlib import Path
import argparse
import sys

if __name__ == "__main__":
    sys.path[:0] = [str(Path(__file__).resolve().parents[1]/".tools"/s) for s in ("ss-cu121", "ss-box-test")]

from scripts import g04_follow_stress as source, g04_union_study as trial
from scripts.g04_restart_sweep import read, digest
from packages.identity.view_hypotheses import xy, keys
from scripts.simulation.market_ai_release import require

run = trial.lab.run


def distance_rank(row, origin, target, refs, matches, votes):
    src, dst = row[origin], row[target]
    others = [dist(xy(p), xy(q)) for p in (src, dst) for i, q in enumerate(row) if i not in (origin, target)]
    known = {p["id"]:xy(p) for p in refs}
    second = sorted(dist(xy(src), v) for k, v in known.items() if k != matches.get(target))
    tags = [votes.get(z) for z in keys(src) | keys(dst)]
    return dict(distance=dist(xy(src), xy(dst)), nearestThird=min(others, default=None),
                alternative=second[0] if second else None, originMatched=origin in matches,
                targetMatched=target in matches, sources=[len(keys(src)),len(keys(dst))],
                votes=len(set(tags)-{None}), missingVotes=tags.count(None))


def audit(packet, truth, votes, control, scorer):
    frames = packet["arms"]["id5_gap"]
    revised = packet["arms"]["context_union"]
    counts = Counter(collapsed=0, lost=0)
    losses = []
    processed = set()
    for e in packet["logs"]["context_union"]["fusion"]:
        t, origin = e["t"], e["origin"]
        row = frames[t]
        refs = truth[t]
        pairs = scorer(row, refs, t)
        if t not in processed:
            old = set(pairs.values())
            new = set(scorer(revised[t], refs, t).values())
            counts["lost"] += len(old-new)
            processed.add(t)
        if origin not in pairs:
            continue
        for target in {m["target"] for m in e["moves"]}:
            if target not in pairs:
                continue
            # Chỉ gọi là gộp hai khớp khi một nhóm được chuyển toàn bộ vào một đích.
            if len({m["target"] for m in e["moves"]}) != 1:
                continue
            combined = keys(row[origin]) | keys(row[target])
            require(any(combined <= keys(p) for p in revised[t]), "Sai nguồn đích")
            old = control[t]
            require(len(old) == len(row) and all(keys(p) == keys(q) for p, q in zip(old, row)),
                    "Nhiễu thay thứ tự nguồn")
            counts["collapsed"] += 1
            losses.append(dict(t=t, origin=origin, target=target,
                cameras=sorted(c for c, _ in combined),
                clean=distance_rank(old, origin, target, refs, scorer(old, refs, t), votes[t]),
                noisy=distance_rank(row, origin, target, refs, pairs, votes[t])))
    return dict(counts), losses


def measure(root):
    run.source.engine.torch.set_num_threads(1)
    plan, parent = source.pins(root)
    require(parent["policy"]["parent"] == trial.pins()["parent"]
            and tuple(plan["keys"]) == tuple(run.CFG["development"])
            and not set(plan["keys"]) & set(run.CFG["evaluation"]), "Sai tập")
    cases = list(chain.from_iterable(source.batch(i) for i in range(4)))
    folders = source.locate(root/"S09", cases)
    manifests = {c:source.verified(folders[c], c, plan)[0] for c in cases}
    require(len(manifests) == 97 and cases[0][0] == "control", "S09 chưa đủ")
    results = {}
    for key in plan["keys"]:
        local, _, _, meta = run.inputs(key)
        require(meta == parent["index"][key]["meta"] and not meta["physicalSyncVerified"], "Khác phiên")
        scorer = trial.lab.source.audit
        truth, boxes = scorer.references(key)
        votes = scorer.votes(local, boxes)
        events, total = [], Counter()
        control = None
        for case in cases:
            folder = folders[case]
            records = read(folder/"metrics.json")["results"][key]["context_union"]["lineage"]
            data = source.unpack(folder/(key+".zlib"), manifests[case]["files"][key])
            if case[0] == "control":
                control = data["arms"]["id5_gap"]
            count, errors = audit(data, truth, votes, control, scorer.matches)
            require(all(records[k] == v for k, v in count.items()), "Sai số trường hợp S09")
            total.update(count)
            events.extend(dict(e, case=list(case)) for e in errors)
        results[key] = dict(counts=dict(total), events=events, cases=len(cases))
        print(key, dict(total), flush=True)
    return dict(study="D15", plan=source.PLAN, script=digest(Path(__file__)), input="synthetic",
                reference="reconstructed", independent=False, release=False, results=results)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("root", type=Path)
    p.add_argument("target", type=Path)
    args = p.parse_args()
    print(run.publish(args.target, measure(args.root)))
