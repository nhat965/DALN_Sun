"""S03 · Độ nhạy sau ID5, so cùng loại nhiễu, bán kính, seed và đầu vào."""
import argparse
from collections import Counter, defaultdict
from pathlib import Path
from statistics import median

from scripts import g04_position_sweep as sweep
from scripts.g04_restart_sweep import digest, read, save

MEASURES = ("switches", "changesAfterGap", "idtp", "duplicateTicks", "fragments",
            "tp", "complete", "other", "missing", "conflictingGroups", "mae")
HIGH = ("idtp", "tp", "complete")
REQUIRED = ("id5", "id5_gap", "id5_gap_flank", "id5_gap_strict")


def summary(items):
    deltas = defaultdict(list)
    cases, totals = Counter(), Counter()
    seeds = set()
    for seed, control, result in items:
        if seed in seeds:
            raise ValueError("Lặp seed")
        seeds.add(seed)
        for field in MEASURES:
            delta = result[field] - control[field]
            deltas[field].append(delta)
            sign = 1 if field in HIGH else -1
            cases[field+"Worse"] += int(sign*delta < 0)
            cases[field+"Better"] += int(sign*delta > 0)
        switches = result["switchDelta"]
        for name, field in (("adjacent","switches"),("gap","changesAfterGap")):
            counts = switches[name]
            if counts["introduced"]-counts["removed"] != result[field]-control[field]:
                raise ValueError("Chênh lệch đổi mã không khớp")
            for k,v in counts.items():
                cases[name+"_"+k] += int(v>0)
                totals[name+"_"+k] += v
        for group,fields in (("moves",("conflict","incomplete")),("lineage",("lost","gained",
                         "reassigned","collapsed","splitMatched"))):
            for k in fields:
                v = result[group][k]
                cases[k] += int(v>0)
                totals[k] += v
        cases["issues"] += int(bool(result["issues"]))
        cases["equalDuplicateFlag"] += int("duplicateTicks" in result["issues"]
                                             and result["duplicateTicks"]==control["duplicateTicks"])
    return dict(n=len(seeds), seeds=sorted(seeds), cases=dict(cases), totals=dict(totals),
                difference={k:dict(median=median(lst),minimum=min(lst),maximum=max(lst))
                            for k,lst in deltas.items()})


def report(folder, *, require_complete=True):
    spec = read(folder/"plan.json")
    if tuple(spec["policy"]["modes"]) != REQUIRED or spec["policy"]["release"]:
        raise ValueError("Sai chính sách S03")
    done = sweep.completed(folder,spec)
    planned = set(sweep.schedule())
    if not done or require_complete and done.keys()!=planned:
        raise ValueError("Chưa đủ kế hoạch S03")
    grouped = defaultdict(list)
    seen = set()
    for path in sorted(folder.glob("*/done.json")):
        info = read(path)
        key = kind,mm,seed = tuple(info["case"])
        metrics = path.parent/"metrics.json"
        if key in seen or info!=done.get(key) or digest(metrics)!=info["metrics"]:
            raise ValueError("Lô đổi trong lúc đọc")
        seen.add(key)
        for name,rows in read(metrics)["results"].items():
            for mode in REQUIRED[1:]:
                grouped[name,mode,kind,mm].append((seed,rows["id5"],rows[mode]))
    if seen!=done.keys():
        raise ValueError("Thiếu lô khi tổng hợp")
    return dict(study="S03", parent=spec["parent"], plan=digest(folder/"plan.json"),
                script=digest(Path(__file__)), input="synthetic", reference="reconstructed",
                control="id5", independent=False, release=False, completed=len(seen), planned=len(planned),
                groups=[dict(scope=k,mode=m,kind=t,mm=s,**summary(values))
                        for (k,m,t,s),values in sorted(grouped.items())])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder",type=Path)
    parser.add_argument("out",type=Path)
    args = parser.parse_args()
    result = report(args.folder)
    save(args.out,result)
    print(result["completed"],len(result["groups"]),digest(args.out))


if __name__=="__main__":
    main()
