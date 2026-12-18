"""I0 on P0 CAVIAR development boxes. Seal all clips before opening XML."""
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import sys
from time import perf_counter

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path[:0] = [str(ROOT / ".tools" / x) for x in ("ss-cu121", "ss-box-test")]

import numpy as np
from packages.iga.contracts import Observation, observation_id
from scripts import iga_p0_local as p0
from scripts.iga_p0_local import check

OUT = p0.BASE / "iga-v1/robust"


def save(name, obj):
    path = OUT / (name + ".json")
    raw = json.dumps(obj, sort_keys=True, allow_nan=False, indent=2).encode()
    if not path.exists():
        with path.open("xb") as stream:
            stream.write(raw)
    check(path.read_bytes() == raw, "conflicting artifact " + name)
    return sha256(raw).hexdigest()


def predict(key, frames, track):
    obs = [Observation(observation_id(key, key, 0, t, j), key, key, 0, t / 25,
                       tuple(row[1:5]), row[5])
           for t, frame in enumerate(frames) for j, row in enumerate(frame)]
    ids = {o.uid for o in obs}
    start = perf_counter()
    result = track(obs)
    seconds = perf_counter() - start
    check(result.tokens.keys() == ids and result.final <= ids, "support")
    check(all(isinstance(v, str) and v.strip() for v in result.tokens.values()), "token")
    return dict(tokens=result.tokens, final=sorted(result.final), audit=result.audit, ledger=result.events), seconds


def render(key, frames, doc):
    rows, flags = [], []
    final = set(doc["final"])
    for t, frame in enumerate(frames):
        ids = [observation_id(key, key, 0, t, j) for j in range(len(frame))]
        tokens = [doc["tokens"][uid] for uid in ids]
        check(len(set(tokens)) == len(frame), "duplicate token within frame")
        rows.append([[token, *row[1:]] for token, row in zip(tokens, frame, strict=True)])
        flags.append([uid in final for uid in ids])
    return rows, flags


def audit(rows, flags, refs):
    # Count edges of output trajectories, including unmatched endpoints.
    counts = Counter(verifiedTP=0, finalRows=0, wrong=0, same=0, unknown=0,
                     final_wrong=0, final_same=0, final_unknown=0)
    last = {}
    for t, ref in enumerate(refs):
        pairs = p0.legacy.check.match.match(np.asarray(list(ref.values())).reshape(-1, 4),
                                            np.asarray([p[1:5] for p in rows[t]]).reshape(-1, 4))
        actor = {j: list(ref)[i] for i, j in pairs}
        counts["verifiedTP"] += sum(flags[t][j] for j in actor)
        counts["finalRows"] += sum(flags[t])
        for j, row in enumerate(rows[t]):
            token, who = row[0], actor.get(j)
            if token in last:
                prev, verified = last[token]
                outcome = "unknown" if None in (who, prev) else "same" if prev == who else "wrong"
                counts[outcome] += 1
                if verified and flags[t][j]:
                    counts["final_"+outcome] += 1
            last[token] = who, flags[t][j]
    return counts


def summarize(stats):
    total = Counter()
    for s in stats:
        total.update({k: int(v) for k, v in s.items() if k not in ("idf1", "worst")})
    eligible = total["same"] + total["wrong"]
    reference = total["tp"] + total["fn"]
    denom = 2 * total["idtp"] + total["idfp"] + total["idfn"]
    return dict(total, idf1=2 * total["idtp"] / denom if denom else None,
                worst=max(s["worst"] for s in stats),
                coverage=total["tp"] / reference if reference else None,
                verifiedCoverage=total["verifiedTP"] / reference if reference else None,
                eligible=eligible, falseMergeRate=total["wrong"] / eligible if eligible else None)


def evaluate(packets, oracle, pins):
    clips, counts = {}, []
    for key, xml, refs in p0.legacy.check.labelled():
        packet = packets[key]
        check(p0.legacy.evaluate(packet, refs) == oracle[key], "P0 metric drift")
        doc = p0.read(OUT / (key + ".json"), pins[key])
        rows, flags = render(key, packet[0], doc)
        metrics = p0.legacy.evaluate((packet[0], rows, [], pins[key]), refs)["new"]
        item = dict(metrics, **audit(rows, flags, refs), frames=len(rows), scored=len(refs))
        counts.append(item)
        clips[key] = summarize([item])
    check(clips.keys() == pins.keys() == packets.keys(), "clip roster")
    return dict(clips=clips, totals=summarize(counts),
                coverage="Raw TP and finalized subset of the same matches divided by all labelled references.",
                edges="Consecutive observations per output token within scored prefixes. Eligible if both matched. "
                      "Wrong if different references. Unknown excluded. This measures output edges, not solver proposals.")


def main():
    from packages.iga.engine import track
    check((p0.OUT / "seal.json").is_file(), "run P0 first")
    packets, oracle, parent = p0.replay()
    OUT.mkdir(parents=True, exist_ok=True)
    pins, seconds = {}, {}
    for key, packet in packets.items():
        doc, seconds[key] = predict(key, packet[0], track)
        render(key, packet[0], doc)
        pins[key] = save(key, doc)
    code = {p.name: p0.cav.sha(p) for p in [Path(__file__), *(ROOT / "packages/iga"/name for name in
            ("contracts.py","engine.py","fragments.py","solver.py","ledger.py"))]}
    seal = save("seal", dict(arm="I0-robust", parent=parent, pins=pins, code=code, release=False,
                            assetClass="real", scope="CAVIAR development independent clips",
                            nominalHz=25, physicalClockVerified=False, input="B0 Kalman boxes and confidence"))
    report = evaluate(packets, oracle, pins)
    digest = save("results", dict(seal=seal, release=False, **report))
    runtime = dict(seal=seal, trackSeconds=seconds, totalSeconds=sum(seconds.values()))
    if not (OUT / "runtime.json").exists():
        save("runtime", runtime)
    print(json.dumps(dict(results=digest, totals=report["totals"], runtime=runtime)))


if __name__ == "__main__":
    main()
