"""S07 · Dùng lại các dự đoán S03 và đối chiếu theo lô với S05, không huấn luyện."""
import argparse
from datetime import datetime, timezone
from hashlib import sha256
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from time import monotonic
from unittest.mock import patch
import uuid
import zlib

from scripts import g04_joint_stress as joint
from scripts.g04_restart_sweep import ROOT, read, save, digest

T29 = "27ae184f83bb1bcdcb28c1ad52ba3d8c4aca93a8cc274dc96ad02702ead6a094"
SCORES = "925b768843e6c2eb7a693f45dc446e217256bae950f6e8aa9e1d289530c825a7"
CONTROL = "id5_gap"
MODES = (CONTROL, "all_windows", "context")
CASES = (joint.ZERO, *joint.original.schedule())
require = joint.require


def policy():
    from scripts import g04_history_study as t29, g04_position_stress as noise
    return dict(algorithm=t29.pins(), noise=noise.config(), modes=list(MODES),
                driver=digest(Path(__file__)), sourceReader=digest(Path(joint.__file__)),
                parent=T29, parentMetrics=SCORES, release=False, training=False)


def verify_parent(parent, spec):
    require(digest(parent/"seal.json") == T29 and digest(parent/"metrics.json") == SCORES,
            "Sai phiên T29")
    doc = read(parent/"seal.json")
    require(doc["policy"] == spec["algorithm"], "Thay đổi mã T29")
    return doc["index"]


def predict(parent, source, case, out, source_pin):
    from scripts import g04_history_study as t29, g04_position_stress as noise
    lab = t29.lab
    run = lab.run
    spec = policy()
    index = verify_parent(parent, spec)
    old = run.source.read(source/"seal.json", source_pin)
    require(old["policy"] == spec["noise"] and tuple(old["files"]) == tuple(index) == lab.source.KEYS
            and (old["kind"], old["mm"], old["seed"]) == case
            and old["parent"] == spec["algorithm"]["seal"], "Sai phiên nguồn")
    out.mkdir(parents=True, exist_ok=False)
    files = {}
    forbidden = RuntimeError("Cấm nhãn khi dự đoán")
    with patch.object(run.source.engine.m.rw, "RetailGroundTruth", side_effect=forbidden), \
            patch.object(lab.source.audit, "references", side_effect=forbidden):
        for key, entry in index.items():
            local, rig, _, meta = run.inputs(key)
            require(meta == entry["meta"] and not meta["physicalSyncVerified"], "Sai dữ liệu camera")
            blob = (source/(key+".zlib")).read_bytes()
            require(sha256(blob).hexdigest() == old["files"][key], "Sai dự đoán đầu vào")
            base = json.loads(zlib.decompress(blob))["arms"][CONTROL]
            require(len(base) == meta["stop"]-meta["start"], "Sai số khung")
            arms, events = {CONTROL: base}, {CONTROL: []}
            for name, rows, log in t29.candidate(base, local, rig, meta["fps"], MODES[1:]):
                for before, after in zip(base, rows, strict=True):
                    require(run.model.check_frame(before) == run.model.check_frame(after), "Mất nguồn")
                arms[name], events[name] = rows, log
            require(tuple(arms) == MODES, "Thiếu nhánh")
            if case == joint.ZERO:
                for name, rows in arms.items():
                    require(rows == run.source.read(parent/key/(name+".json"), entry["files"][name]),
                            "Lệch dự đoán không nhiễu")
            logs = {m: dict(fusion=events[m], positions=[], cuts=[], recovery=[]) for m in MODES}
            payload = noise.payload(arms, logs)
            with (out/(key+".zlib")).open("xb") as f:
                f.write(payload)
            files[key] = sha256(payload).hexdigest()
    require(policy() == spec, "Mã đã thay đổi")
    save(out/"seal.json", dict(source=source_pin, case=list(case), files=files, policy=spec))


