"""Q01. Khóa đóng gói bằng chứng sau chấm, từ biên bản chạy gốc không ghi đè."""
import argparse
from datetime import datetime
import hashlib
import json
from pathlib import Path
import re
import subprocess

from . import gate, runtime

DRIVERS = {
    "B01": ("03f53b5", "references"),
    "G01R": ("6a4a802", "benchmark"),
    "G02R": ("9f67aa6", "manager"),
    "G03": ("7fe5ede", "benchmark"),
    "K01R": ("22c94dd", "stream"),
    "K02": ("5b34c4a", "trajectory"),
    "K03R": ("bed0a2e", "edge_replay"),
    "K04R-b": ("bed0a2e", "signed"),
    **{"K05R-"+k: ("bed0a2e", "intervals") for k in "abc"},
    "K06": ("e0c583f", "rank_replay"),
    "K07": ("a8323b4", "lifted"),
    "K09": ("23028c0", "lifted"),
    "K10": ("46c9372", "rescue"),
    "K11": ("d02a1d1", "corroborate"),
    "K12": ("538168c", "crossing"),
    "K13": ("6f639cb", "ownership"),
    "K14": ("781c174", "guarded"),
    "K14R": ("be60ab2", "guarded"),
    "K15": ("0f21f0e", "chain"),
    "K16R": ("e4589a5", "segment_replay"),
    "K17R": ("e37696c", "factorial"),
    "K18": ("0d65b05", "exchange_replay"),
    "K19": ("165895c", "path_replay"),
    "K20": ("755bbe7", "context_replay"),
    **{"K08-"+k: ("5954b9d", "cross_partition") for k in ("original", "split", "time", "rivals", "signed")},
}
A01 = "52db851d5d2ed1e44c4e75c727345082c489564c63436c2ef875d245d2cdbf07"
B01 = "ca10ea8cdf67db667448ad65d5be7e56b56421088ebed68145b0368b8489fd2f"
SCORE = "5406ac4b29fc0d1d5ab4deeb00b565b04acbde9bc851440355585714513e9080"


REGISTRY = Path(__file__).with_name("registry.json")
REGISTRY_SHA = "0c038afa29f5adccf1dd3c711383b5ee39d3031efed7074d5279c7b599bae80c"
B03 = "deb90096b460e312918854d23bb6ae3d5a18d5ebfc8c3b264cd33301be8d1a11"


def registry():
    result = runtime.verify(REGISTRY, REGISTRY_SHA)
    gate.require(set(result) == set(DRIVERS)-{"B01"}, "Thiếu cấu hình cần ghim")
    return result


def validate_run(name, proof, trial, timing, entries):
    # SHA mỗi seal khóa cả nguồn cha, nhánh, mặc định, tham số và dấu băm bằng chứng.
    locked = entries[name]
    gate.require(locked["seal"] == proof["sha"] and locked["timing"] == timing, "Sai bản đăng ký "+name)
    if locked["locked"] == "seal":
        gate.require(trial["timing"] == timing, "Thời gian chưa khóa từ nguồn")
    else:
        gate.require(locked["locked"] in ("Q01", "Q02") and "timing" not in trial,
                     "Sai giai đoạn khóa thời gian")
    if name.startswith("K08-"):
        gate.require(trial["config"]["profile"] == name[4:], "Nhầm cấu hình K08")


def record(root, key, artifact):
    path = root/(key+".json")
    raw, log = path.read_bytes(), (root/(key+".log")).read_bytes()
    details = json.loads(raw)
    lines = log.decode("utf-16" if log.startswith((b"\xff\xfe", b"\xfe\xff")) else "utf-8-sig").splitlines()
    sha = lines[-1].strip()
    gate.require(re.fullmatch("[0-9a-f]{64}", sha) and details["exit"] == 0, "Thiếu log thành công "+key)
    begin, end = (datetime.fromisoformat(details[k]) for k in ("start", "stop"))
    gate.require(begin.tzinfo and end.tzinfo and end >= begin and
                 abs((end-begin).total_seconds()-details["seconds"]) < .01, "Thời lượng sai "+key)
    obj = runtime.verify(root/artifact, sha)
    return dict(**details, sha=sha, file=artifact, run=key, metadata=hashlib.sha256(raw).hexdigest(),
                log=hashlib.sha256(log).hexdigest()), obj


def driver(name, cfg):
    rev, module = DRIVERS[name]
    commit = subprocess.check_output(["git", "rev-parse", "--verify", rev+"^{commit}"], cwd=runtime.ROOT,
                                     text=True).strip()
    file = "scripts/core2/"+module+".py"
    content = subprocess.check_output(["git", "show", commit+":"+file], cwd=runtime.ROOT)
    pin = hashlib.sha256(content).hexdigest()
    gate.require(pin == cfg.get("driver", cfg.get("code")), "Sai commit mã chạy "+name)
    return dict(commit=commit, path=file, sha=pin)


