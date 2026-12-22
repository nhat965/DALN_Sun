"""Q01. Xuất bảng từ các phép đo niêm phong, kiểm lại toàn bộ dấu băm trước và sau khi đọc."""
import argparse
from collections import defaultdict
import csv
from pathlib import Path
from math import isclose, isfinite
import re

from . import catalog, runtime, gate, exact_phases, pairing_seal

SESSIONS = ("retail0-a", gate.R0, gate.R1, gate.R3)
ARMS = ("core", "duel", "id5_gap", "T50", "C05", "C06")
NAMES = ("EXPERIMENT_RESULTS", "PER_TRAJECTORY_RESULTS", "PER_CAMERA_RESULTS", "QUALITY_GATE")
PAIRED_MODES = ("K15", "K16R", "K17R", "K18", "K20")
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


def expected_files(run, files, arm=None):
    required = {"prediction", "evidence", "counts"}
    if run in PAIRED_MODES:
        gate.require(arm and arm.endswith(("_live","_offline")), "Thiếu phạm vi phát lại")
        if run in ("K16R", "K17R") and arm.endswith("_live"):
            required.add("position")
        if arm.endswith("_live"):
            if run in ("K18", "K20"):
                required.add("exchange")
            required.add("audit")
            gate.require(set(files.get("audit",{}))=={"decisions"}, "Thiếu nhật ký trực tuyến")
        else:
            required.update({"decisions","segments","transitions"})
    if run == "K19":
        required.update({"transitions","paths"})
    if run in ("G02R", "K01R"):
        required.add("audit")
        gate.require(set(files.get("audit", {})) == ({"decisions", "stitch"} if run == "G02R" else {"decisions"}),
                     "Thiếu quyết định")
    if run.startswith(("K05R", "K08-")) or run in ("K06", "K07", "K09"):
        required.add("edits")
        if not run.startswith("K05R"):
            required.add("decisions")
    if run in ("K09", "K13", "K14", "K14R"):
        required.add("transitions")
    if run == "K12":
        required.add("crossing")
    if run in ("K13", "K14", "K14R"):
        required.add("segments")
    if run in ("K10", "K11"):
        required.add("recoveries")
    gate.require(set(files) == required, "Thiếu hoặc thừa tệp "+run)


def verify_files(root, run, key, arm, files):
    gate.require(re.fullmatch("[A-Za-z0-9_]+", arm) and key in gate.REFERENCES and run in catalog.DRIVERS,
                 "Tên nhánh, phiên hoặc lần chạy sai")
    expected_files(run, files, arm)
    paths = {".json": files["prediction"], ".jsonl.gz": files["evidence"]}
    if "audit" in files:
        base = arm.split("_")[0] if run == "G02R" else arm
        for k, v in files["audit"].items():
            gate.require(k in ("decisions", "stitch"), "Tên log sai")
            suffix = "-stitch.json" if k == "stitch" else "-decisions.jsonl.gz"
            gate.require(runtime.pin(root/run/key/(base+suffix)) == v, "Sai log quyết định")
    if "exchange" in files:
        paths["-exchange.jsonl.gz"] = files["exchange"]
    if "position" in files:
        paths["-position.jsonl.gz"] = files["position"]
    if "edits" in files:
        paths["-bridges.json" if run.startswith("K05R") else "-changes.json"] = files["edits"]
    for kind in ("transitions", "recoveries", "crossing", "segments", "paths"):
        if kind in files:
            paths["-"+kind+".json"] = files[kind]
    if "decisions" in files:
        paths["-choices.json" if run == "K06" else "-moves.json"] = files["decisions"]
    for suffix, sha in paths.items():
        gate.require(runtime.pin(root/run/key/(arm+suffix)) == sha, "Sai tệp "+run+"/"+key+"/"+arm+suffix)