def score(parent, source, case, out, source_pin, pin):
    from scripts import g04_history_study as t29
    lab = t29.lab
    spec = policy()
    index = verify_parent(parent, spec)
    doc = lab.run.source.read(out/"seal.json", pin)
    require(doc["policy"] == spec and doc["case"] == list(case)
            and doc["source"] == source_pin == digest(source/"seal.json")
            and tuple(doc["files"]) == tuple(index), "Sai dự đoán S07")
    previous = read(source/"metrics.json")
    require(previous["seal"] == source_pin, "Sai niêm phong nguồn")
    packets = {}
    for key, sha in doc["files"].items():
        blob = (out/(key+".zlib")).read_bytes()
        require(sha256(blob).hexdigest() == sha, "Sai tệp dự đoán")
        packet = json.loads(zlib.decompress(blob))
        require(all(set(packet[k]) == set(MODES) for k in ("arms","logs")), "Sai bộ nhánh")
        packets[key] = packet
    results = {}
    for key, packet in packets.items():
        local, _, _, meta = lab.run.inputs(key)
        require(meta == index[key]["meta"], "Lệch dữ liệu nguồn")
        def renamed(group):
            return {("duel" if m == CONTROL else m): packet[group][m] for m in MODES}
        scores = lab.evaluator.evaluate(meta, local, renamed("arms"), renamed("logs"))
        scores[CONTROL] = scores.pop("duel")
        for field in ("switches","changesAfterGap","duplicateTicks","conflictingGroups","idtp",
                      "tp","fp","fn","mae","idf1","missing","same","other","complete","source"):
            require(scores[CONTROL][field] == previous["results"][key][CONTROL][field],
                    "Sai điểm ID5 gap")
        for name in MODES:
            scores[name]["mergedGroups"] = len(packet["logs"][name]["fusion"])
        if case == joint.ZERO:
            reference = read(parent/"metrics.json")["results"][key]
            require(all(scores[m] == reference[m] for m in MODES), "Sai điểm T29 không nhiễu")
        results[key] = {m:scores[m] for m in MODES}
    require(policy() == spec, "Mã chấm thay đổi")
    save(out/"metrics.json", dict(seal=pin, results=results, control=CONTROL, release=False,
                                  status="BLOCKED"))


def validate(folder, plan, case):
    doc = read(folder/"seal.json")
    metrics = read(folder/"metrics.json")
    mark = digest(folder/"seal.json")
    require(case in CASES and not folder.is_symlink() and doc["case"] == list(case)
            and doc["source"] == plan["inputs"][joint.case_name(case)]["seal"]
            and doc["policy"] == plan["policy"] and doc["policy"]["parent"] == T29
            and doc["policy"]["parentMetrics"] == SCORES and doc["policy"]["modes"] == list(MODES)
            and list(doc["files"]) == list(metrics["results"]) == plan["keys"]
            and metrics["seal"] == mark and metrics["control"] == CONTROL
            and metrics["status"] == "BLOCKED" and metrics["release"] is False,
            "Sai giao thức S07")
    for key, sha in doc["files"].items():
        path = folder/(key+".zlib")
        require(not path.is_symlink() and digest(path) == sha and
                tuple(metrics["results"][key]) == MODES, "Dữ liệu lô đã thay đổi")
    return mark, digest(folder/"metrics.json")


def completed(root, plan):
    done = {}
    for path in root.glob("*/done.json"):
        row = read(path)
        case = tuple(row["case"])
        require(not path.is_symlink() and case not in done and row["exit"] == 0
                and validate(path.parent, plan, case) == (row["seal"],row["metrics"]),
                "Lô không hợp lệ")
        done[case] = row
    require(not done or joint.ZERO in done, "Thiếu lô đối chứng")
    return done


