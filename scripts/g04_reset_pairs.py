"""S04 · Đối chiếu các lô cấp lại mã giả lập đã niêm phong, chỉ trên lịch 32 khoảng.

python -m scripts.g04_reset_pairs S01 S04 OUT
Ghi một tệp JSON mới. Chỉ các lô chung đi vào thống kê. Mỗi ca là một
biến thể đầu vào, loại sự cố, mốc t và tập camera. Không gộp các biến
thể dùng chung phiên. restored cần off khác natural. negative dựa trên
issues, độc lập với restored. Các giao và bảng đối xứng đếm ca. Hai tổng
adjacent_introduced và gap_introduced đếm sự kiện phát sinh so với off.
"""
import argparse
from collections import Counter, defaultdict
from hashlib import sha256
from itertools import combinations
import json
from pathlib import Path

from scripts import g04_restart_sweep as sweep


BINS = 32
PLAN = set(sweep.schedule(BINS))
CAMERAS = tuple(range(1, 7))
SETS = {kind: set(combinations(CAMERAS, n))
        for kind, n in (("single", 1), ("double", 2), ("all", 6))}
# Danh sách phát triển của g04-duel-fusion. Legacy dùng tâm lọc của phiên C.
SESSIONS = {"retail0-a": "retail0-a", "retail0-c": "retail0-c",
            "retail0-legacy": "retail0-c", "64am-retail_1": "64am-retail_1"}
MODES = {2: ["off", "pair", "box", "peer", "cascade", "segment"],
         4: ["off", "strict", "subset"]}
ARMS = ("segment", "strict", "subset")
SIGNALS = ("restored", "negative", "idtpDown", "idtpUp", "adjacentIntroduced", "gapIntroduced")
FLAGS = ("different", "matchesNatural", "restoredWithoutIssues") + SIGNALS
TOTALS = ("idtpDelta", "adjacent_introduced", "gap_introduced")
# Chỉ đưa tên chỉ số đã biết từ g04_restart_score.violations vào báo cáo.
ISSUES = frozenset("""
    conflictingGroups minorityRows switches changesAfterGap fragments everOther countMAE
    idf1 recall complete duplicateTicks mixedIDs precision missing other unpaired flips
    afterGap supportedFlips fixedIDTP pairLoss introduced
""".split())


class InvalidComparison(ValueError):
    """Thông báo cố định, không đưa dữ liệu đầu vào ra terminal."""


def require(ok, message):
    if not ok:
        raise InvalidComparison(message)


def canonical(value):
    # So sánh cả kiểu dữ liệu, không coi true và 1 là một.
    return json.dumps(value, sort_keys=True, allow_nan=False, separators=(",", ":"))


def check_plans(left, right):
    for plan, version in ((left, 2), (right, 4)):
        policy = plan["policy"]
        require(type(plan["bins"]) is int and plan["bins"] == BINS, "Cần lịch 32 khoảng")
        require(policy["protocol"] == version and policy["modes"] == MODES[version]
                and policy["upstream"]["keys"] == list(SESSIONS)
                and policy["input"] == "real" and policy["reference"] == "reconstructed"
                and all(policy[k] is False for k in ("release", "training", "physicalSyncVerified")),
                "Sai giao thức phát triển")
    a, b = left["policy"], right["policy"]
    require(left["parent"] and left["parent"] == right["parent"]
            and a["model"] == b["originalSource"], "Khác đối chứng Duel hoặc mã nguồn gốc")
    # g04_handoff_study chỉ thay bộ sửa và danh sách nhánh của g04_restart_study.
    changed = {"model", "modes", "protocol", "originalSource", "adapter", "namespace", "licenseScope"}

    def common(p):
        return canonical({k: v for k, v in p.items() if k not in changed})

    require(common(a) == common(b), "Khác bộ sinh lỗi, đầu vào hoặc phép chấm")


def check_input(name, entry):
    scope, meta = entry["scope"], entry["meta"]
    require(scope["store"] == "MMPTRACK-Retail" and scope["session"] == SESSIONS[name]
            and scope["clock"] == "frame-index" and scope["unit"] == "m"
            and (scope["fps"], scope["width"], scope["height"]) == (15, 640, 360)
            and type(scope["start"]) is type(scope["stop"]) is int and scope["start"] >= 0
            and scope["calibration"] and meta["physicalSyncVerified"] is False
            and all(scope[f] == meta[f] for f in ("session", "start", "stop", "fps", "calibration")),
            "Sai phiên, hiệu chuẩn hoặc đồng hồ")
    require(meta["variant"] == name and meta["inputs"] and isinstance(meta["inputs"], dict)
            and meta["centres"] == ("filtered" if name == "retail0-legacy" else "raw")
            and all(entry[f] for f in ("duel", "observations", "local")), "Sai nguồn đầu vào")


