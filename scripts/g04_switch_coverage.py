"""D13 · Mức hỗ trợ KLT khi đổi ID và độ tập trung theo cặp trong một phiên."""
import argparse
from collections import Counter
import json
from pathlib import Path
import sys

if __name__ == "__main__":
    sys.path[:0] = [str(Path(__file__).resolve().parents[1]/".tools"/s) for s in ("ss-cu121", "ss-box-test")]

from scripts import g04_switch_sources as prior
from scripts.simulation.market_ai_release import sha, require

D12 = "e80a902369bfc43dee36cdab647efb115644e094780a495a8c1fed1e7b25b7aa"


def strict_links(data, cam, left, right):
    support = data["support"]
    require(len(left) == len(support) and all(type(n) is int and 0 <= n <= 24 for n in support),
            "Sai số điểm KLT")
    return {(cam, left[i][0]) for i, j in data["both"]
            if support[i] >= 4 and left[i][0] == right[j][0]}


def supported(folder, record, local, n):
    result = [set() for _ in range(n)]
    for cam, stream in local.items():
        path = folder/f"C{cam}.jsonl"
        with path.open(encoding="utf-8") as handle:
            for line in handle:
                data = json.loads(line)
                t = data["t"]
                if data["lag"] == 1:
                    result[t].update(strict_links(data, cam, stream[t-1], stream[t]))
        require(sha(path) == record["files"][str(cam)], "Sai bằng chứng ảnh")
    return result


def summarize(events, top):
    sizes = Counter(key for key, _ in events)
    excluded = set(sorted(sizes, key=lambda k: (-sizes[k], k))[:top])
    counts = Counter()
    for key, event in events:
        if key not in excluded:
            counts.update(event)
    require(sum(counts[k] for k in ("otherMatch", "unmatchedOnly", "noRival")) == counts["total"]
            and counts["bothComputed"] + counts["fallbackOnly"] == counts["sameLocalAndBoth"]
            and counts["sameLocalAndBoth"] <= counts["total"], "Mẫu số sai")
    return dict(counts)


def analyze(rows, truth, votes, links, valid, hz, reference):
    require(prior.measure(rows, truth, votes, links, hz) == reference, "Khác D12")
    targets, names, matched = [], [], []
    for t, (row, refs) in enumerate(zip(rows, truth, strict=True)):
        pairs = prior.check.audit.matches(row, refs, t)
        targets.append({str(ref): row[i] for i, ref in pairs.items()})
        names.append({p["id"] for p in row})
        matched.append({row[i]["id"] for i in pairs})
        require(len(names[-1]) == len(row) and len(targets[-1]) == len(pairs), "Trùng mã")
    events = []
    for t in range(1, len(rows)):
        for ref in targets[t-1].keys() & targets[t].keys():
            a, b = targets[t-1][ref], targets[t][ref]
            old, new = a["id"], b["id"]
            if old == new:
                continue
            flags = prior.classify(ref, a, b, names[t-1], names[t], votes, links[t], targets, t, hz)
            joint = set(map(tuple, a["sources"])) & set(map(tuple, b["sources"])) & valid[t]
            count = sum(votes[t-1].get(k) == votes[t].get(k) == ref for k in joint)
            rival = old in matched[t] or new in matched[t-1]
            repeated = flags["backInSecond"]
            both = old in names[t] and new in names[t-1]
            flags.update(bothComputed=count > 0, twoComputed=count >= 2,
                         fallbackOnly=flags["sameLocalAndBoth"] and not count,
                         otherMatch=rival, unmatchedOnly=flags["coexisting"] and not rival,
                         noRival=not flags["coexisting"], bothFrames=both,
                         bothAssigned=old in matched[t] and new in matched[t-1],
                         rivalReturn=rival and repeated, unpairedReturn=flags["overlapReturn"] and not rival,
                         strictReturn=bool(count and repeated and flags["completeAgreement"]))
            events.append((tuple(sorted((old, new))), flags))
    all_events, rest = summarize(events, 0), summarize(events, 5)
    require(all(all_events[k] == n for k, n in reference["counts"].items())
            and rest.get("total", 0) + reference["topFive"] == len(events), "Sai phân tổ")
    return dict(all=all_events, outsideTopFive=rest)


def run(root):
    check = prior.check
    driver = check.study.trial.run
    driver.source.engine.torch.set_num_threads(1)
    read = driver.source.read
    old = read(root/"D12-audit.json", D12)
    flow = read(root/"T37"/"seal.json", prior.FLOW)
    pairs = read(root/"T37"/"pairs.json", prior.PAIRS)
    require(old["script"] == sha(Path(prior.__file__)) and old["flow"] == prior.FLOW
            and flow["policy"] == check.study.policy() and pairs["seal"] == prior.FLOW
            and pairs["scorer"] == sha(Path(check.__file__)) and pairs["votes"] == sha(Path(check.audit.__file__))
            and tuple(flow["index"]) == tuple(driver.CFG["development"]) == check.study.trial.KEYS
            and not set(flow["index"]) & set(driver.CFG["evaluation"]), "Khác tập hoặc bộ chấm")
    results = {}
    for key, record in flow["index"].items():
        local, _, _, meta = driver.inputs(key)
        require(meta == record["meta"] and not meta["physicalSyncVerified"], "Lệch phiên")
        folder = root/"T37"/key
        valid = supported(folder, record, local, meta["stop"]-meta["start"])
        truth, boxes = check.audit.references(key)
        votes, links = prior.evidence(folder, record, local, check.audit.votes(local, boxes), pairs["results"][key])
        results[key] = {}
        for parent, (seal, _, modes) in prior.PARENTS.items():
            entry = read(root/parent/"seal.json", seal)["index"][key]
            require(entry["meta"] == meta, "Khác luồng")
            for mode in modes:
                rows = read(root/parent/key/(mode+".json"), entry["files"][mode])
                results[key][mode] = analyze(rows, truth, votes, links, valid, meta["fps"],
                                             old["results"][key][mode])
        print(key, results[key]["duel"]["all"]["bothComputed"], flush=True)
    return dict(study="D13", release=False, input="real", reference="reconstructed",
                independent=False, d12=D12, script=sha(Path(__file__)), results=results)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    print(prior.check.study.trial.run.publish(args.out, run(args.root)))
