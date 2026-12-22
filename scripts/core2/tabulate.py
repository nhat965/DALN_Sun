"""Q01. Xuất bảng từ các phép đo niêm phong, kiểm lại toàn bộ dấu băm trước và sau khi đọc."""
import argparse
from collections import defaultdict
import csv
from pathlib import Path
import re

from . import catalog, runtime, gate

SESSIONS = ("retail0-a", gate.R0, gate.R1, gate.R3)
ARMS = ("core", "duel", "id5_gap", "T50", "C05", "C06")
NAMES = ("EXPERIMENT_RESULTS", "PER_TRAJECTORY_RESULTS", "PER_CAMERA_RESULTS", "QUALITY_GATE")
ASSOC = ("tp", "fp", "fn", "precision", "recall", "splitRate", "mixedRate", "sourceKept", "sourceTotal",
         "knownKept", "knownTotal", "votedRetention", "retention", "badRemoved", "newBad",
         "rejectionPrecision", "rejectionRecall", "intactSeparationPrecision", "intactSeparationRecall")
COLUMNS = ("idf1", "idtp", "tp", "fp", "fn", "switches", "changesAfterGap", "fragments", "issued",
           "other", "missing", "same", "unpaired", "unknown", "known_other", "known_missing", "known_same",
           "known_unpaired", "started", "complete", "mae", "p95", "strictMixed", "twoVotes", "mixedIDs",
           "duplicateTicks", "strictFlips")
TRACK = ("trajectory", "referenceTicks", "matches", "idtp", "idRecall", "longestRun", "switches",
         "changesAfterGap", "starts", "unknown", "other", "missing", "known_other", "known_missing",
         "known_same", "known_unpaired", "mae", "ids")
EXTRA = ("reference", "predicted", "precision", "recall", "countMAE", "countBias")
REJOIN = ("same", "other", "unknown", "sameVoteConflict", "otherVoteConflict", "unknownVoteConflict",
          "sameAfter", "changedAfter")


def verify_files(root, run, key, arm, files):
    gate.require(re.fullmatch("[A-Za-z0-9_]+", arm) and key in gate.REFERENCES and run in catalog.DRIVERS,
                 "Tên nhánh, phiên hoặc lần chạy sai")
    paths = {".json": files["prediction"], ".jsonl.gz": files["evidence"]}
    if "audit" in files:
        base = arm.split("_")[0] if run == "G02R" else arm
        for k, v in files["audit"].items():
            gate.require(k in ("decisions", "stitch"), "Tên log sai")
            suffix = "-stitch.json" if k == "stitch" else "-decisions.jsonl.gz"
            gate.require(runtime.pin(root/run/key/(base+suffix)) == v, "Sai log quyết định")
    if "edits" in files:
        paths["-bridges.json" if run.startswith("K05R") else "-changes.json"] = files["edits"]
    for kind in ("transitions", "recoveries"):
        if kind in files:
            paths["-"+kind+".json"] = files[kind]
    if "decisions" in files:
        paths["-choices.json" if run == "K06" else "-moves.json"] = files["decisions"]
    for suffix, sha in paths.items():
        gate.require(runtime.pin(root/run/key/(arm+suffix)) == sha, "Sai tệp "+run+"/"+key+"/"+arm+suffix)


def latency(name, arm, info, n, cfg):
    """Không cộng các thời lượng có phạm vi khác nhau, không suy tốc độ từ trung vị."""
    data, p, secs = {}, None, None
    if name in ("G01R", "G03"):
        online = arm not in ("rival", "witness", "buffer")
        data["duelSeconds"] = info["duelSeconds"][arm]
        p, scope = info["groupMs"][arm], "gom nhóm"
    else:
        m = cfg["modes"][arm]
        online = m["online"] and not m.get("upstreamLookahead")
        if name == "G02R":
            unit = info[m["parent"]]
            p, scope = unit["managerMs"], "gán mã"
            if not online:
                step = {"refined": "refine", "smooth": "smooth", "stitch": "stitch"}[m["output"]]
                secs = unit[step]
                scope = "gán mã, giây bổ sung cho "+step
        elif name == "K01R":
            unit = info["modes"][arm]
            p, scope = unit["compute"], "từ quan sát"
            data.update(fpsCompute=unit["fpsCompute"], fpsReplay=unit["fpsReplay"])
        elif name in ("K03R", "K04R-b"):
            unit = info["modes"][arm]
            p = unit["pipeline"]
            scope = "điểm cạnh đã lưu" if info.get("edgeModelCached") else "từ quan sát"
            data.update(fpsCompute=unit["fpsCompute"])
        else:
            scope = "đọc lại đối chứng" if arm == "control" else "đổi mã sau phiên"
            if name == "K10" and arm != "control":
                scope = "phục hồi sau phiên"
            secs = info.get("elapsed", info)[arm]
            if arm == "control":
                secs = None
    if p is not None:
        gate.require(0 <= p["p50"] <= p["p95"] <= p["maximum"] and p["n"] == n, "Sai mẫu thời gian")
        data.update(p50Ms=p["p50"], p95Ms=p["p95"])
    data.update(scope=scope, seconds=secs, mode="nhân quả" if online else "ngoại tuyến")
    return data, online, data.get("fpsCompute") if scope == "từ quan sát" else None


