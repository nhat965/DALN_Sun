"""K14. Ràng buộc theo tập nguồn và theo cả hai đường khi sửa đoạn giao cắt."""
from collections import defaultdict
from dataclasses import dataclass
from itertools import groupby
from math import dist, isfinite

from . import ownership
from .rescue import xy

SPLITS = ("strict", "bracket", "guide", "leave_out")
MODES = ("control", "owner", *SPLITS, "block", "smooth", "stable", "vacant")


@dataclass(frozen=True)
class Plan:
    """Mỗi chỗ sửa có khóa khung và vị trí trong kết quả ban đầu."""
    updates: dict
    record: dict


def _members(point):
    members = tuple(sorted(tuple(z) for z in point["sources"]))
    if not members or len({c for c, _ in members}) != len(members):
        raise ValueError("Nguồn trống hoặc lặp camera")
    return members


def _lookup(rows):
    result = []
    for frame in rows:
        by_name = {}
        seen = set()
        for p in frame:
            members = _members(p)
            if (not p["id"] or p["id"] in by_name or seen.intersection(members)
                    or not all(map(isfinite, xy(p)))):
                raise ValueError("Lặp mã, lặp nguồn hoặc sai vị trí")
            by_name[p["id"]] = p
            seen.update(members)
        result.append(by_name)
    return result


def seed_key(q, rows, lookup, starts):
    """Bảo đảm khóa nhân chứng thật sự thuộc các nhóm neo ở cả hai đầu."""
    left, right, t, j = (q[f] for f in ("left", "right", "tick", "slot"))
    names = q["owners"]
    if (not 0 <= left < t < right < len(rows) or not 0 <= j < len(rows[t])
            or len(names) != 2 or len(set(names)) != 2 or q["prior"] != rows[t][j]["id"]
            or q["prior"] not in names or len(set(names).intersection(lookup[t])) != 1):
        raise ValueError("Sai mốc neo, vị trí hoặc chủ")
    available = set(_members(rows[t][j]))
    seen, result = set(), []
    for name, seeds in zip(names, q["seeds"], strict=True):
        keys = []
        if not seeds:
            raise ValueError("Thiếu nhân chứng")
        for seed in seeds:
            z = tuple(seed)
            if z not in available or z in seen or z not in starts[t]:
                raise ValueError("Nhân chứng vắng hoặc lặp")
            start = starts[t][z]
            for u in (left, right):
                p = lookup[u].get(name)
                if not p or z not in _members(p) or starts[u].get(z) != start:
                    raise ValueError("Mất neo hoặc đổi đoạn nguồn")
            keys.append((*z, start))
            seen.add(z)
        result.append(tuple(sorted(keys)))
    return tuple(result)


def _split_owners(points, names, seeds):
    by_id = {p["id"]: set(_members(p)) for p in points}
    if len(points) != 2 or set(by_id) != set(names):
        raise ValueError("Không đủ hai chủ")
    for name, tracks in zip(names,seeds,strict=True):
        if not tracks or not {(c,z) for c,z,_ in tracks} <= by_id[name]:
            raise ValueError("Nhân chứng thuộc sai chủ sau tách")


def _decision(q, item, seeds, split):
    out = q.get("output")
    if q["reason"] == "applied" and (not isinstance(out,(list,tuple)) or not out):
        raise ValueError("Thiếu đầu ra đã chấp nhận")
    if q["reason"] == "kept_owner" and ("output" in q or split):
        raise ValueError("Bằng chứng giữ chủ không khớp")
    if split:
        _split_owners(out,q["owners"],seeds)
        flags = q.get("flags")
        if not flags or len(flags)!=len(item["sources"]) or any(type(i) is not int or i not in (0,1) for i in flags):
            raise ValueError("Thiếu quyết định chia nguồn")
        expected = {name:{tuple(z) for z,k in zip(item["sources"],flags,strict=True) if k==i}
                    for i,name in enumerate(q["owners"])}
        if any(set(_members(p))!=expected[p["id"]] for p in out):
            raise ValueError("Phân công chủ không khớp cờ chia nguồn")
    else:
        if type(q.get("winner")) is not int or q["winner"] not in (0,1):
            raise ValueError("Thiếu chủ đã chọn")
        name = q["owners"][q["winner"]]
        if q["reason"] == "applied":
            if name == item["id"] or list(out) != [dict(item,id=name)]:
                raise ValueError("Sai phương án chỉ đổi chủ")
        elif name != item["id"]:
            raise ValueError("Không khớp chủ giữ lại")


def make_plans(rows, decisions, mode, starts, sigma):
    if mode not in MODES:
        raise ValueError("Nhánh chưa đăng ký")
    if len(starts) != len(rows):
        raise ValueError("Khác chiều dài sổ đoạn")
    index = _lookup(rows)
    if mode == "control":
        return []
    keys = {}
    for q in decisions:
        if q["reason"] not in ("applied", "kept_owner"):
            continue
        loc = q["tick"], q["slot"]
        if loc in keys:
            raise ValueError("Lặp đề xuất")
        keys[loc] = seed_key(q, rows, index, starts)
        _decision(q, rows[loc[0]][loc[1]], keys[loc], mode in SPLITS)
    plans = []
    if mode in ("owner", *SPLITS):
        for q in decisions:
            if q["reason"] != "applied":
                continue
            t, j = q["tick"], q["slot"]
            record = dict(start=t, end=t, owners=q["owners"], left=q["left"], right=q["right"],
                          seeds=keys[t,j], rejected=None)
            replacement = q["output"]
            plans.append(Plan({(t,j): replacement}, record))
    else:
        for series in ownership.sequences(rows, decisions):
            # groupby chỉ giữ mốc kề nhau. A, B, A phải là ba đoạn.
            for seeds, block in groupby(series, key=lambda q: keys[q["tick"], q["slot"]]):
                plan, record = ownership.decide(rows, tuple(block), mode, sigma)
                updates = {(t,j): [dict(rows[t][j], id=g)] for (t,j),g in plan.items()}
                plans.append(Plan(updates, dict(record, seeds=seeds)))
    return plans


