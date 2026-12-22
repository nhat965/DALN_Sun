"""K05. Liên kết ngoại tuyến hai thang thời gian. Mỗi điểm đo được trả đúng một lần."""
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


def fill(parts, selected, chosen):
    """Giữ đoạn yếu theo gốc khi không xung đột, nếu không thì giữ riêng."""
    primary = [parts[i] for i in selected]
    occupied = defaultdict(set)
    by_gid = defaultdict(list)
    assigned = {}
    for j, i in enumerate(selected):
        root = assigned[selected[chosen[j]]] if j in chosen else i
        times = {p.tick for p in primary[j].points}
        if not times.isdisjoint(occupied[root]):
            raise ValueError("Một ID mang hai điểm cùng khung")
        assigned[i] = root
        occupied[root].update(times)
        by_gid[parts[i].parent].append(i)
    anchors = len(occupied)
    for i, p in enumerate(parts):
        if i in assigned:
            continue
        times = {z.tick for z in p.points}
        options = sorted((min(abs(p.first-parts[j].last), abs(parts[j].first-p.last)), j)
                         for j in by_gid[p.parent])
        root = next((assigned[j] for _, j in options if times.isdisjoint(occupied[assigned[j]])), i)
        assigned[i] = root
        occupied[root].update(times)
        if root == i:
            by_gid[p.parent].append(i)
    return assigned, anchors


def apply(rows, parts, selected, chosen):
    if (list(selected) != sorted(set(selected)) or any(type(i) is not int or not 0 <= i < len(parts) for i in selected)
            or len(set(chosen.values())) != len(chosen)
            or any(type(i) is not int or type(j) is not int or not 0 <= i < j < len(selected)
                   or parts[selected[i]].last >= parts[selected[j]].first for j, i in chosen.items())):
        raise ValueError("Phủ đường đi có cạnh sai hoặc trùng")
    assigned, anchors = fill(parts, selected, chosen)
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
    links = []
    for j, i in sorted(chosen.items()):
        a, b = parts[selected[i]], parts[selected[j]]
        if a.parent != b.parent:
            links.append(dict(left=a.last, right=b.first, i=a.points[-1].slot, j=b.points[0].slot,
                              before=a.parent, after=b.parent, merged=result[b.first][b.points[0].slot]["id"]))
    stats = dict(parts=len(parts), stable=len(selected), anchors=anchors, joins=len(links),
                 new=len(set(assigned.values())))
    return result, links, stats


def refine(rows, history, hz, mode):
    if mode not in {"whole", "seconds", "stable"}:
        raise ValueError("Kiểu đoạn không hỗ trợ")
    parts = collect(rows, history, hz, whole=mode == "whole")
    selected = [i for i, p in enumerate(parts) if mode != "stable" or 2*len(p.points) >= hz]
    arcs = connect([parts[i] for i in selected], hz)
    chosen = path_cover(len(selected), arcs)
    result, links, stats = apply(rows, parts, selected, chosen)
    return result, links, dict(stats, arcs=len(arcs))
