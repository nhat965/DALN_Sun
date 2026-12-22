"""Bộ đọc A01. Không nạp ID toàn cục, nhãn hay kết quả đánh giá."""
from dataclasses import dataclass
import gzip
import json
from math import isfinite

from packages.core2.geometry import isotropic
from packages.core2.observations import Ledger, Sample, Scope
from scripts.core2 import runtime, retail_geometry

TRACE = "52db851d5d2ed1e44c4e75c727345082c489564c63436c2ef875d245d2cdbf07"
RECORDS = {"retail0-c": "63am/retail_0", "64am-retail_1": "64am/retail_1", "63am-retail_3": "63am/retail_3"}


def index(folder):
    seal = runtime.verify(folder / "seal.json", TRACE)
    if seal["config"]["records"] != RECORDS or set(seal["index"]) != RECORDS.keys():
        raise ValueError("Phiên chưa thuộc giao thức A01")
    for key, item in seal["index"].items():
        if runtime.pin(folder / key / "source.jsonl.gz") != item["trace"]:
            raise ValueError("Sai chuỗi quan sát đã niêm phong")
    return seal["index"]


def expected_scope(key, entry, cameras):
    meta = entry["meta"]
    if (key not in RECORDS or meta["variant"] != key or meta["session"] != key
            or meta["physicalSyncVerified"] is not False or meta["stop"]-meta["start"] != entry["frames"]):
        raise ValueError("Sai phiên đã niêm phong")
    # Đây là hồ sơ bộ dữ liệu A01, không phải cấu hình mặc định của Core 2.0.
    return Scope("mmptrack/retail", RECORDS[key], meta["calibration"], "UVW-min/1000",
                 tuple(sorted(cameras)), meta["fps"], meta["start"])


def profile(key, entry, calibration, calibration_sha):
    meta = entry["meta"]
    if (key not in RECORDS or meta["variant"] != key or meta["calibration"] != calibration_sha
            or meta["stop"] != meta["start"] + entry["frames"] or meta["physicalSyncVerified"]):
        raise ValueError("Phiên, đồng hồ hoặc hiệu chuẩn không khớp")
    cams = retail_geometry.cameras(calibration)
    scope = expected_scope(key, entry, cams)
    return scope, cams


def links(packet):
    n, indices = packet["count"], packet["eligible"]
    if (type(n) is not int or n < 0 or sorted(set(indices)) != indices
            or any(type(j) is not int or not 0 <= j < n for j in indices)):
        raise ValueError("Sai chỉ số hộp đầu vào")
    used, records, ids = set(), {}, set()
    for k, j, state, status, reactivated in packet["tracks"]:
        if type(k) is not str or not k or k in ids or type(reactivated) is not bool:
            raise ValueError("Mã cục bộ trùng hoặc sai kiểu")
        ids.add(k)
        if status == "PREDICTED":
            if j is not None:
                raise ValueError("Track dự đoán không có hộp quan sát")
            continue
        if status != "OBSERVED" or type(j) is not int or j not in indices or j in used:
            raise ValueError("Hộp không tồn tại hoặc được dùng hai lần")
        used.add(j)
        if state == "ACTIVE":
            records[k] = j, reactivated
    return records


@dataclass(frozen=True, slots=True)
class Noise:
    """Thang phạt kỹ thuật, chưa kiểm chuẩn. Không có tham số đọc từ nhãn."""
    # Đơn vị pixel và mét danh định. Thang không gian cơ sở bằng 1/4 bán kính cũ.
    pixel: float = 3.0
    floor: float = 0.18
    edge: float = 0.18

    def __post_init__(self):
        if not all(isfinite(a) and a > 0 for a in (self.pixel, self.floor, self.edge)):
            raise ValueError("Sai thang nhiễu")


def uncertainty(obs, camera, noise):
    l, top, r, b = obs["box"]
    foot, head = retail_geometry.intersection(camera, obs)
    if foot is None:
        raise ValueError("Nguồn chiếu thiếu tia phía trước")
    edge = l <= 2 or r >= 638 or top <= 2 or b >= 358
    # Chỉ truyền vi phân chân hình học. Bất định của mạng hiệu chỉnh không biết.
    result = isotropic(noise.pixel).propagate(foot[1]) + isotropic(noise.floor)
    if edge:
        result = result + isotropic(noise.edge)
    if head is not None:
        delta = min(1., ((head[0][0]-foot[0][0])**2 + (head[0][1]-foot[0][1])**2)**.5)
        result = result.times(1 + delta**2)
    return result


def parse(raw, ledger, cameras, noise):
    scope = ledger.scope
    if (set(raw["detector"]) != set(map(str, scope.cameras))
            or raw["t"] != ledger.next_frame - scope.first_frame or raw["frame"] != ledger.next_frame):
        raise ValueError("Camera hoặc khung không khớp")
    pending = {(c, k): v for c in scope.cameras for k, v in links(raw["detector"][str(c)]).items()}
    samples, expected = [], {}
    for i, g in enumerate(raw["groups"]):
        if (not g["sources"] or len({z[0] for z in g["sources"]}) != len(g["sources"])
                or not all(map(isfinite, (g["x"], g["y"], g["logit"])))):
            raise ValueError("Sai nhóm đối chứng")
        for z in g["sources"]:
            if tuple(z) in expected:
                raise ValueError("Nguồn xuất hiện ở nhiều nhóm")
            expected[tuple(z)] = i
    for o in raw["observations"]:
        z = c, k = o["camera"], o["local"]
        if (z not in pending or expected.pop(z, None) != o["group"]
                or (o["projected"] is None) != (o["group"] is None)):
            raise ValueError("Sai liên kết detection, track hay nhóm")
        idx, reactivated = pending.pop(z)
        p = o["projected"]
        if p is not None and len(p) != 3:
            raise ValueError("Tọa độ phải có hai trục và trọng số")
        samples.append(Sample(c, idx, k, tuple(o["box"]), o["score"], None if p is None else tuple(p[:2]),
                              None if p is None else uncertainty(o, cameras[c], noise),
                              0.0 if p is None else p[2], reactivated))
    if pending or expected:
        raise ValueError("Mất nguồn quan sát sau lọc")
    return ledger.accept(scope, raw["frame"], samples)


def stream(folder, key, entry, scope, cameras, noise=Noise()):
    if (scope != expected_scope(key, entry, cameras)
            or runtime.verify(folder / "seal.json", TRACE)["index"][key] != entry):
        raise ValueError("Sai cửa hàng, phiên, camera, đồng hồ hoặc tọa độ")
    path = folder / key / "source.jsonl.gz"
    if runtime.pin(path) != entry["trace"]:
        raise ValueError("Sai đầu vào A01")
    ledger = Ledger(scope)
    with gzip.open(path, "rt", encoding="utf8") as f:
        for _, line in zip(range(entry["frames"]), f, strict=True):
            raw = json.loads(line)
            yield parse(raw, ledger, cameras, noise), raw["groups"]