def batches(root, plan):
    """Giới hạn đầu vào trước khi completed kiểm hash các tệp dự đoán."""
    folders = {}
    for done in root.glob("*/done.json"):
        folder = done.parent
        require(not any(p.is_symlink() or p.is_junction() for p in
                        (folder, done, folder/"seal.json", folder/"metrics.json")), "Lô có liên kết")
        seal = sweep.read(folder/"seal.json")
        key = seal["kind"], seal["block"]
        require(type(key[1]) is int and key in PLAN and key not in folders
                and seal["perturbation"] == "synthetic" and set(seal["index"]) == SESSIONS.keys(),
                "Lô trùng hoặc ngoài phạm vi")
        for name, entry in seal["index"].items():
            check_input(name, entry)
            require(not (folder/name).is_junction(), "Đầu vào có liên kết")
        folders[key] = folder
    finished = sweep.completed(root, plan)
    require(folders.keys() == finished.keys(), "Danh sách lô thay đổi khi đọc")
    return {key: (folder, finished[key]) for key, folder in folders.items()}


def pinned(path, digest):
    data = path.read_bytes()
    require(sha256(data).hexdigest() == digest, "Lô đã đổi sau kiểm định")
    return json.loads(data)


def read_batch(batch, anchors, version):
    folder, info = batch
    require(info["source"] == "synthetic" and sweep.read(folder/"done.json") == info,
            "Sai biên nhận lô")
    seal = pinned(folder/"seal.json", info["seal"])
    metrics = pinned(folder/"metrics.json", info["metrics"])
    require(metrics["release"] is False and metrics["status"] == "BLOCKED"
            and metrics["results"].keys() == seal["index"].keys(), "Sai kết quả lô")
    cases = {}
    for name, entry in seal["index"].items():
        result = metrics["results"][name]
        natural = result["natural"]
        # Mọi lô, kể cả lô chưa có cặp, phải dùng cùng đầu vào và chuỗi tự nhiên.
        anchor = canonical([{k: v for k, v in entry.items() if k != "files"}, natural])
        require(anchors.setdefault(name, anchor) == anchor, "Lệch phạm vi, dữ liệu hoặc chuỗi tự nhiên")
        scope = entry["scope"]
        n = scope["stop"] - scope["start"]
        t = ((2 * seal["block"] + 1) * n) // (2 * BINS)
        expected = SETS[seal["kind"]]
        require(n >= 2 * BINS and len(entry["files"]) == len(result["trials"]) == len(expected),
                "Sai số kịch bản")
        for trial in result["trials"]:
            cameras = tuple(trial["cameras"])
            key = name, trial["t"], cameras
            arms = trial["arms"]
            require(type(trial["t"]) is int and trial["t"] == t
                    and all(type(c) is int for c in cameras) and cameras in expected
                    and key not in cases and set(arms) == set(MODES[version]), "Sai hoặc trùng kịch bản")
            cases[key] = natural, arms
    return cases


def observe(row, off, natural):
    match = row["idsSHA256"] == natural["idsSHA256"]
    different = row["idsSHA256"] != off["idsSHA256"]
    restored = different and match
    adjacent = row["vsOff"]["adjacent"]["introduced"]
    gap = row["vsOff"]["gap"]["introduced"]
    require(all(type(v) is int and v >= 0 for v in (row["idtp"], off["idtp"], natural["idtp"], adjacent, gap))
            and all(isinstance(v["idsSHA256"], str) and len(v["idsSHA256"]) == 64
                    for v in (row, off, natural))
            and isinstance(row["issues"], list) and set(row["issues"]) <= ISSUES,
            "Sai chỉ số hoặc cảnh báo kịch bản")
    delta = row["idtp"] - off["idtp"]
    return dict(disturbed=off["idsSHA256"] != natural["idsSHA256"],
                different=different, matchesNatural=match, restored=restored,
                restoredWithoutIssues=restored and not row["issues"], negative=bool(row["issues"]),
                issues=sorted(set(row["issues"])),
                idtpDown=delta < 0, idtpUp=delta > 0, idtpDelta=delta,
                adjacentIntroduced=adjacent > 0, gapIntroduced=gap > 0,
                adjacent_introduced=adjacent, gap_introduced=gap)


