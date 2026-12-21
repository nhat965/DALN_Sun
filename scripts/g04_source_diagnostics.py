"""D04 · Đối chiếu phiếu hộp trên nguồn T19b và T20 đã khóa. Chỉ xuất số tổng.

opportunities là mẫu số chung của mọi nhánh trong cùng phép so sánh.
introduced và removed đếm bất đồng xuất hiện và biến mất trên cùng cặp nguồn.
Hộp và sàn có nguồn nhãn liên quan, chưa xác minh đồng bộ vật lý.
"""
import argparse
from collections import Counter
from itertools import combinations, product
from math import isfinite
import os
from pathlib import Path
import sys
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    os.environ["CUDA_VISIBLE_DEVICES"] = "-1"
    for variable in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS"):
        os.environ[variable] = "1"
    os.environ.setdefault("SMARTSTORE_MMPTRACK_ROOT", str(ROOT.parent / "MMPTRACK"))
    sys.path[:0] = [str(ROOT/".tools"/d) for d in ("ss-cu121", "ss-box-test")]

from scripts import g04_combined_study as study, multiview_score as audit
from scripts.simulation.market_ai_release import require, sha

# T20 đã sửa whole_interval.py. D04 không phát lại bằng phiên bản mới.
T19B_SEAL = "cfae655136f4518afd4c2b24a8bf339b081bab6e6b19189067c817e45ca36873"
T19B_MODEL = "0f1a281fe066abb22fa7df7b575f3e7fb5cce4652a9fd78cf542d3d155437010"
T20_SEAL = "313ead582f4509093927226cf2cc21e1e7c7a0fb5e94feb693c44c3489b03cd9"
KEYS = ("retail0-a", "retail0-c", "retail0-legacy", "64am-retail_1")
MODES = study.MODES
CAMERAS = tuple(range(1, 7))
TEMPORAL = ("sameLocal", "changedLocal")
SPLIT = "sameReferenceDifferentGlobal"
MERGE = "differentReferenceSameGlobal"
CROSS = (SPLIT, MERGE)
DUPLICATE = object()


def index_sources(local, arms):
    """Một phần tử cho mỗi (khung, camera, khóa cục bộ), cùng thứ tự nhánh."""
    require(tuple(arms) == MODES and local, "Sai nhánh hoặc thiếu camera")
    n = len(arms["duel"])
    require(n > 0 and all(len(stream) == n for stream in (*arms.values(), *local.values())),
            "Lệch độ dài luồng")
    indexed = []
    for t in range(n):
        observed = set()
        for c, stream in local.items():
            for k, x, y, r, b, score in stream[t]:
                require(isinstance(k, str) and k and (c, k) not in observed
                        and all(map(isfinite, (x, y, r, b, score)))
                        and x < r and y < b and 0 <= score <= 1, "Hộp cục bộ sai hoặc trùng")
                observed.add((c, k))
        owners = {}
        for name, frames in arms.items():
            frame = frames[t]
            tokens = study.run.model.check_frame(frame)
            if name == "duel":
                require(tokens <= observed, "Nguồn ngoài luồng hộp")
                owners = {z: [] for z in tokens}
            require(tokens == owners.keys(), "Lệch tập nguồn giữa các nhánh")
            for p in frame:
                for z in p["sources"]:
                    owners[tuple(z)].append(p["id"])
        indexed.append(owners)
    return indexed


def _verified_session(folder, key, entry):
    run = study.run
    files = entry["files"]
    require(tuple(files) == MODES and files["duel"] == run.parent_pin(key), "Sai đối chứng")
    local, _, _, meta = run.inputs(key)
    require(meta == entry["meta"] and meta["variant"] == key and meta["fps"] == 15
            and meta["physicalSyncVerified"] is False and tuple(sorted(local)) == CAMERAS
            and meta["session"] == ("retail0-c" if key == "retail0-legacy" else key)
            and len(local[1]) == meta["stop"] - meta["start"], "Sai phạm vi phiên")
    read = run.source.read
    require(tuple(read(folder/"events.json", entry["log"])) == MODES, "Sai nhật ký nhánh")
    arms = {name: read(folder/(name+".json"), files[name]) for name in MODES}
    return meta["session"], local, index_sources(local, arms)


