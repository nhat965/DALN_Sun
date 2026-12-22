"""S12 · Kiểm chứng các đoạn nguồn đã tách trên đúng đầu vào S09."""
import argparse
from datetime import datetime, timezone
from math import isclose
from pathlib import Path
import json
import sys
import zlib

from scripts import g04_follow_stress as source
from scripts.g04_restart_sweep import ROOT, read, digest, save
from packages.identity import cycle_segments as model

require = source.require
PARENT = "9f577fa6c59b5e0307efd78fbba06823d8b770dc172c8ccf53b8989d2ff3dc64"
SCORES = "ff2e6b7dd438cfd0c34e8635ad38d58b9a764f1013d25a2da852d835db59738e"
FIELDS = ("tp", "idf1", "idtp", "switches", "changesAfterGap")
MODES = ("id5_gap", "covered")


def assess(truth, rows, matches, scorer):
    from scripts.core30_oracle import identity
    measured = identity([{ref:row[i]["id"] for i, ref in pairs.items()}
                        for row, pairs in zip(rows, matches, strict=True)],
                       sum(map(len, rows))+sum(map(len, truth)))
    return dict(tp=sum(map(len, matches)), **{k: measured[k] for k in FIELDS[1:]})


def verify(data, reference):
    require(all(isclose(data[k], reference[k], abs_tol=1e-12, rel_tol=0.) for k in FIELDS),
            "Không tái lập bộ chấm")


def compare(truth, original, updated, scorer, phases, alignment, tags, h):
    from collections import Counter
    def pairs(rows):
        return [scorer.audit.matches(row, refs, t)
                for t, (row, refs) in enumerate(zip(rows, truth, strict=True))]
    first, second = pairs(original), pairs(updated)
    before = assess(truth, original, first, scorer)
    after = assess(truth, updated, second, scorer)
    delta = scorer.delta(scorer.changes(original, first), scorer.changes(updated, second))
    transitions = Counter()
    lost = gained = edited = 0
    for t, (p, q) in enumerate(zip(original, updated, strict=True)):
        if p == q:
            continue
        edited += 1
        a, b = first[t], second[t]
        lost += len(set(a.values()) - set(b.values()))
        gained += len(set(b.values()) - set(a.values()))
        left, right = alignment.align(p, a, tags[t]), alignment.align(q, b, tags[t])
        require(left.keys() == right.keys(), "Mất khóa gốc")
        transitions.update(left[k]+">"+right[k] for k in left if left[k] != right[k])
    a = phases.by_phase(original, truth, h)
    b = phases.by_phase(updated, truth, h)
    diff = source.difference(a, b, phases.compare)
    return dict(id5_gap=before, covered=after, lost=lost, gained=gained, ticks=edited,
                adjacent=delta["adjacent"], gap=delta["gap"], transitions=dict(transitions),
                phases=diff, origin=a["phases"][0], revised=b["phases"][0])


def policy(root, index):
    parent = read(root/"T46"/"seal.json")
    cfg = parent["policy"]
    require(digest(root/"T46"/"seal.json") == PARENT and not cfg["release"]
            and digest(Path(model.__file__)) == cfg["cycles"]
            and digest(Path(model._ledger.__code__.co_filename)) == cfg["ledger"], "Mã T46 thay đổi")
    return dict(align=digest(ROOT/"scripts/g04_source_alignment.py"),
                phase=digest(ROOT/"scripts/g04_follow_phases.py"),
                delta=digest(ROOT/"scripts/g04_duel_continuity_score.py"), study="S12", block=index, script=digest(Path(__file__)), parent=PARENT,
                source=digest(Path(source.__file__)), plan=source.PLAN, release=False,
                scorer=digest(ROOT/"scripts/simulation/market_ai_score.py"), modes=list(MODES))