def summarize(rows):
    counts = {k: sum(r[k] for r in rows) for k in FLAGS + TOTALS}
    counts["intersections"] = {
        a + "/" + b: sum(r[a] and r[b] for r in rows)
        for a, b in combinations(SIGNALS, 2)
    }
    counts["issueCases"] = dict(Counter(issue for r in rows for issue in r["issues"]))
    counts["issueIntersections"] = dict(Counter(
        a + "/" + b for r in rows for a, b in combinations(r["issues"], 2)))
    return counts


def contrast(left, right):
    """Bảng 2 × 2 trên cùng các ca. Nhánh bên trái luôn là segment."""
    pairs = list(zip(left, right, strict=True))
    tables = {}
    for field in FLAGS:
        counts = Counter((a[field], b[field]) for a, b in pairs)
        tables[field] = dict(leftOnly=counts[True, False], rightOnly=counts[False, True],
                             both=counts[True, True], neither=counts[False, False])
    for field in TOTALS:
        tables[field] = dict(leftHigher=sum(a[field] > b[field] for a, b in pairs),
                             rightHigher=sum(a[field] < b[field] for a, b in pairs),
                             equal=sum(a[field] == b[field] for a, b in pairs))
    return tables


def coverage(left, right, plan):
    def count(keys):
        return dict(batches=len(keys), cases=sum(len(SETS[k]) * len(SESSIONS) for k, _ in keys))
    a, b = left & plan, right & plan
    return dict(planned=count(plan), S01=count(a), S04=count(b), paired=count(a & b),
                S01Only=count(a - b), S04Only=count(b - a))


def compare(s01, s04):
    plans = [sweep.read(root/"plan.json") for root in (s01, s04)]
    check_plans(*plans)
    left, right = batches(s01, plans[0]), batches(s04, plans[1])
    common = left.keys() & right.keys()
    require(common, "Chưa có lô chung")
    anchors = {}
    groups = defaultdict(lambda: {arm: [] for arm in ARMS})
    for key in sorted(left.keys() | right.keys()):
        a = read_batch(left[key], anchors, 2) if key in left else {}
        b = read_batch(right[key], anchors, 4) if key in right else {}
        if key not in common:
            continue
        require(a.keys() == b.keys(), "Khác kịch bản")
        for case, (natural, old) in a.items():
            new = b[case][1]
            off = old["off"]
            # Thời gian CPU không phải kết quả đối chứng.
            controls = [canonical({k: v for k, v in arm["off"].items() if k != "repairSeconds"})
                        for arm in (old, new)]
            require(controls[0] == controls[1] and not off["issues"], "Khác đối chứng off")
            group = groups[key[0], case[0]]
            for name, arms in (("segment", old), ("strict", new), ("subset", new)):
                group[name].append(observe(arms[name], off, natural))

    output = {}
    for (kind, name), group in sorted(groups.items()):
        output[kind + "/" + name] = dict(
            session=SESSIONS[name], cases=len(group["segment"]),
            disturbed=sum(r["disturbed"] for r in group["segment"]),
            arms={arm: summarize(rows) for arm, rows in group.items()},
            pairs={"segment/" + arm: contrast(group["segment"], group[arm])
                   for arm in ("strict", "subset")})
    return dict(bins=BINS, source="synthetic", input="real", reference="reconstructed",
                physicalSyncVerified=False, release=False, status="BLOCKED",
                coverage=coverage(left.keys(), right.keys(), PLAN),
                byKind={k: coverage(left.keys(), right.keys(), {p for p in PLAN if p[0] == k})
                        for k in SETS}, groups=output)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("S01", "S04", "OUT"):
        parser.add_argument(name, type=Path)
    args = parser.parse_args(argv)
    if args.OUT.exists() or args.OUT.is_symlink():
        raise FileExistsError("Tệp kết quả đã tồn tại")
    report = compare(args.S01, args.S04)
    sweep.save(args.OUT, report)
    print("Số ca chung", report["coverage"]["paired"]["cases"])


if __name__ == "__main__":
    try:
        main()
    except InvalidComparison as exc:
        raise SystemExit(f"Không công bố. {exc}.") from None
    except FileExistsError:
        raise SystemExit("Không ghi đè tệp kết quả.") from None
    except (OSError, ValueError, KeyError, TypeError, AttributeError, IndexError):
        # Lỗi từ bộ kiểm niêm phong có thể chứa đường dẫn hoặc dữ liệu đầu vào.
        raise SystemExit("Không công bố. Kiểm tra lô, lịch, đối chứng và tệp đích.") from None