def _policy(pin):
    # Mã tách nhóm chỉ sinh dự đoán. Đối chiếu tất cả phần còn lại với bản đang chạy.
    return dict(study.policy(), model=T19B_MODEL) if pin == T19B_SEAL else study.policy()


def verified(trial, pin):
    """Xác minh cả lô trước lần đọc nhãn đầu tiên. Giữ chính dữ liệu đã kiểm trong RAM."""
    run = study.run
    require(pin in (T19B_SEAL, T20_SEAL), "Cần SHA-256 của seal.json T19b hoặc T20")
    seal = run.source.read(trial/"seal.json", pin)
    forbidden = RuntimeError("Chưa xác minh đủ dự đoán")
    with (
        patch.object(run.source.engine.m.rw, "RetailGroundTruth", side_effect=forbidden),
        patch.object(audit, "references", side_effect=forbidden),
        patch.object(audit.q, "references", side_effect=forbidden),
    ):
        require(tuple(seal["index"]) == study.prior.KEYS == tuple(run.CFG["development"]) == KEYS
                and set(KEYS).isdisjoint(run.CFG["evaluation"])
                and seal["policy"] == _policy(pin), "Sai lô hoặc chính sách")
        packets = {key: _verified_session(trial/key, key, seal["index"][key]) for key in KEYS}
    return seal["policy"], packets


def _paired(patterns):
    """Mỗi mẫu có một cờ bất đồng cho từng nhánh trên chính hai đầu nguồn đó."""
    n = patterns.total()
    counts = {name: sum(weight for flags, weight in patterns.items() if flags[i])
              for i, name in enumerate(MODES)}
    result = dict(opportunities=n, counts=counts)
    for base, field in (("duel", "vsDuel"), ("id5", "vsID5")):
        j = MODES.index(base)
        result[field] = {}
        for i, name in enumerate(MODES):
            added = sum(w for flags, w in patterns.items() if flags[i] and not flags[j])
            removed = sum(w for flags, w in patterns.items() if flags[j] and not flags[i])
            require(counts[base] + added - removed == counts[name] <= n, "Sai cặp nguồn")
            result[field][name] = dict(introduced=added, removed=removed)
    return result


class Edges:
    """Phân rã mẫu số. Thiếu và trùng ở hai đầu được ghi riêng nếu cùng xảy ra."""

    def __init__(self, kinds):
        self.candidates = 0
        self.excluded = Counter(missing=0, duplicate=0, missingAndDuplicate=0)
        self.patterns = {kind: Counter() for kind in kinds}

    def eligible(self, a, b):
        self.candidates += 1
        missing = a is None or b is None
        duplicate = a is DUPLICATE or b is DUPLICATE
        if missing or duplicate:
            key = "missing" if missing else "duplicate"
            if missing and duplicate:
                key = "missingAndDuplicate"
            self.excluded[key] += 1
            return False
        return True

    def add(self, kind, left, right):
        # Gộp sau khi đã ghép từng quan sát, kể cả khi thay đổi ròng bằng 0.
        same_reference = kind != MERGE
        flags = tuple((a == b) != same_reference for a, b in zip(left, right, strict=True))
        self.patterns[kind][flags] += 1

    def report(self):
        total = sum(self.patterns.values(), Counter())
        require(total.total() + self.excluded.total() == self.candidates, "Lệch mẫu số")
        result = dict(candidates=self.candidates, excluded=dict(self.excluded),
                      opportunities=total.total())
        for kind, patterns in self.patterns.items():
            result[kind] = _paired(patterns)
        if tuple(self.patterns) == TEMPORAL:
            result["globalChange"] = _paired(total)
        return result


def _summary(groups, kinds):
    total = Edges(kinds)
    for group in groups.values():
        total.candidates += group.candidates
        total.excluded.update(group.excluded)
        for kind in kinds:
            total.patterns[kind].update(group.patterns[kind])
    return dict(total=total.report(), **{name: group.report() for name, group in groups.items()})