def window_summary(v):
    return dict(phaseWorse=v["anyWorse"], commonStarts=v["common"], newStarts=v["newStarts"],
                lostStarts=v["lostStarts"], deltaOther150=v["assessed"]["other"]["total"],
                deltaMissing150=v["assessed"]["missing"]["total"],
                **{"gap_"+k: v["recovery"].get(k, 0) for k in REJOIN})


def add(tables, key, arm, trial, src, ref, prediction, phase=None, timing=None):
    table, people, cameras, gates = tables
    benchmark = src["run"] == "B01"
    r0a = key == "retail0-a"
    gate.consistent(trial, association=not r0a)
    m, ext = trial["metrics"], trial["extra"]
    time, online, fps = timing or (dict(mode="đối chứng"), False, None)
    a = trial.get("association", {}).get("after", {})
    refname = gate.REFERENCES.get(key)
    stable = dict(run=src["run"], arm=arm, session=key, origin=refname)
    effect, failures = {}, []
    phase_summary = {}
    if not r0a:
        gate.phase_integrity(phase, m, ref["metrics"])
        phase_summary = window_summary(phase)
        if benchmark:
            effect = gate.influence(trial, ref)
        else:
            failures, effect = gate.assess(key, trial, ref, phase, online=online, fps=fps)
    flags = "|".join(failures)
    state = "ĐỐI CHỨNG" if benchmark else "LOẠI" if failures else "CHƯA ĐỦ XÁC NHẬN"
    row = dict(**stable, **time, **{k: m.get(k) for k in COLUMNS},
               **{k: ext[k] for k in EXTRA}, **{"d16_"+k: a.get(k) for k in ASSOC}, **phase_summary,
               **{k: v for k, v in src.items() if k != "run"}, prediction=prediction, decision=state)
    row["spatialIDF1"] = row.pop("idf1")
    table.append(row)
    for person in trial["trajectories"]:
        name = person["trajectory"]
        people.append(dict(**stable, **{k: person.get(k, None if k == "mae" else 0) for k in TRACK},
                           **{("deltaIDTP" if k == "idtp" else k): v for k, v in effect.get(name, {}).items()}))
    for cam, values in a.get("cameras", {}).items():
        cameras.append(dict(**stable, camera=cam, **values, retained=values["kept"]/values["projected"],
                            retainedVoted=values["keptVoted"]/values["voted"] if values["voted"] else None))
    gates.append(dict(**stable, failures=flags, **phase_summary, decision=state, release=False,
                      independent=False, newIDTP=sum(v["idtp"] > 0 for v in effect.values()) if effect else None,
                      fewerSwitches=sum(v["saved"] > 0 for v in effect.values()) if effect else None,
                      minSwitchesSavedWithoutOne=min((v["remaining"] for v in effect.values()), default=None),
                      minDeltaIDTPWithoutOne=min((v["remainingIDTP"] for v in effect.values()), default=None)))


def stamp(name, data):
    item = data.get("seal", data["metrics"])
    return dict(run=name, runStartedAt=item["start"], driverCommit=data["driver"]["commit"],
                seal=item["sha"], metricsSHA=data["metrics"]["sha"])


