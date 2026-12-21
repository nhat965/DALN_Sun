"""D08 · Độc lập kiểm mọi pha T27/S06, độ nguyên vẹn của T28 và tương đương T29."""
import argparse
from pathlib import Path

from packages.identity import interval_consensus as consensus, whole_interval as whole
from scripts import g04_phase_sweep as phases
from scripts.g04_restart_sweep import save, read, digest
from scripts.export_overnight_evidence import verify_files

T28 = "9647ab87ad1a3507c59b4372e8a11b641989d5dc4ae909d724ca409a861a678b"
T29 = "27ae184f83bb1bcdcb28c1ad52ba3d8c4aca93a8cc274dc96ad02702ead6a094"


def checked(folder, pin):
    spec, scores = read(folder/"seal.json"), read(folder/"metrics.json")
    if (digest(folder/"seal.json") != pin or scores["seal"] != pin or scores["release"] is not False
            or scores["control"] != "id5_gap" or scores["status"] != "BLOCKED"
            or verify_files(folder,spec) != scores["results"].keys()):
        raise ValueError("Sai lô")
    return spec["index"], scores["results"]


def audit(root):
    spec, scores = phases.reference(root/"T27")
    done = phases.completed(root/"S06",spec,scores)
    paths = {0:root/"T27", **{read(p)["phase"]:p.parent for p in (root/"S06").glob("*/done.json")}}
    if set(paths) != set(range(15)) or len(done) != 14:
        raise ValueError("Thiếu pha")
    older = {q:checked(p,done[q]["seal"] if q else phases.T27) for q,p in paths.items()}
    atomic, after = checked(root/"T28",T28)
    quick, tested = checked(root/"T29",T29)
    output = {}
    for key, row in spec["index"].items():
        base = read(root/"T27"/key/"id5_gap.json")
        _, plans = whole.refine(base,row["meta"]["fps"],mode="flank")
        runs = [{consensus.signature(e) for e in segment} for _, segment in whole._runs(base,plans)]
        logs = read(root/"T28"/key/"events.json")
        if (not all(index[key]["meta"] == row["meta"] and
                    index[key]["files"]["id5_gap"] == row["files"]["id5_gap"] for index in (atomic,quick))
                or atomic[key]["files"]["unanimous"] != quick[key]["files"]["all_windows"]
                or after[key]["unanimous"] != tested[key]["all_windows"]
                or logs["unanimous"] != read(root/"T29"/key/"events.json")["all_windows"]):
            raise ValueError("T29 không khớp T28")
        rows = []
        for q in range(15):
            folder = paths[q]
            events = read(folder/key/"events.json")["extended"]["fusion"]
            before = {consensus.signature(e) for e in events}
            name = f"phase_{q:02d}"
            revised = {consensus.signature(e) for e in logs[name]["fusion"]}
            if not revised <= before:
                raise ValueError("Thêm chuyển nguồn ngoài pha")
            def partial(actions):
                return sum(bool(run & actions) and not run <= actions for run in runs)
            entry, reference = older[q]
            past, new = reference[key]["extended"], after[key][name]
            unchanged = entry[key]["files"]["extended"] == atomic[key]["files"][name]
            if unchanged and past != new:
                raise ValueError("Cùng dự đoán nhưng khác điểm")
            rows.append(dict(phase=q,changed=not unchanged,before=partial(before),after=partial(revised),
                             removed=len(before-revised),switches=new["switches"],missing=new["missing"],
                             introduced=sum(s["introduced"] for s in new["switchDelta"].values()),
                             conflicts=new["moves"]["conflict"],lost=new["lineage"]["lost"],
                             idtpDelta=new["idtp"]-reference[key]["id5_gap"]["idtp"],
                             duplicateDelta=new["duplicateTicks"]-reference[key]["id5_gap"]["duplicateTicks"]))
        output[key] = rows
    return dict(results=output, t28=T28, t29=T29, equivalentPredictionsLogsAndScores=True, release=False,
                status="BLOCKED", scores={k:digest(root/k/"metrics.json") for k in ("T28","T29")})


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root",type=Path)
    parser.add_argument("out",type=Path)
    args = parser.parse_args()
    doc = audit(args.root)
    save(args.out,doc)
    for key, rows in doc["results"].items():
        print(key, [row for row in rows if row["changed"]])
