"""K05. Liên kết ngoại tuyến hai thang thời gian. Mỗi điểm đo được trả đúng một lần."""
from bisect import bisect_left
from collections import defaultdict
from dataclasses import dataclass
from math import dist, isfinite

from .offline import path_cover
from .trajectory import Anchor, Config, endpoint


@dataclass(frozen=True, slots=True)
class Interval:
    parent: str
    points: tuple[Anchor, ...]

    @property
    def first(self):
        return self.points[0].tick

    @property
    def last(self):
        return self.points[-1].tick


def collect(rows, history, hz, *, whole):
    if type(hz) is not int or hz < 2:
        raise ValueError("Tần số khung sai")
    groups = defaultdict(list)
    for t, (row, start) in enumerate(zip(rows, history, strict=True)):
        seen, used = set(), set()
        for j, p in enumerate(row):
            gid = p["id"]
            sources = tuple(map(tuple, p["sources"]))
            xy = p["x"], p["y"]
            if (not gid or gid in seen or not all(map(isfinite, xy)) or not sources
                    or len({c for c, _ in sources}) != len(sources) or not used.isdisjoint(sources)
                    or not set(sources) <= start.keys()):
                raise ValueError("Điểm trùng hoặc sai nguồn")
            used.update(sources)
            seen.add(gid)
            if any(type(start[k]) is not int or not 0 <= start[k] <= t for k in sources):
                raise ValueError("Mốc đầu đoạn sai")
            keys = frozenset((c, s, start[c, s]) for c, s in sources)
            groups[gid, 0 if whole else t//hz].append(Anchor(t, j, xy, keys, sources))
    return sorted((Interval(gid, tuple(seq)) for (gid, _), seq in groups.items()),
                  key=lambda z: (z.first, z.last, z.parent))


def endpoint_features(a, b, hz):
    """Tọa độ và độ lệch tính theo mét danh định. Hướng dùng hai đầu cửa sổ."""
    dt = (b.endpoint.tick-a.endpoint.tick)/hz
    if dt <= 0:
        raise ValueError("Đoạn giao nhau")
    forward = tuple(x+v*dt for x, v in zip(a.xy, a.velocity, strict=True))
    backward = tuple(x-v*dt for x, v in zip(b.xy, b.velocity, strict=True))
    shared = len(a.endpoint.tracks & b.endpoint.tracks)
    support = len(a.supporters & b.supporters)
    return dict(delay=dt, distance=dist(a.xy, b.xy), shared=shared, support=support,
                drift=(dist(forward, b.xy)+dist(backward, a.xy))/2, speedChange=dist(a.velocity, b.velocity))


def affinity(a, b, hz, cfg, same):
    f = endpoint_features(a, b, hz)
    dt, d, motion = f["delay"], f["distance"], f["drift"]
    if dt > cfg.max_gap or d > min(3., .45+cfg.speed*dt):
        return None
    # Chính sách nối đoạn khác mã cần bằng chứng chuyển động ở cả hai phía.
    if not same:
        if min(a.length, b.length) < max(3, hz//3):
            return None
        if not (f["shared"] or f["support"]) and motion > .4+.5*dt:
            return None
    # Giá trị tương đối của một liên kết so với cho phép bắt đầu mã mới.
    geometry = 1.-.5*(d/(.45+cfg.speed*dt))**2 - .5*(motion/(.4+.5*dt))**2
    support = min(2., .5*f["shared"]+.75*f["support"])
    persistence = 1. if same else 0.
    merit = geometry+support+persistence-dt/cfg.max_gap
    if same:
        merit = max(.25, merit)
    return merit if merit > 0 else None


def connect(parts, hz, cfg=Config()):
    fronts = [endpoint(z.points, hz, cfg, tail=False) for z in parts]
    tails = [endpoint(z.points, hz, cfg, tail=True) for z in parts]
    arcs = []
    for i, (left, tail) in enumerate(zip(parts, tails, strict=True)):
        for j in range(i+1, len(parts)):
            right = parts[j]
            if right.first <= left.last:
                continue
            if right.first-left.last > hz*cfg.max_gap:
                break
            value = affinity(tail, fronts[j], hz, cfg, left.parent == right.parent)
            if value:
                arcs.append((i, j, value))
    return arcs


def fill(parts, selected, chosen, allowed):
    """Chỉ thêm mảnh cùng mã nếu cả hai cạnh kề sau chèn vẫn hợp lệ."""
    grouped, by_gid = defaultdict(list), defaultdict(set)
    assigned = {}
    for j, i in enumerate(selected):
        root = assigned[selected[chosen[j]]] if j in chosen else i
        assigned[i] = root
        grouped[root].append(i)
        by_gid[parts[i].parent].add(root)
    anchors = len(grouped)
    for i, p in enumerate(parts):
        if i in assigned:
            continue
        choices = []
        for root in by_gid[p.parent]:
            path = grouped[root]
            k = bisect_left(path, i)
            left = path[k-1] if k else None
            right = path[k] if k < len(path) else None
            if left is not None and (parts[left].parent != p.parent or (left, i) not in allowed):
                continue
            if right is not None and (parts[right].parent != p.parent or (i, right) not in allowed):
                continue
            distance = min(abs(parts[j].last-p.first) if j < i else abs(parts[j].first-p.last)
                           for j in (left, right) if j is not None)
            choices.append((distance, root, k))
        _, root, k = min(choices) if choices else (0, i, 0)
        assigned[i] = root
        grouped[root].insert(k, i)
        by_gid[p.parent].add(root)
    for seq in grouped.values():
        for i, j in zip(seq, seq[1:]):
            if parts[i].last >= parts[j].first or (i, j) not in allowed:
                raise ValueError("Cạnh thực tế ngoài tập liên kết hợp lệ")
    return assigned, anchors


def transitions(rows, result):
    last, links = {}, []
    for t, (before, after) in enumerate(zip(rows, result, strict=True)):
        for j, (p, q) in enumerate(zip(before, after, strict=True)):
            gid = q["id"]
            if gid in last and last[gid][2] != p["id"]:
                tick, slot, parent = last[gid]
                links.append(dict(left=tick, right=t, i=slot, j=j, before=parent, after=p["id"], merged=gid))
            last[gid] = t, j, p["id"]
    return links


def apply(rows, parts, selected, chosen, *, allowed=None):
    if (list(selected) != sorted(set(selected)) or any(type(i) is not int or not 0 <= i < len(parts) for i in selected)
            or len(set(chosen.values())) != len(chosen)
            or any(type(i) is not int or type(j) is not int or not 0 <= i < j < len(selected)
                   or parts[selected[i]].last >= parts[selected[j]].first for j, i in chosen.items())):
        raise ValueError("Phủ đường đi có cạnh sai hoặc trùng")
    if allowed is None:
        raise ValueError("Thiếu danh sách cạnh cho phép")
    assigned, anchors = fill(parts, selected, chosen, allowed)
    result = [[None]*len(f) for f in rows]
    for i, part in enumerate(parts):
        for point in part.points:
            t, j = point.tick, point.slot
            p = rows[t][j]
            if (p["id"] != part.parent or result[t][j] is not None or point.xy != (p["x"], p["y"])
                    or tuple(map(tuple, p["sources"])) != point.sources):
                raise ValueError("Đổi quan sát khi nối")
            result[t][j] = dict(p, id=f"H{assigned[i]}")
    if any(None in row or len({p["id"] for p in row}) != len(row) for row in result):
        raise ValueError("Mất điểm hoặc lặp mã")
    links = transitions(rows, result)
    if len(links) != sum(parts[selected[i]].parent != parts[selected[j]].parent for j, i in chosen.items()):
        raise ValueError("Đổi mã ngầm sau khi gắn phần yếu")
    stats = dict(parts=len(parts), stable=len(selected), anchors=anchors, joins=len(links),
                 new=len(set(assigned.values())))
    return result, links, stats


def refine(rows, history, hz, mode):
    if mode not in {"whole", "seconds", "stable"}:
        raise ValueError("Kiểu đoạn không hỗ trợ")
    parts = collect(rows, history, hz, whole=mode == "whole")
    selected = [i for i, p in enumerate(parts) if mode != "stable" or 2*len(p.points) >= hz]
    index = {i: k for k, i in enumerate(selected)}
    allowed = {(i, j): weight for i, j, weight in connect(parts, hz)}
    arcs = [(index[i], index[j], w) for (i, j), w in allowed.items() if i in index and j in index]
    chosen = path_cover(len(selected), arcs)
    result, links, stats = apply(rows, parts, selected, chosen, allowed=allowed)
    return result, links, dict(stats, arcs=len(arcs))