def verify_sources(a01):
    sources = runtime.verify(a01/"seal.json", catalog.A01)["index"]
    gate.require(sources.keys() == gate.REFERENCES.keys(), "Sai phiên A01")
    for key, detail in sources.items():
        for path, label in (("source.jsonl.gz", "trace"), ("duel.json", "duel"), ("events.json", "events")):
            gate.require(runtime.pin(a01/key/path) == detail[label], "Thiếu nguồn A01 "+key+"/"+path)
    return sources


def verify_stages(item, baseline, changed):
    from . import factorial, stage_run
    gate.require(set(item["stages"]) == set(item["activity"]) == set(factorial.stages.ROUTES),
                 "Thiếu một ô thí nghiệm")
    for values in item["stages"].values():
        gate.require(all(isinstance(pin,str) and re.fullmatch("[a-f0-9]{64}",pin)
                         for pin in values.values()),"Sai định dạng băm trung gian")
    stage_run.compare_arms(item["files"],item["stages"])
    stage_run.validate_activity(item["files"],item["activity"],changed)
    for name in ("control","views"):
        factorial.check_control(name,item["files"],baseline["files"])


def verify_design(trial):
    from . import factorial
    cfg = trial["config"]
    gate.require(cfg.get("pilot") is False,"Không chấm lần chạy thử")
    modes = ["control","views"]+sorted(set(cfg["routes"])-{"control","views"})
    factorial.require_design(list(trial["index"]),modes)
    gate.require(cfg==dict(factorial.config(modes),pilot=False),"Thay thiết kế 2³ đã đăng ký")


def verify_assets(root, name, key, item):
    for kind, path, mandatory in (("checks", "checks.json", name == "K11"),
                                  ("scores", "scores.jsonl.gz", name == "K03R")):
        gate.require((kind in item) == mandatory, "Danh mục tệp thiếu hoặc thừa "+kind)
        if mandatory:
            gate.require(runtime.pin(root/name/key/path) == item[kind], "Sai tệp "+path)
    if name == "K15":
        pin = "9dd5e3e0f58c83168d1f30d1bef28fd9862f411c64553542a189a8b2f92128c6"
        base = runtime.verify(root/"P01/seal.json",pin)
        origin = base["index"][key]
        gate.require(item["alternatives"]==origin["alternatives"]==runtime.pin(root/"P01"/key/"alternatives.jsonl.gz")
                     and item["meta"]==origin["meta"] and item["input"]==origin["input"],"Sai hồ sơ tọa độ")
    if name in ("K16R", "K17R"):
        from . import segment_input as io, segment_replay as replay
        source = runtime.verify(root/"P02/seal.json", io.P02)["index"][key]
        training = io.edge_model.fold(key)
        gate.require(item["linked"] == source["linked"] == runtime.pin(root/"P02"/key/"linked.jsonl.gz")
                     and item["input"] == source["input"] and item["meta"] == source["meta"]
                     and item["fit"] == replay.FIT[training], "Đổi liên kết hoặc nguồn hệ số")
        for train, path in replay.LOCATIONS.items():
            for suffix in ("", "-repeat"):
                fit = runtime.verify(root/(path+suffix)/"fit.json", replay.FIT[train])
                gate.require(fit["train"] == train and fit["recording"] == io.edge_model.recording(train)
                             and fit["trainer"] == replay.TRAINER and fit["config"] == io.config(),
                             "Hệ số sai phiên hoặc mã")
        gate.require(io.edge_model.recording(training) != io.edge_model.recording(key), "Fit trùng phiên")
        if name == "K17R":
            from . import factorial
            reference = runtime.verify(root/"K16R/seal.json",factorial.PARENT)["index"][key]
            gate.require(all(item[k] == reference[k] for k in ("meta","input","fit","linked")),
                         "Khác gốc K16R")
            verify_stages(item,reference,source["flags"][factorial.projection.SWAP])
    if name in PAIRED_MODES:
        for arm,v in item["files"].items():
            if arm.endswith("_offline"):
                live = item["files"][arm.removesuffix("_offline")+"_live"]
                gate.require(v["evidence"]==live["evidence"] and all(
                    v["counts"][k]==live["counts"][k] for k in ("kept","observations","changedXY")),
                    "Sai cặp nhánh phát lại")
    for arm, parts in item["files"].items():
        verify_files(root, name, key, arm, parts)