def run(root, folder, index, until, pin):
    plan, reference = source.pins(root)
    cases = source.batch(index)
    locations = source.locate(root/"S09", cases)
    spec = policy(root, index)
    parent = read(root/"T46"/"seal.json")
    predicted = pin is None
    if predicted:
        folder.mkdir(exist_ok=False)
    else:
        require(digest(folder/"seal.json") == pin, "Sai dấu dự đoán")
        sealed = read(folder/"seal.json")
        require(sealed["policy"] == spec and [v["case"] for v in sealed["cases"]] == list(map(list, cases)),
                "Sai cấu hình")
        for item, case in zip(sealed["cases"], cases, strict=True):
            require(item["source"] == source.verified(locations[case], case, plan)[1] and
                    tuple(item["files"]) == tuple(plan["keys"]), "Sai lô hoặc thiếu phiên")
            for key, sig in item["files"].items():
                path = folder/(source.upstream.protocol.joint.case_name(case)+"-"+key+".zlib")
                require(not path.is_symlink() and digest(path) == sig, "Đổi dự đoán")
        from scripts import g04_cycle_segments as trial
        from scripts import g04_source_alignment as alignment, g04_follow_phases as phases
        from scripts import g04_duel_continuity_score as scorer
        driver = trial.lab.run
        driver.source.engine.torch.set_num_threads(1)
        require(parent["policy"] == trial.pins() and list(driver.CFG["development"]) == plan["keys"]
                and not set(plan["keys"]) & set(driver.CFG["evaluation"]), "Sai tập")
        expected = driver.source.read(root/"T46"/"metrics.json", SCORES)
        require(expected["seal"] == PARENT, "Sai dấu T46")
        truth, votes = {}, {}
        for key in plan["keys"]:
            local, _, _, meta = driver.inputs(key)
            require(meta == parent["index"][key]["meta"], "Lệch phiên")
            truth[key], boxes = scorer.audit.references(key)
            votes[key] = alignment.reciprocal(local, boxes, scorer.audit.votes(local, boxes))
    output = []
    for i, case in enumerate(cases):
        require(datetime.now(timezone.utc) < until, "Hết giờ S12")
        path = locations[case]
        manifest, origin = source.verified(path, case, plan)
        label = source.upstream.protocol.joint.case_name(case)
        files, values = {}, {}
        if not predicted:
            old = read(path/"metrics.json")["results"]
        for key in plan["keys"]:
            entry = parent["index"][key]
            meta = entry["meta"]
            require(meta == reference["index"][key]["meta"] and meta["fps"] == 15
                    and not meta["physicalSyncVerified"], "Lệch phạm vi")
            base = source.unpack(path/(key+".zlib"), manifest["files"][key])["arms"]["id5_gap"]
            rows, _ = model.refine(base, meta["fps"], mode="covered")
            if case[0] == "control":
                for mode, frames in zip(MODES, (base, rows)):
                    old_path = root/"T46"/key/(mode+".json")
                    require(digest(old_path) == entry["files"][mode] and frames == read(old_path),
                            "Không tái lập T46")
            target = folder/(label+"-"+key+".zlib")
            if predicted:
                with target.open("xb") as f:
                    f.write(zlib.compress(json.dumps(rows, allow_nan=False).encode(), 1))
                files[key] = digest(target)
            else:
                require(source.unpack(target, sealed["cases"][i]["files"][key]) == rows,
                        "Không phát lại được")
                metrics = compare(truth[key], base, rows, scorer, phases, alignment, votes[key], 150)
                require(all(old[key]["id5_gap"][k] == v for k,v in metrics["origin"].items()),
                        "Sai pha đầu đối chứng")
                verify(metrics["id5_gap"], old[key]["id5_gap"])
                if case[0] == "control":
                    for mode in MODES:
                        verify(metrics[mode], expected["results"][key][mode])
                    reference_metrics = expected["results"][key]["covered"]
                    require(all(reference_metrics[k] == v for k,v in metrics["revised"].items())
                            and metrics["adjacent"] == reference_metrics["switchDelta"]["adjacent"]
                            and metrics["gap"] == reference_metrics["switchDelta"]["gap"], "Khác T46")
                values[key] = metrics
        output.append(dict(case=list(case), source=origin, **({"files":files} if predicted else {"results":values})))
        print(i+1, label, flush=True)
    require(spec == policy(root, index), "Thay mã")
    if predicted:
        save(folder/"seal.json", dict(policy=spec, cases=output))
    else:
        require(digest(folder/"seal.json") == pin, "Thay dấu")
        save(folder/"metrics.json", dict(study="S12", release=False, seal=pin, independent=False,
                                       reference="reconstructed", cases=output))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("predict", "score"))
    parser.add_argument("root", type=Path)
    parser.add_argument("index", type=int)
    parser.add_argument("--until", required=True, type=datetime.fromisoformat)
    parser.add_argument("--pin")
    args = parser.parse_args()
    require((args.action == "score") == bool(args.pin) and args.until.tzinfo
            and datetime.now(timezone.utc) < args.until, "Sai lệnh hoặc hết giờ")
    sys.path[:0] = [str(ROOT/".tools"/q) for q in ("ss-cu121", "ss-box-test")]
    run(args.root, args.root/("S12-"+str(args.index)), args.index, args.until, args.pin)
