"""D07 · Đối chiếu cùng tham chiếu ở mọi điểm đầu và cuối của phép bám 10 giây."""
import argparse
from collections import Counter
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path[:0] = [str(ROOT/".tools"/d) for d in ("ss-cu121","ss-box-test")]

from scripts import g04_source_diagnostics as source
from scripts.simulation.market_ai_release import require, sha

STATES = ("same","other","missing","unpaired","missedStart")
ABSENT = object()


def links(rows, truth):
    by_target, by_id = [],[]
    for t,(frame,reference) in enumerate(zip(rows,truth,strict=True)):
        matched = source.audit.matches(frame,reference,t)
        starts = {v["id"]:None for v in reference}
        current = {}
        for i,p in enumerate(frame):
            current[p["id"]] = matched.get(i)
            if i in matched:
                key = matched[i]
                require(key in starts and starts[key] is None,"Sai tham chiếu đầu")
                starts[key] = p["id"]
        require(len(current)==len(frame) and len(starts)==len(reference),"Trùng tên")
        by_target.append(starts)
        by_id.append(current)
    return by_target,by_id


def outcome(track, target, frame):
    if track is None:
        return "missedStart"
    current = frame.get(track, ABSENT)
    if current is ABSENT:
        return "missing"
    if current is None:
        return "unpaired"
    return "same" if current==target else "other"


def transitions(a, b, h):
    start, seq = a
    other, revised = b
    require(0<h<len(seq)==len(revised)==len(start)==len(other),"Lệch thời gian")
    all_phases, first = Counter(),Counter()
    for i in range(len(seq)-h):
        require(start[i].keys()==other[i].keys(),"Thay đổi tham chiếu")
        for target,old in start[i].items():
            new = other[i][target]
            for j in range(i+1,i+h+1):
                key = (outcome(old,target,seq[j]),outcome(new,target,revised[j]))
                all_phases[key] += 1
                if i%h == 0:
                    first[key] += 1
    return {"total":all_phases,"phase0":first}


def verify(counts, left, right, h):
    for member,sums in enumerate((left,right)):
        for state in STATES:
            n = sums[state] * (h if state=="missedStart" else 1)
            require(sum(k for key,k in counts.items() if key[member]==state)==n,
                    "Sai tổng biên của phép bám")
    return {a:{b:counts[a,b] for b in STATES} for a in STATES}


def run(folder, pin, phases, phase_sha, out):
    read = source.study.run.source.read
    phase = read(phases,phase_sha)
    seal = read(folder/"seal.json",pin)
    require(phase["seal"] == pin == source.T20_SEAL and
            sha(folder/"metrics.json")==phase["metrics"] and not phase["release"], "Lệch D03")
    policy, packets = source.verified(folder,pin)
    results = {}
    for key,(session,_,_) in packets.items():
        truth,_ = source.audit.references(session)
        entry = seal["index"][key]
        h = phase["horizonSeconds"]*entry["meta"]["fps"]
        data = phase["results"][key]["arms"]
        results[key] = {}
        def load(mode):
            return links(read(folder/key/(mode+".json"),entry["files"][mode]),truth)
        control = load("id5_gap")
        for mode in ("id5_gap_flank","id5_gap_strict"):
            results[key][mode] = {}
            for name,counts in transitions(control,load(mode),h).items():
                def original(arm):
                    return data[arm]["total"] if name=="total" else data[arm]["phases"][0]
                results[key][mode][name] = verify(counts,original("id5_gap"),original(mode),h)
    require(policy==source.study.policy(),"Thay cấu hình")
    return source.study.run.publish(out,dict(study="D07",seal=pin,d03=phase_sha,
        script=sha(Path(__file__)),input="real",reference="reconstructed",
        independent=False,release=False,control="id5_gap",results=results))


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder",type=Path)
    parser.add_argument("pin")
    parser.add_argument("phases",type=Path)
    parser.add_argument("phase_sha")
    parser.add_argument("out",type=Path)
    args = parser.parse_args()
    print(run(args.folder,args.pin,args.phases,args.phase_sha,args.out))