def prepare(root, a01, book):
    tables = tuple([] for _ in NAMES)
    group = book["runs"]
    sources = runtime.verify(a01/"seal.json", catalog.A01)["index"]
    base = group["B01"]
    suite = catalog.verify(root, base["metrics"])["results"]
    phases = catalog.verify(root, base["phases"][0])["results"]
    gate.require(set(suite) == set(SESSIONS), "Sai nguồn B01")
    for s in SESSIONS:
        ref = suite[s].get(gate.REFERENCES.get(s))
        for arm in (a for a in ARMS if a in suite[s]):
            r = suite[s][arm]
            phase = phases[s]["results"][arm] if s in phases else None
            add(tables, s, arm, r, stamp("B01", base), ref, r["prediction"], phase)
    for name in catalog.DRIVERS:
        if name == "B01" or name not in group:
            continue
        data = group[name]
        audit = catalog.verify(root, data["metrics"])["results"]
        proof = catalog.verify(root, data["seal"])
        cfg = proof["config"]
        timing = catalog.verify(root, data["timing"])
        ws = [catalog.verify(root, t)["results"] for t in data["phases"]]
        gate.require(audit.keys() == proof["index"].keys() == gate.REFERENCES.keys(), "Thiếu phiên")
        for s in SESSIONS[1:]:
            item = proof["index"][s]
            meta = item["meta"]
            ref = suite[s][gate.REFERENCES[s]]
            gate.require(item["input"] == sources[s]["trace"] and sources[s]["meta"] == meta
                         and not meta["physicalSyncVerified"] and meta["fps"] == 15, "Khác đầu vào A01")
            if "scores" in item:
                gate.require(runtime.pin(root/name/s/"scores.jsonl.gz") == item["scores"], "Sai điểm cạnh")
            gate.require(audit[s].keys() == item["files"].keys() == cfg["modes"].keys(), "Thiếu nhánh")
            for arm, parts in item["files"].items():
                verify_files(root, name, s, arm, parts)
                report = audit[s][arm]
                gate.require(parts["counts"]["kept"] == report["association"]["after"]["sourceKept"],
                             "Sai số quan sát")
                phase = ws[data["modes"][arm]][s]
                gate.require(phase["origin"] == gate.REFERENCES[s] and phase["summary"]["metrics"] == ref["metrics"]
                             and phase["reference"] == phases[s]["results"][gate.REFERENCES[s]],
                             "Khác đối chứng pha")
                sample = phase["results"][arm]
                gate.require(sample["common"]+sample["lostStarts"] == phase["reference"]["common"],
                             "Không khớp mốc khởi đầu của đối chứng")
                time = latency(name, arm, timing["results"][s], meta["stop"]-meta["start"], cfg)
                src = dict(**stamp(name, data), peakProcessBytes=timing["peakBytes"])
                add(tables, s, arm, report, src, ref, parts["prediction"], sample, time)
    return tables


def write_csv(out, rows):
    fields = list(dict.fromkeys(k for row in rows for k in row))
    with out.open("x", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=fields, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    return runtime.pin(out)


def summary(gates):
    failed = defaultdict(list)
    for g in gates:
        if g["run"] != "B01":
            failure = failed[g["run"]+"/"+g["arm"]]
            if g["failures"]:
                failure.append(g["session"])
    return {pair: dict(sessionsRejected=v, status="REJECT" if v else gate.DECISION) for pair, v in failed.items()}


def run(root, a01, catalog_path, pin, out):
    book = runtime.verify(catalog_path, pin)
    names = [n for n in book["runs"] if n != "B01"]
    gate.require(catalog.freeze(root, names) == book, "Khác danh mục trước chấm")
    tables = prepare(root, a01, book)
    gate.require(catalog.freeze(root, names) == book, "Khác danh mục sau chấm")
    decision = summary(tables[-1])
    out.mkdir(exist_ok=False)
    data = {}
    for k, rows in zip(NAMES, tables, strict=True):
        digest = write_csv(out/(k+".csv"), rows)
        data[k] = dict(rows=len(rows), sha=digest)
        print(k, len(rows), digest)
    print("Đủ số liệu bước sàng lọc", [n for n, v in decision.items() if not v["sessionsRejected"]])
    print(runtime.write(out/"CHECKS.json", dict(catalog=pin, tables=data, decisions=decision, release=False,
                                                 researchChampion=None, gate=gate.DECISION,
                                                 code={m.__name__: runtime.pin(Path(m.__file__))
                                                       for m in (gate, catalog, runtime)},
                                                 driver=runtime.pin(Path(__file__)))))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for arg in ("root", "a01", "catalog_path", "pin", "out"):
        p.add_argument(arg, type=str if arg == "pin" else Path)
    run(**vars(p.parse_args()))
