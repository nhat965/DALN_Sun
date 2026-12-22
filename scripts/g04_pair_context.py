"""D10 · Kiểm đếm tách đồng thuận theo cặp nhóm thay cho cặp camera."""
import argparse
from collections import Counter, defaultdict
from itertools import product
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path[:0] = [str(ROOT/".tools"/d) for d in ("ss-cu121","ss-box-test")]

from packages.identity import paired_tracks as tracks
from scripts import g04_source_diagnostics as source, g04_split_profile as profile
from scripts.simulation.market_ai_release import require, sha

D05 = "9186abc29621d0595eed773aee2093dcc58e1ca5061dc70dcd4763d71982124b"


def classify(tokens, votes, counts):
    values = {votes[z] for z in tokens if z in votes and counts[z[0],votes[z]] == 1}
    if len(values) > 1:
        return "mixed"
    if any(z not in votes or counts[z[0],votes[z]] != 1 for z in tokens):
        return "unverified"
    return "same"


def analyze(frames, votes, hz):
    require(len(frames)==len(votes), "Lệch số khung")
    repeated = [Counter((z[0],v) for z,v in tags.items()) for tags in votes]
    groups = defaultdict(Counter)
    lengths, distances, scatter, pairs = [], [], [], Counter()
    for segment in tracks.runs(frames):
        start,i,j = segment[0]
        a, b = (tracks.keys(frames[start][n]) for n in (i,j))
        labels = Counter(classify(a|b,votes[t],repeated[t]) for t,_,_ in segment)
        total = labels["same"]
        exposure = len(segment)
        radius, jitter = tracks.geometry(frames,segment)
        lo,hi = tracks.support(frames,segment,hz)
        sides = int(lo>0)+int(hi>0)
        if total:
            lengths.append(exposure)
            distances.append(radius)
            scatter.append(jitter)
            for (c,_),(d,_) in product(a,b):
                pairs[f"{min(c,d)}-{max(c,d)}"] += total
        def record(field):
            stats = groups[field]
            stats.update(labels)
            stats["ticks"] += exposure
            stats["runs"] += 1
            stats["anySame"] += int(total>0)
            stats["onlySame"] += int(total==exposure)
            stats["samePairs"] += total*len(a)*len(b)
        record("all")
        record(f"sizes/{len(a)}+{len(b)}")
        record(f"support/{sides}")
        record("long" if exposure>=hz else "short")
        record("near" if radius<=.82 else "far")
        if radius<=.82 and jitter<=.25 and len(a)>=2:
            record("stable")
            record(f"stable/{sides}")
            record("stable_long" if exposure>=hz else "stable_short")
    return dict(groups=dict(groups), duration=profile.summary(lengths), spread=profile.summary(scatter),
                distance=profile.summary(distances), cleanByCameraPair=dict(pairs))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root",type=Path)
    parser.add_argument("out",type=Path)
    args = parser.parse_args()
    read = source.study.run.source.read
    prior = read(args.root/"D05b-audit.json",D05)
    policy, packets = source.verified(args.root/"T20",source.T20_SEAL)
    indices = read(args.root/"T20"/"seal.json", source.T20_SEAL)["index"]
    results = {}
    for k,(session,local,_) in packets.items():
        _, boxes = source.audit.references(session)
        tags = source.audit.votes(local,boxes)
        results[k] = {}
        for m in ("id5","id5_gap","id5_gap_flank"):
            rows = read(args.root/"T20"/k/(m+".json"),indices[k]["files"][m])
            result = analyze(rows,tags,15)
            if m in prior["results"][k]:
                require(all(result["cleanByCameraPair"].get(pair,0)==value["counts"]["clean"]
                            for pair,value in prior["results"][k][m].items()),"Không tái lập D05b")
            results[k][m] = result
    require(policy == source.study.policy(),"Sai chính sách dự đoán")
    print(source.study.run.publish(args.out,dict(study="D10",seal=source.T20_SEAL,d05=D05,
          driver=sha(Path(__file__)),model=sha(Path(tracks.__file__)),results=results,
          reference="reconstructed",input="real",physicalSyncVerified=False,release=False)))


if __name__ == "__main__":
    main()