def sweep(args):
    limit = datetime.fromisoformat(args.until)
    require(limit.tzinfo is not None, "Cần ghi rõ múi giờ")
    def remaining():
        return (limit-datetime.now(timezone.utc)).total_seconds()
    env = dict(os.environ, SMARTSTORE_MMPTRACK_ROOT=str(args.data.resolve()), CUDA_VISIBLE_DEVICES="-1",
               OMP_NUM_THREADS="1", OPENBLAS_NUM_THREADS="1", MKL_NUM_THREADS="1", PYTHONIOENCODING="utf-8")
    cmd = [str(args.python.resolve()), "-X","utf8","-B","-m","scripts.g04_history_stress"]
    def invoke(*params, **kwargs):
        return subprocess.run(cmd+list(map(str,params)), cwd=ROOT, env=env, check=True,
                              timeout=min(600,max(.1,remaining()-10)), **kwargs)
    inputs, hashes, keys = joint.sources(args.source,args.control)
    plan = dict(inputs=hashes, keys=keys, policy=json.loads(invoke("policy",stdout=subprocess.PIPE).stdout))
    folder = args.out.resolve()
    if args.resume:
        require(read(folder/"plan.json") == plan, "Khác lịch hoặc mã thực nghiệm")
    else:
        folder.mkdir(parents=True,exist_ok=False)
        save(folder/"plan.json",plan)
    done = completed(folder,plan)
    for case in CASES:
        if case in done:
            continue
        if remaining() < 210 or (folder/"STOP").exists() or shutil.disk_usage(folder).free < 3*2**30:
            break
        name = joint.case_name(case)
        source = inputs[case].resolve()
        out = folder/(name+"-"+uuid.uuid4().hex[:10])
        require(digest(source/"metrics.json") == hashes[name]["metrics"], "Sai nguồn so sánh")
        start = datetime.now(timezone.utc).isoformat()
        begin = monotonic()
        params = [args.parent.resolve(), source, out, hashes[name]["seal"], *case]
        print(start,out.name,flush=True)
        with out.with_suffix(".log").open("xb") as log:
            invoke("predict",*params,stdout=log,stderr=subprocess.STDOUT)
            invoke("score",*params,digest(out/"seal.json"),stdout=log,stderr=subprocess.STDOUT)
        seal, metrics = validate(out,plan,case)
        row = dict(start=start,seconds=monotonic()-begin,exit=0,case=list(case),seal=seal,metrics=metrics)
        save(out/"done.json",row)
        done[case] = row
        print(len(done),name,round(row["seconds"],2),flush=True)
    require(done == completed(folder,plan), "Lô đã thay đổi")
    save(folder/("summary-"+uuid.uuid4().hex[:10]+".json"),
         dict(completed=len(done),planned=len(CASES),release=False))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="action",required=True)
    sub.add_parser("policy")
    for action in ("predict","score"):
        cmd = sub.add_parser(action)
        for field in ("parent","source","out"):
            cmd.add_argument(field,type=Path)
        cmd.add_argument("source_pin")
        cmd.add_argument("kind")
        cmd.add_argument("mm",type=int)
        cmd.add_argument("seed",type=int)
        if action == "score":
            cmd.add_argument("pin")
    cmd = sub.add_parser("sweep")
    for field in ("out","parent","source","control","python","data"):
        cmd.add_argument("--"+field,type=Path,required=True)
    cmd.add_argument("--resume",action="store_true")
    cmd.add_argument("--until",required=True)
    args = parser.parse_args()
    if args.action == "sweep":
        return sweep(args)
    sys.path[:0] = [str(ROOT/".tools"/s) for s in ("ss-cu121","ss-box-test")]
    if args.action == "policy":
        print(json.dumps(policy(),allow_nan=False))
        return
    case = (args.kind,args.mm,args.seed)
    require(case in CASES,"Sai lịch")
    params = (args.parent,args.source,case,args.out,args.source_pin)
    if args.action == "predict":
        predict(*params)
    else:
        score(*params,args.pin)


if __name__ == "__main__":
    main()