def verified_speed(values, n, fps, locked_at):
    gate.require(isfinite(fps) and fps > 0 and values["n"] == n and n > 0
                 and values["minimum"] <= 1000/fps <= values["maximum"], "FPS sai miền")
    if locked_at != "seal" or "totalMs" not in values:
        return None
    total = values["totalMs"]
    gate.require(isfinite(total) and total > 0 and isclose(fps, 1000*n/total, rel_tol=1e-9), "FPS sai tổng")
    return 1000*n/total


def latency(name, arm, info, n, cfg, locked_at):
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
        elif name in PAIRED_MODES:
            unit = info["modes"][arm]
            gate.require(online==arm.endswith("_live") and online!=m["wholeSession"],"Sai chế độ phát lại")
            if name == "K20":
                gate.require(cfg["timingScope"] == "shared_feature_time_once_per_arm_without_io"
                             and 0 < info["liveBatchWithReadAudit"] <= info["allModesWallSeconds"]
                             and isfinite(info["allModesWallSeconds"]), "Sai phạm vi đo K20")
            if online:
                p,scope = unit["compute"],"từ quan sát"
                data.update(fpsCompute=unit["fpsCompute"])
            else:
                secs,scope = unit["total"],"sau phiên, gồm G04 và liên kết lại, ngoài luồng nhân quả"
                gate.require(all(isfinite(unit[k]) and unit[k]>=0 for k in ("peer","lifted","arbitration"))
                             and isclose(secs,unit["peer"]+unit["lifted"]+unit["arbitration"]),
                             "Sai tổng sau phiên")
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
            if name in ("K10", "K11") and arm != "control":
                scope = "phục hồi sau phiên"
            secs = info.get("elapsed", info)[arm]
            if name == "K19":
                scope = "phủ đường toàn phiên sau K14R, gồm dựng đồ thị"
                gate.require(not online and isfinite(secs) and secs>=0, "Sai thời gian K19")
            if name == "K12":
                scope = "xét giao cắt sau phiên, gồm lập ứng viên"
            if name in ("K14", "K14R"):
                scope = "kiểm và gán trên đề xuất K12 đã lưu"
            if arm == "control" or (name == "K13" and arm == "owner"):
                secs, scope = None, "đọc lại đối chứng"
    if p is not None:
        gate.require(0 <= p["p50"] <= p["p95"] <= p["maximum"] and p["n"] == n, "Sai mẫu thời gian")
        data.update(p50Ms=p["p50"], p95Ms=p["p95"])
    data.update(scope=scope, seconds=secs, mode="nhân quả" if online else "ngoại tuyến")
    fps = None
    if "fpsCompute" in data:
        value = verified_speed(p, n, data["fpsCompute"], locked_at)
        if scope == "từ quan sát":
            fps = value
    if name == "K20" and online:
        data["scope"] = "từ quan sát, tính một lần phần trích chung cần cho nhánh, ngoài đọc ghi"
    data.update(timingLock=locked_at, speedVerified=fps is not None)
    return data, online, fps


def window_summary(v):
    return dict(phaseWorse=v["anyWorse"], commonStarts=v["common"], newStarts=v["newStarts"],
                lostStarts=v["lostStarts"], deltaOther150=v["assessed"]["other"]["total"],
                deltaMissing150=v["assessed"]["missing"]["total"],
                **{"gap_"+k: v["recovery"].get(k, 0) for k in REJOIN})


def add(tables, key, arm, trial, src, ref, prediction, phase=None, timing=None, control=None, proof=None):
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
        gate.require(proof is not None, "Chưa dựng lại giao mốc")
        phase_summary = window_summary(phase) | dict(commonSHA=proof.intersection)
        if benchmark:
            gate.control_integrity(phase, control, ref["metrics"], proof=proof)
            effect = gate.influence(trial, ref)
        else:
            failures, effect = gate.assess(key, trial, ref, phase, reference_phases=control, proof=proof,
                                           online=online, fps=fps)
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


