"""EXT-D13. So sánh hai lượt và kiểm phụ lục so với bộ chứng cứ EXT đã chốt."""
import argparse
import csv
from datetime import datetime
from hashlib import sha256
import io
import json
from pathlib import Path

from . import runtime, transfer_audit as audit, transfer_check as qa, transfer_tables as tables
from . import transfer_visibility as vis

PARENT = "a4963454080585f5f5d2ef7d488406f56e59c5aa8036e01dda6b3ba5e9fa9a39"
SEAL = "EXT_VISIBILITY_EVIDENCE.json"
DATA = ("WILD_VISIBILITY", "WILD_VISIBILITY_CAMERAS")
RUNS = ("EXT-D13a", "EXT-D13b")
COUNTS = ("opportunities", "addedView", "unscored", *vis.hand.STATES, "stable", "stableConsistent")


def compare(outcomes, cameras, handover, views):
    """Đối chiếu mẫu số của từng tầng."""
    qa.check({str(c) for c in range(1, 8)} == {r["camera"] for r in cameras} and len(cameras) == 7,
             "Thiếu hoặc thừa góc")
    for r in cameras:
        local, projected, lost, new, excluded, changed = audit.integer(
            r, "local projected lost added lostExcluded changed")
        a = audit.only(views, camera=r["camera"], arm="local_all")
        b = audit.only(views, camera=r["camera"], arm="duel")
        qa.check(0 <= excluded <= lost <= local and 0 <= changed <= local - lost and new >= 0 and
                 projected == local - lost + new == int(b["tp"]) and local == int(a["tp"]) and
                 r["reference"] == a["reference"] == b["reference"], "Số hộp lệch D5")
    flags = ("annotated", "local", "projected")
    index = {}
    for r in outcomes:
        key = tuple(r[k] for k in flags)
        qa.check(all(k in vis.VIEWS for k in key) and r["arm"] in vis.hand.ARMS and
                 (r["arm"], key) not in index, "Hàng lặp hoặc nhánh lạ")
        counts = dict(zip(COUNTS, map(int, [r[k] for k in COUNTS]), strict=True))
        n = counts["opportunities"]
        qa.check(n > 0 and min(counts.values()) >= 0 and
                 n == counts["unscored"] + sum(counts[k] for k in vis.hand.STATES) and
                 counts["addedView"] <= n and counts["unscored"] == (n if key[-1] in ("single","none") else 0)
                 and counts["stableConsistent"] <= counts["consistent"] and
                 counts["stableConsistent"] <= counts["stable"] <= n - counts["unscored"],
                 "Tổng không bảo toàn")
        if key[0] in ("none", "single", "disjoint"):
            qa.check("shared" not in key, "Khớp xuyên góc không có trong nhãn")
        if key[0] in ("none", "single"):
            qa.check("disjoint" not in key, "Khớp khi không đủ nhãn")
        if key[0] == "none":
            qa.check(set(key) == {"none"}, "Thêm dữ liệu ngoài chú thích")
        if key[-1] == "shared" and key[1] != "shared" or key[-1] == "disjoint" and key[1] in ("single","none"):
            qa.check(counts["addedView"] == n, "Thiếu bằng chứng ghép lại")
        index[r["arm"], key] = counts
    groups = {k for _, k in index}
    qa.check(index.keys() == {(a,k) for a in vis.hand.ARMS for k in groups}, "Lệch nhánh")
    for (arm, key), values in index.items():
        qa.check(all(values[k] == index["duel", key][k] for k in
                     ("opportunities", "unscored", "addedView", "stable")), "Lệch mẫu số theo nhánh")
    for arm in vis.hand.ARMS:
        for scope in ("disjoint", "shared"):
            current = [v for (a,k),v in index.items() if a == arm and k[-1] == scope]
            refs = [v for v in handover if v["arm"] == arm and
                    (v["group"] == "disjoint") == (scope == "disjoint")]
            qa.check(len(refs) == (2 if scope == "disjoint" else 4), "Sai tập so D11")
            for field in ("opportunities", *vis.hand.STATES, "stable", "stableConsistent"):
                match, rule = {"stable": ("opportunities", "stable"),
                               "stableConsistent": ("consistent", "stable")}.get(field, (field, "full"))
                qa.check(sum(v[field] for v in current) ==
                         sum(int(v[match]) for v in refs if v["rule"] == rule), "Lệch D11 " + field)
    return sum(v["opportunities"] for (arm,_), v in index.items() if arm == "duel")


