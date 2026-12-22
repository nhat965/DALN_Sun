"""Hợp đồng cố định của 10 ca E01. Kiểm đầu vào và đầu ra mà không đọc nhãn."""
from collections import Counter
import hashlib
import json
from math import dist, isfinite

from scripts.core2 import runtime
from packages.core2.pinhole import camera_model


INPUTS = "acc5012e07f1f3ba029efcedb23ce346b2ec60209589a42c79ce442a88ad435b"


def locked(path, pin):
    if pin != INPUTS:
        raise ValueError("Nguồn E01 chưa ghim")
    return runtime.verify(path/"seal.json", pin)


def clock(stream):
    if (type(stream["fps"]) is not int or stream["fps"] != 15
            or type(stream["start"]) is not int or stream["start"] != 0
            or stream["clock"] != "frame_index" or len(stream["frames"]) != 180):
        raise ValueError("Sai đồng hồ E01")


def source(doc, details, data):
    session, trace = doc["session"], details["source"]
    for stream in (session, trace, data):
        clock(stream)
        if stream["scope"] != data["scope"] or stream["session_id"] != data["session_id"]:
            raise ValueError("Lệch phạm vi hoặc phiên")
    digest = hashlib.sha256(data["sceneText"].encode("utf8")).hexdigest()
    if (doc["store"] != data["store"] or data["store"] != data["scope"]["store_id"]
            or doc["sceneText"] != data["sceneText"] or data["scope"]["map_version"] != digest
            or data["scope"]["frame_id"] != "shopmap:"+digest or data["provenance"] != "synthetic"
            or data["scope"]["provenance"] != "synthetic" or data["scope"]["measurement_unit"] != "m"):
        raise ValueError("Bản đồ khác với đầu vào")
    cameras = {c["id"]: c for c in json.loads(data["sceneText"])["cameras"]}
    models = {k: camera_model(v) for k, v in cameras.items()}
    stats = Counter()
    batches = zip(data["frames"], trace["frames"], details["events"], details["causal"], session["frames"], strict=True)
    for t, (raw, records, events, decisions, row) in enumerate(batches):
        if set(raw) != cameras.keys():
            raise ValueError("Lệch danh sách camera")
        remaining = {(c, i): d for c, items in raw.items() for i, d in enumerate(items)}
        stats["raw"] += len(remaining)
        used = set()
        membership = {}
        for r in records:
            cam, i, local = r["camera_id"], r["detection"], r["local_id"]
            raw_det = remaining.pop((cam, i), None)
            if (type(i) is not int or raw_det is None or raw_det["box"] != list(r["box"])
                    or raw_det["score"] != r["confidence"] or r["scope"] != data["scope"]
                    or r["session_id"] != data["session_id"] or type(r["frame"]) is not int or r["frame"] != t
                    or r["resolution"] != cameras[cam]["resolutions"][0] or r["image_space"] != "shopmap_input"
                    or r["kind"] != "detection" or (cam, local) in used
                    or r["association_status"] != "MATCHED" or r["merge_status"] != "MERGED"):
                raise ValueError("Khóa nguồn quan sát hoặc hộp không trùng đầu vào")
            a, _, b, v = raw_det["box"]
            pixel = [(a+b)/2, v]
            hit = models[cam].intersect(*pixel)
            if (pixel != r["pixel"] or hit is None or not all(map(isfinite, r["projected"]))
                    or dist(hit[0], r["projected"]) >= 1e-6):
                raise ValueError("Điểm chân sai")
            used.add((cam, local))
            membership.setdefault(r["global_id"], []).append([cam, local])
            stats["OBSERVED"] += 1
            stats["reactivated"] += int(r["reactivated"])
        for item in events["events"]:
            if item["reason"] == "local_unmatched":
                if remaining.pop((item["camera"], item["detection"]), None) is None:
                    raise ValueError("Thiếu hộp bị tạm giữ")
                stats["localUnmatched"] += 1
            elif item["reason"] in ("LOST", "TERMINATED") and "detection" not in item:
                stats["PREDICTED"] += 1
            else:
                raise ValueError("Sự kiện local ngoài hợp đồng")
        by_id = {d["id"]: d for d in decisions}
        if (remaining or len(by_id) != len(decisions) or len(row) != len(decisions)
                or set(by_id) != membership.keys() or {p["id"] for p in row} != by_id.keys()):
            raise ValueError("Tập ID không đồng nhất")
        for p in row:
            d = by_id[p["id"]]
            if (list(d["xy"]) != [p["x"], p["y"]] or not all(map(isfinite, d["xy"]))
                    or p["sources"] != d["sources"] or d["sources"] != membership[d["id"]]
                    or p["kind"] != "detection" or p["source_kinds"] != ["detection"]*len(d["sources"])):
                raise ValueError("Điểm đầu ra hoặc provenance khác quyết định")
    if stats != Counter(details["counts"]):
        raise ValueError("Sai số liệu local")