def prepare(root, a01, book, previous):
    from . import references, score, phase_seal
    score.audit.driver.engine.torch.set_num_threads(1)
    gate.require(score.settings() == catalog.verify(root, book["runs"]["B01"]["metrics"])["config"]["metric"],
                 "Sai bộ ghép sàn")
    audits = {}
    tables = tuple([] for _ in NAMES)
    group = book["runs"]
    sources = verify_sources(a01)
    base = group["B01"]
    suite = catalog.verify(root, base["metrics"])["results"]
    phases = catalog.verify(root, base["phases"][0])["results"]
    gate.require(set(suite) == set(SESSIONS) and phases.keys() == gate.REFERENCES.keys(), "Sai nguồn B01")
    for s in SESSIONS:
        required = {"core"} if s == "retail0-a" else {"duel"} if s == gate.R3 else set(ARMS[1:])
        gate.require(set(suite[s]) == required, "Sai đối chứng B01")
        ref = suite[s].get(gate.REFERENCES.get(s))
        full = phases[s]["results"][gate.REFERENCES[s]] if s in phases else None
        if full is not None:
            known = {name:(rows,pin) for name,rows,pin,_ in references.controls(a01.parent, previous, s, sources[s])}
            gate.require(set(known) == required and all(pin == suite[s][k]["prediction"]
                         for k,(_,pin) in known.items()), "Sai tệp đối chứng")
            audits[s] = phase_seal.Certified(s, score.metric.cohort(s), *known[gate.REFERENCES[s]],verify_xy=True)
        for arm in (a for a in ARMS if a in suite[s]):
            r = suite[s][arm]
            phase = phases[s]["results"][arm] if s in phases else None
            proof = None
            if full is not None:
                phase, proof = audits[s].check(*known[arm], phase)
            add(tables, s, arm, r, stamp("B01", base), ref, r["prediction"], phase, control=full, proof=proof)
    for name in catalog.DRIVERS:
        if name == "B01" or name not in group:
            continue
        data = group[name]
        audit = catalog.verify(root, data["metrics"])["results"]
        proof = catalog.verify(root, data["seal"])
        cfg = proof["config"]
        if name=="K17R":
            verify_design(proof)
        if name=="K19":
            from . import path_replay
            gate.require(cfg==path_replay.config(),"Sai thiết kế đường K19")
            path_replay.run(a01,root/name,root,check=data["seal"]["sha"])
        if name=="K20":
            from . import context_replay
            context_replay.check(a01,root,root/name,proof)
        if name=="K18":
            from . import exchange_checks
            exchange_checks.check(a01,root,root/name,proof)
        timing = catalog.verify(root, data["timing"])
        ws = [catalog.verify(root, t)["results"] for t in data["phases"]]
        gate.require(audit.keys() == proof["index"].keys() == gate.REFERENCES.keys(), "Thiếu phiên")
        for s in SESSIONS[1:]:
            item = proof["index"][s]
            meta = item["meta"]
            ref = suite[s][gate.REFERENCES[s]]
            gate.require(item["input"] == sources[s]["trace"] and sources[s]["meta"] == meta
                         and not meta["physicalSyncVerified"] and meta["fps"] == 15, "Khác đầu vào A01")
            verify_assets(root, name, s, item)
            gate.require(audit[s].keys() == item["files"].keys() == cfg["modes"].keys(), "Thiếu nhánh")
            for arm, parts in item["files"].items():
                report = audit[s][arm]
                gate.require(parts["counts"]["kept"] == report["association"]["after"]["sourceKept"],
                             "Sai số quan sát")
                phase = ws[data["modes"][arm]][s]
                people = [{k: v for k, v in p.items() if k not in ("idtp", "idRecall", "longestRun", "matchedRecall")}
                          for p in ref["trajectories"]]
                gate.require(phase["origin"] == gate.REFERENCES[s]
                             and phase["summary"] == dict(metrics=ref["metrics"], trajectories=people)
                             and phase["reference"] == phases[s]["results"][gate.REFERENCES[s]],
                             "Khác đối chứng pha")
                sample = phase["results"][arm]
                gate.require(sample["common"]+sample["lostStarts"] == phase["reference"]["common"],
                             "Không khớp mốc khởi đầu của đối chứng")
                time = latency(name, arm, timing["results"][s], meta["stop"]-meta["start"], cfg,
                               data["timing"]["lockedAt"])
                src = dict(**stamp(name, data), peakProcessBytes=timing["peakBytes"])
                rows = runtime.verify(root/name/s/(arm+".json"), parts["prediction"])
                sample, audit_proof = audits[s].check(rows, parts["prediction"], sample)
                add(tables, s, arm, report, src, ref, parts["prediction"], sample, time, phase["reference"], audit_proof)
        print(name, "cửa sổ trùng", flush=True)
    gate.require(score.settings() == catalog.verify(root, base["metrics"])["config"]["metric"], "Đổi bộ ghép sàn")
    return tables,{k:dict(sorted(a.audit.mappings.items())) for k,a in audits.items()}


