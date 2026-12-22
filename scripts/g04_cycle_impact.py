"""D18 · Mức tập trung của thay đổi, chỉ lưu số tổng hợp trong phiên."""
import argparse
from collections import Counter, defaultdict
from pathlib import Path
import sys

if __name__ == "__main__":
    sys.path[:0] = [str(Path(__file__).resolve().parents[1]/".tools"/s) for s in ("ss-cu121","ss-box-test")]

from scripts import g04_duel_continuity_score as score
from scripts import g04_follow_phases as phases
from scripts.simulation.market_ai_release import require, sha

PREDICT = "f902ce16cd7487f95d48acae48ebf1bfc030d78f58ca677175e67024b595af21"
METRICS = "fe1ee5db1ef465b25bb7f4d5e952628e4816354ce1100019ad5e72d37dc47f94"
FOLLOW = "9f72343f226671046372ad689a95bf298e312da8cec9c94c4f025ab4ad304ae9"
MODES = ("id5_gap","covered")
ITEMS = ("same","other","missing","unpaired")


def matched(rows, truth):
    return [score.audit.matches(f,r,t) for t,(f,r) in enumerate(zip(rows,truth,strict=True))]


def windows(rows, pairs, h):
    if not 0<h<len(rows):
        raise ValueError("Cửa sổ ngoài phiên")
    sequence = []
    for frame,assoc in zip(rows,pairs,strict=True):
        labels = {item["id"]:assoc.get(i) for i,item in enumerate(frame)}
        if len(labels)!=len(frame) or len(set(assoc.values()))!=len(assoc):
            raise ValueError("Khớp không một đối một")
        sequence.append(labels)
    for t in range(len(rows)-h):
        for i,actor in pairs[t].items():
            owner = rows[t][i]["id"]
            values = Counter()
            for m in sequence[t+1:t+h+1]:
                if owner not in m:
                    values["missing"] += 1
                elif m[owner] is None:
                    values["unpaired"] += 1
                else:
                    values["same" if m[owner]==actor else "other"] += 1
            yield (t,actor), values


def distribution(changes):
    return dict(up=sum(x>0 for x in changes), down=sum(x<0 for x in changes),
                equal=changes.count(0), maximum=max(changes,default=0),
                minimum=min(changes,default=0), delta=sum(changes))


def compare(rows, pairs, h):
    a,b = pairs
    require(all(set(x.values())==set(y.values()) for x,y in zip(a,b,strict=True)),"Khác mốc khớp")
    actors = {person for frame in a for person in frame.values()}
    events = [score.changes(x,y) for x,y in zip(rows,pairs,strict=True)]
    turns = [Counter(z for _,z,kind in ev if kind=="adjacent") for ev in events]
    reduction = [turns[0][z]-turns[1][z] for z in actors]
    removed = [(t,z) for t,z,kind in events[0]-events[1] if kind=="adjacent"]
    sequence = [dict(windows(x,y,h)) for x,y in zip(rows,pairs,strict=True)]
    require(sequence[0].keys()==sequence[1].keys(),"Khác mẫu bám")
    totals = [dict(sum_values(seq)) for seq in sequence]
    starts = len(sequence[0])
    result = {}
    for field in ITEMS:
        people = defaultdict(int)
        diff = []
        for key,v in sequence[0].items():
            delta = sequence[1][key][field]-v[field]
            diff.append(delta)
            people[key[1]] += delta
        result[field]=dict(windows=distribution(diff), trajectories=distribution(list(people.values())))
    return dict(matched=len(actors), adjacent=[sum(c.values()) for c in turns],
                removed=len(removed), largestRemoved=max(Counter(z for _,z in removed).values(),default=0),
                affectedBins=len({t//h for t,_ in removed}), bins=(len(a)+h-1)//h,
                reduction=distribution(reduction), starts=starts, totals=totals, impact=result)


def sum_values(seq):
    counts=Counter(dict.fromkeys(ITEMS,0))
    for row in seq.values():
        counts.update(row)
    return counts


def study(root):
    driver=phases.parent.run
    read=driver.source.read
    seal=read(root/"T48"/"seal.json",PREDICT)
    scores=read(root/"T48"/"metrics.json",METRICS)
    audit=read(root/"D03-T46-audit.json",FOLLOW)
    require(scores["seal"]==PREDICT and scores["control"]==MODES[0] and not scores["release"]
            and not audit["independent"] and tuple(seal["index"])==phases.parent.KEYS,
            "Khác dấu hoặc phạm vi")
    result={}
    for key,entry in seal["index"].items():
        meta=entry["meta"]
        require(driver.inputs(key)[3]==meta and not meta["physicalSyncVerified"],"Khác phiên")
        truth,_=score.audit.references(key)
        rows=[read(root/"T48"/key/(m+".json"),entry["files"][m]) for m in MODES]
        pairs=[matched(x,truth) for x in rows]
        r=compare(rows,pairs,10*meta["fps"])
        for i,m in enumerate(MODES):
            baseline=audit["results"][key]["arms"][m]["total"]
            require(r["adjacent"][i]==scores["results"][key][m]["switches"]
                    and r["starts"]==baseline["started"]
                    and all(r["totals"][i][k]==baseline[k] for k in ITEMS),"Khác tổng D03 hoặc T48")
        result[key]=r
        print(key,r["matched"],r["starts"],r["reduction"],flush=True)
    return dict(study="D18",release=False,independent=False,reference="reconstructed",
                prediction=PREDICT,metrics=METRICS,follow=FOLLOW,driver=sha(Path(__file__)),results=result)


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root",type=Path)
    parser.add_argument("out",type=Path)
    args=parser.parse_args()
    phases.parent.run.source.engine.torch.set_num_threads(1)
    print(phases.parent.run.publish(args.out,study(args.root)))