def verify(source, base, stamp):
    parent = audit.load(base, PARENT)
    meta = json.loads(audit.read(source / SEAL, stamp))
    qa.check(meta["parent"] == PARENT and meta["release"] is False and set(meta["tables"]) == set(DATA),
             "Sai bản kê D13")
    qa.check(set(meta["jobs"]) == set(RUNS) and all(v["exit"] == 0 for v in meta["jobs"].values()),
             "Chưa có hai lượt")
    data = {}
    for name in DATA:
        info = meta["tables"][name]
        value = audit.read(source / (name+".csv"), info["sha256"])
        data[name] = list(csv.DictReader(io.StringIO(value, newline="")))
        qa.check(len(data[name]) == info["rows"], "Thiếu dòng")
    n = compare(data[DATA[0]], data[DATA[1]], parent["WILD_HANDOVER"], parent["MULTIVIEW"])
    print("Đối chiếu D5 và D11 đạt trên", n, "cặp mốc-người có nhãn sàn")
    return n


def run(root, out):
    base = qa.REPORT
    qa.check(not out.exists() and out.resolve().is_relative_to((runtime.ROOT / ".cache").resolve()),
             "Cần đích mới trong bộ nhớ tạm")
    parent = json.loads(audit.read(base / "EXTERNAL_EVIDENCE.json", PARENT))
    records = qa.records(root, RUNS)
    digest = runtime.pin(root / RUNS[0] / "metrics.json")
    stamps, cfg, seal, payload = qa.pair(root, *RUNS, digest)
    d11 = parent["sessions"]["EXT-D11"]
    previous = runtime.verify(root / "EXT-D11a/seal.json", d11["seal"])
    qa.check(cfg["policy"] == runtime.pin(vis.POLICY) and cfg["parent"] == d11["metrics"] and
             cfg["boxes"] == parent["sessions"]["EXT-D5"]["metrics"] and cfg["seed"] == 22012 and
             cfg["release"] is False and seal["predictions"] == previous["predictions"] and
             seal["starts"] == previous["starts"], "Đổi đầu vào D13")
    pins = qa.code_pins([("visibility", cfg["pipeline"])])
    for key, value in pins.items():
        if key != "scripts/core2/transfer_visibility.py":
            qa.check(parent["sourceSHA"].get(key) == value, "Chênh mã " + key)
    jobs = {}
    for key, doc in records.items():
        start, stop = (datetime.fromisoformat(doc[field]) for field in ("start", "stop"))
        args = doc["command"].split()
        qa.check(start.tzinfo and stop.tzinfo and stop > start and
                 abs((stop-start).total_seconds() - doc["seconds"]) < .001 and
                 args[0] == "scripts.core2.transfer_visibility" and len(args) == 3 and
                 Path(args[1]).resolve() == root.resolve() and Path(args[2]).resolve() == (root/key).resolve(),
                 "Sai lệnh hoặc thời gian")
        info = root / key / "timing.json"
        timing = json.loads(info.read_bytes())
        qa.check(not timing["audit"]["release"] and
                 timing["audit"]["preflight"] == parent["integrity"]["proof"], "Thiếu đối chiếu ảnh")
        jobs[key] = dict(doc, receipt=runtime.pin(root/(key+".json")), timing=runtime.pin(info),
                         retries=len(timing["audit"]["retries"]), peakProcessBytes=timing["peakProcessBytes"],
                         peakAllocatedGPUBytes=timing["peakGPU"])
    out.mkdir(parents=True, exist_ok=False)
    checks = {k: tables.write(out/(k+".csv"), payload[field])
              for k,field in zip(DATA, ("outcomes","cameras"), strict=True)}
    record = dict(parent=PARENT, jobs=jobs, tables=checks, stamps=stamps,
                  driver=pins["scripts/core2/transfer_visibility.py"], report=runtime.pin(Path(__file__)),
                  library=runtime.pin(Path(qa.__file__)), policy=cfg["policy"], release=False)
    raw = (json.dumps(record, ensure_ascii=False, indent=2, sort_keys=True, allow_nan=False)+"\n").encode()
    with (out / SEAL).open("xb") as f:
        f.write(raw)
    stamp = sha256(raw).hexdigest()
    verify(out, base, stamp)
    print(stamp)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path, help="Bộ nhớ tạm gốc hoặc thư mục báo cáo với --verify")
    parser.add_argument("out", type=Path, nargs="?")
    parser.add_argument("--verify", metavar="SHA256")
    parameters = parser.parse_args()
    if parameters.verify and not parameters.out:
        verify(parameters.root, parameters.root, parameters.verify)
    elif parameters.out and not parameters.verify:
        run(parameters.root, parameters.out)
    else:
        parser.error("Yêu cầu đích mới hoặc --verify")