def write_csv(out, rows):
    fields = list(dict.fromkeys(k for row in rows for k in row))
    with out.open("x", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=fields, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    return runtime.pin(out)


def summary(gates):
    failed = defaultdict(list)
    sessions = defaultdict(set)
    for g in gates:
        if g["run"] != "B01":
            variant = g["run"]+"/"+g["arm"]
            gate.require(g["session"] not in sessions[variant], "Lặp phiên trong tổng kết")
            sessions[variant].add(g["session"])
            failure = failed[variant]
            if g["failures"]:
                failure.append(g["session"])
    gate.require(failed and all(x == gate.REFERENCES.keys() for x in sessions.values()), "Thiếu phiên kết luận")
    return {pair: dict(sessionsRejected=v, status="REJECT" if v else gate.DECISION) for pair, v in failed.items()}


def run(root, a01, catalog_path, pin, out, previous):
    book = runtime.verify(catalog_path, pin)
    names = [n for n in book["runs"] if n != "B01"]
    gate.require(catalog.freeze(root, names) == book, "Khác danh mục trước chấm")
    tables,mappings = prepare(root, a01, book, previous)
    gate.require(catalog.freeze(root, names) == book, "Khác danh mục sau chấm")
    verify_sources(a01)
    for name in names:
        for key, item in catalog.verify(root, book["runs"][name]["seal"])["index"].items():
            verify_assets(root, name, key, item)
    decision = summary(tables[-1])
    out.mkdir(exist_ok=False)
    data = {}
    for k, rows in zip(NAMES, tables, strict=True):
        digest = write_csv(out/(k+".csv"), rows)
        data[k] = dict(rows=len(rows), sha=digest)
        print(k, len(rows), digest)
    print("Đủ số liệu bước sàng lọc", [n for n, v in decision.items() if not v["sessionsRejected"]])
    from . import phase_seal
    print(runtime.write(out/"CHECKS.json", dict(catalog=pin, tables=data, decisions=decision, release=False,
                                                 maskOrigin="fresh_sweep_v3", historicalMaskVerified=False,
                                                 pairings=mappings,historicalPairingsVerified=False,
                                                 researchChampion=None, gate=gate.DECISION,
                                                 code={m.__name__: runtime.pin(Path(m.__file__))
                                                       for m in (gate, catalog, runtime, exact_phases, phase_seal, pairing_seal)},
                                                 driver=runtime.pin(Path(__file__)))))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for arg in ("root", "a01", "catalog_path", "pin", "out"):
        p.add_argument(arg, type=str if arg == "pin" else Path)
    p.add_argument("--previous", type=Path, required=True)
    run(**vars(p.parse_args()))