def verify_anchors(original, revised, records):
    """Kiểm độc lập trên kết quả, không phụ thuộc vị trí trong danh sách khi tách."""
    before, after = _lookup(original), _lookup(revised)
    for a, b in zip(before, after, strict=True):
        if ({z for p in a.values() for z in _members(p)} != {z for p in b.values() for z in _members(p)}):
            raise ValueError("Thêm hoặc mất nguồn")
    for rec in records:
        if rec["applied"]:
            for t in (rec["left"], rec["right"]):
                for name in rec["owners"]:
                    if name not in before[t] or before[t][name] != after[t].get(name):
                        raise ValueError("Quyết định dùng điểm neo đã bị sửa")


def apply(rows, plans, hz, cfg):
    """Gỡ nguyên kế hoạch nếu có xung đột. Lưu cả cạnh bắc qua điểm bị lấy đi."""
    if type(hz) is not int or hz <= 0:
        raise ValueError("Tần số không hợp lệ")
    anchors, changes, rejected = set(), {}, {}
    for i, plan in enumerate(plans):
        rec = plan.record
        if rec.get("rejected"):
            if plan.updates:
                raise ValueError("Áp dụng kế hoạch bị từ chối")
            rejected[i] = rec["rejected"]
        if not plan.updates:
            continue
        for t in (rec["left"], rec["right"]):
            anchors.update((t, g) for g in rec["owners"])
        for (t,j), points in plan.updates.items():
            if ((t,j) in changes or not rec["left"] < t < rec["right"] or
                    not 0 <= j < len(rows[t]) or not points):
                raise ValueError("Quyết định lặp hoặc sai vị trí")
            old = rows[t][j]
            if (old["id"] not in rec["owners"] or any(p["id"] not in rec["owners"] for p in points)
                    or tuple(sorted(z for p in points for z in _members(p))) != _members(old)):
                raise ValueError("Đổi nguồn hoặc chủ ngoài giả thuyết")
            if len(points) > 1:
                _split_owners(points,rec["owners"],rec.get("seeds",()))
            changes[t,j] = i, points
    for (t,j), (i,points) in changes.items():
        if (t, rows[t][j]["id"]) in anchors or any((t,p["id"]) in anchors for p in points):
            rejected[i] = "anchor"
    while True:
        previous, lost, bad, output = {}, defaultdict(list), set(), []
        for t, frame in enumerate(rows):
            updated = []
            for j, old in enumerate(frame):
                plan, points = changes.get((t,j), (None, None))
                if plan is None or plan in rejected:
                    plan, points = None, (old,)
                elif not any(p["id"] == old["id"] for p in points):
                    lost[old["id"]].append((t, plan))
                for point in points:
                    name = point["id"]
                    if name in previous:
                        u, first, last_plan = previous[name]
                        dt = (t-u)/hz
                        if dt <= 0 or dt > cfg.horizon or dist(xy(point),xy(first)) > cfg.slack+cfg.speed*dt:
                            bad.update(k for k in (plan,last_plan) if k is not None)
                            bad.update(k for v,k in lost[name] if u < v < t)
                    previous[name] = t,point,plan
                    updated.append(point)
            output.append(updated)
        if not bad:
            break
        if rejected.keys() & bad:
            raise ValueError("Không thể gỡ thêm xung đột")
        rejected.update({i:"transition" for i in bad})
    logs = []
    for i, plan in enumerate(plans):
        applied = [] if i in rejected else [(t,j,[p["id"] for p in points])
                                            for (t,j), points in sorted(plan.updates.items())]
        logs.append(dict(plan.record, applied=applied, rejected=rejected.get(i)))
    verify_anchors(rows, output, logs)
    return output, logs


def edges(rows):
    """Khóa cạnh độc lập với việc tách nhóm làm dịch vị trí trong khung."""
    previous, result = {}, {}
    for t, frame in enumerate(rows):
        for p in frame:
            token = (t, _members(p), xy(p))
            name = p["id"]
            if name in previous:
                result[previous[name], token] = name
            previous[name] = token
    return result


def transitions(old, new, hz, cfg):
    before, after = edges(old), edges(new)
    result = {}
    for name, src, other in (("added", after, before), ("removed", before, after)):
        out = []
        for a,b in sorted(src.keys()-other.keys()):
            dt = (b[0]-a[0])/hz
            allowed = 0 < dt <= cfg.horizon and dist(a[2],b[2]) <= cfg.slack+cfg.speed*dt
            if name == "added" and not allowed:
                raise ValueError("Cạnh mới vượt giới hạn")
            out.append(dict(left=a[0],right=b[0],sources=(a[1],b[1]),owner=src[a,b],withinGate=allowed))
        result[name] = out
    return result