def freeze(root, names):
    gate.require(len(names) == len(set(names)) and set(names) <= DRIVERS.keys() and "B01" not in names,
                 "Thí nghiệm lặp hoặc ngoài đăng ký")
    meta, baseline = record(root, "B01", "B01-metrics.json")
    gate.require(meta["sha"] == B01 and baseline["config"]["a01"] == A01 and baseline["release"] is False,
                 "Sai bảng đối chứng")
    entries = registry()
    window_log, report = record(root, "B03", "B03-report.json")
    window_pin = runtime.pin(Path(__file__).with_name("windows.py"))
    prior_pin = runtime.pin(runtime.ROOT/"scripts"/"phase2_sensitivity.py")
    gate.require(window_log["sha"] == B03 and report["config"]["windows"] == window_pin
                 and report["config"]["prior"] == prior_pin
                 and report["config"]["source"] == baseline["config"]["code"]
                 and report["config"]["phases"] == baseline["config"]["phases"]
                 and report["config"]["t50"] == baseline["config"]["t50"]
                 and report["config"]["code"] == runtime.pin(Path(__file__).with_name("reference_windows.py"))
                 and report["config"]["parent"] == B01 and report["release"] is False
                 and report["config"]["score"] == baseline["config"]["metric"], "Khác đối chứng 150 pha")
    data = {"B01": dict(metrics=meta, driver=driver("B01", baseline["config"]), phases=[window_log])}
    score = baseline["config"]["metric"]
    gate.require(score["score"] == SCORE, "Khác bộ chấm")
    for name in names:
        proof, trial = record(root, name, name+"/seal.json")
        metrics, report = record(root, name+"-score", name+"-score-metrics.json")
        cfg = trial["config"]
        gate.require(report["seal"] == proof["sha"] and report["config"] == score and cfg["trace"] == A01
                     and not cfg.get("oracle") and cfg["release"] is False and report["release"] is False
                     and cfg["algorithm"] in ("graph_duel", "core2"), "Giao thức không khớp "+name)
        gate.require(datetime.fromisoformat(metrics["start"]) >= datetime.fromisoformat(proof["stop"]),
                     "Chấm trước niêm phong")
        mapping, phases = {}, []
        for first in ("S02-", "S02-all-", "S02-control-"):
            label = first+name
            filename = label+"-report.json"
            if not (root/filename).is_file():
                continue
            log, phase = record(root, label, filename)
            c = phase["config"]
            gate.require(c["pin"] == proof["sha"] and c["score"] == score and c["kind"] == cfg["algorithm"]
                         # S02 đọc T50 ở đối chứng off của C06. B01 kiểm cùng dấu băm đầu ra.
                         and c["t50"] == baseline["config"]["phases"]["C06"] and c["windows"] == window_pin
                         and c["prior"] == prior_pin
                         and phase["release"] is False, "Sai bộ chấm pha "+label)
            gate.require(datetime.fromisoformat(log["start"]) >= datetime.fromisoformat(proof["stop"]),
                         "Kiểm pha trước niêm phong")
            for arm in c["modes"]:
                gate.require(arm not in mapping, "Nhánh pha lặp")
                mapping[arm] = len(phases)
            phases.append(log)
        gate.require(mapping.keys() == cfg["modes"].keys(), "Không đủ pha "+name)
        timing = name+"/timing.json"
        pin = runtime.pin(root/timing)
        validate_run(name, proof, trial, pin, entries)
        data[name] = dict(seal=proof, driver=driver(name, cfg), metrics=metrics, phases=phases, modes=mapping,
                          timing=dict(file=timing, sha=pin, lockedAt=entries[name]["locked"]))
    return dict(runs=data, release=False, version=2, a01=A01, score=SCORE, windows=window_pin,
                prior=prior_pin, registry=REGISTRY_SHA)


def verify(root, record):
    path = Path(record["file"])
    gate.require(not path.is_absolute() and ".." not in path.parts and
                 (root/path).resolve().is_relative_to(root.resolve()), "Đường dẫn ngoài thư mục")
    return runtime.verify(root/path, record["sha"])


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("root", type=Path)
    p.add_argument("out", type=Path)
    p.add_argument("--runs", nargs="+", choices=tuple(DRIVERS)[1:], default=tuple(DRIVERS)[1:])
    a = p.parse_args()
    print(runtime.write(a.out, freeze(a.root, a.runs)))