def diagnostics(indexed, boxes, votes, cameras=CAMERAS):
    """Không dùng phép gán sàn. Mỗi lần gọi chỉ xử lý một luồng của một phiên."""
    within = {str(c): Edges(TEMPORAL) for c in cameras}
    across = {f"{a}-{b}": Edges(CROSS) for a, b in combinations(cameras, 2)}
    coverage = Counter(sources=0, unique=0, missing=0, duplicate=0)
    prior, previous = {}, {}
    for owners, refs, tags in zip(indexed, boxes, votes, strict=True):
        require(set(refs) == set(cameras), "Sai camera tham chiếu")
        # Xét trùng trên toàn bộ phiếu cục bộ, kể cả hộp không vào nhóm dự đoán.
        multiplicity = Counter((c, ref) for (c, _), ref in tags.items())
        by_ref = {c: {str(k): None for k in refs[c]} for c in cameras}
        by_camera = {c: {} for c in cameras}
        for z in owners:
            c, _ = z
            ref = tags.get(z)
            coverage["sources"] += 1
            if ref is None:
                by_camera[c][z] = None
                coverage["missing"] += 1
                continue
            require(ref in by_ref[c], "Phiếu ngoài hộp tham chiếu")
            duplicate = multiplicity[c, ref] > 1
            by_ref[c][ref] = DUPLICATE if duplicate else z
            by_camera[c][z] = DUPLICATE if duplicate else ref
            coverage["duplicate" if duplicate else "unique"] += 1

        # Cơ hội tiềm năng là một hộp tham chiếu ở cả t-1 và t trong cùng góc.
        for c, current in by_ref.items():
            old = previous.get(c, {})
            group = within[str(c)]
            for ref in old.keys() & current.keys():
                left, right = old[ref], current[ref]
                if group.eligible(left, right):
                    kind = "sameLocal" if left == right else "changedLocal"
                    group.add(kind, prior[left], owners[right])
        prior, previous = owners, by_ref

        # Tích Descartes nguồn giữa hai góc, mỗi cặp không thứ tự đúng một lần.
        for a, b in combinations(cameras, 2):
            group = across[f"{a}-{b}"]
            for (left, x), (right, y) in product(by_camera[a].items(), by_camera[b].items()):
                if group.eligible(x, y):
                    group.add(SPLIT if x == y else MERGE, owners[left], owners[right])
    require(coverage["sources"] == coverage["unique"] + coverage["missing"] + coverage["duplicate"],
            "Lệch số nguồn")
    return dict(coverage=dict(coverage), temporal=_summary(within, TEMPORAL),
                crossCamera=_summary(across, CROSS))


def run(trial, pin, out):
    script, scorer = sha(Path(__file__)), sha(Path(audit.__file__))
    policy, packets = verified(trial, pin)
    results = {}
    for key, (session, local, indexed) in packets.items():
        _, boxes = audit.references(session)
        require(len(boxes) == len(indexed), "Lệch đồng hồ hộp")
        results[key] = diagnostics(indexed, boxes, audit.votes(local, boxes))
    require(script == sha(Path(__file__)) and scorer == sha(Path(audit.__file__))
            and policy == _policy(pin), "Mã đã thay đổi")
    return study.run.publish(out, dict(study="D04", seal=pin, script=script, scorer=scorer,
        input="real", reference="reconstructed", physicalSyncVerified=False, fps=15,
        development=True, release=False, training=False, independent=False, metricEligible=False,
        control="id5", floorMatching=False, duplicateScope="allLocalVotesPerCameraFrame",
        results=results))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("trial", type=Path)
    parser.add_argument("pin")
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    try:
        print(run(args.trial, args.pin.lower(), args.out))
    except Exception as exc:
        # Không để khóa hay nội dung bản ghi thoát ra stderr khi đầu vào lỗi.
        parser.exit(1, f"D04 dừng khi xác minh hoặc đối chiếu ({type(exc).__name__}).\n")


if __name__ == "__main__":
    main()
