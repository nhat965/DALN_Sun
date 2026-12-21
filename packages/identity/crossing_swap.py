"""T07 · Hoán đổi hai đoạn đồng hiện trong một phiên đã kiểm tra, sàn XY mét.

Chỉ dùng quan sát gốc. Nguồn là cặp (camera, khóa cục bộ) trong phiên.
Đây là phép thử ngoại tuyến cần khung tương lai, không đăng ký vào Core.
"""
from collections import Counter, defaultdict
from math import dist, isfinite
from numbers import Real
from typing import NamedTuple


# Giả định thử nghiệm T07, chưa hiệu chỉnh trên dữ liệu thực.
_SPEED_MPS = 2.
_STEP_TOLERANCE_M = .15
_CROSSING_RADIUS_M = .5
_MAX_ERROR_M = .25
_MIN_GAIN_M = .02


class _Point(NamedTuple):
    xy: tuple[float, float]
    sources: frozenset[tuple[int, str]]


def _scan(frames):
    """Gom biên chuyển hai chiều theo từng lần đồng hiện liên tục."""
    rows, previous, starts, last = [], {}, {}, {}
    edges = defaultdict(list)
    for t, frame in enumerate(frames):
        row, owners = {}, {}
        for p in frame:
            name, xy = p["id"], (p["x"], p["y"])
            if (not isinstance(name, str) or not name or name in row or not p["sources"]
                    or not all(isinstance(v, Real) and not isinstance(v, bool) and isfinite(v)
                               for v in xy)):
                raise ValueError("ID, tọa độ hoặc nguồn không hợp lệ")
            views = {}
            for cam, key in p["sources"]:
                if (type(cam) is not int or cam <= 0 or not isinstance(key, str) or not key
                        or cam in views or (cam, key) in owners):
                    raise ValueError("Nguồn trùng hoặc sai định dạng")
                views[cam] = key
                owners[cam, key] = name
            row[name] = _Point(tuple(map(float, xy)), frozenset(views.items()))
            if last.get(name) != t - 1:
                starts[name] = t
            last[name] = t
        changes = {(previous[s], owners[s]) for s in previous.keys() & owners.keys()
                   if previous[s] != owners[s]}
        for a, b in changes:
            if a < b and (b, a) in changes:
                edges[a, b, max(starts[a], starts[b])].append(t)
        rows.append(row)
        previous = owners
    return rows, edges, last


def _anchors(rows, pair, start, stop, lo, hi, max_step):
    """Mỗi đường sau đổi phải giữ hai nguồn suốt đoạn và các khung neo."""
    if not all(name in rows[lo] for name in pair):
        return None
    stable = [rows[lo][name].sources for name in pair]
    previous = [rows[lo][name].xy for name in pair]
    inside, outside = set(), set()
    for j in range(lo, hi):
        row = rows[j]
        for name, p in row.items():
            (inside if name in pair else outside).update(p.sources)
        for i, name in enumerate(reversed(pair) if start <= j < stop else pair):
            p = row.get(name)
            if p is None or dist(previous[i], p.xy) > max_step:
                return None
            previous[i] = p.xy
            stable[i] &= p.sources
            if len(stable[i]) < 2:
                return None
    # Một góc phải phân biệt được cả hai đường. Chặn cả đối thủ chỉ lấy
    # nguồn phụ, kể cả khi nguồn đó từng vắng mặt trong cửa sổ.
    cameras = [{cam for cam, _ in group} for group in stable]
    if not inside.isdisjoint(outside) or cameras[0].isdisjoint(cameras[1]):
        return None
    return [len(group) for group in stable]


def _predict(rows, t, step, name, other, span):
    """Sai số trung bình (m) của ngoại suy vận tốc cố định sang phía kia."""
    j = t - 1 if step == 1 else t
    near = rows[j][name].xy
    far = rows[j - step * (span - 1)][name].xy
    dx, dy = ((x - y) / (span - 1) for x, y in zip(near, far))
    keep = swap = 0.0
    for k in range(1, span + 1):
        xy = near[0] + k * dx, near[1] + k * dy
        row = rows[j + step * k]
        keep += dist(xy, row[name].xy)
        swap += dist(xy, row[other].xy)
    return dict(keep=keep / span, swap=swap / span)


def _boundary(rows, t, pair, anchors, span, hz):
    a, b = pair
    separation = min(dist(rows[j][a].xy, rows[j][b].xy) for j in (t - 1, t))
    if separation > _CROSSING_RADIUS_M + _SPEED_MPS / hz:
        return None
    kept = [len(rows[t - 1][k].sources & rows[t][k].sources) for k in pair]
    # Mỗi neo bắt chéo nối hai tên. Phải thắng cả hai cách giữ tên tương ứng.
    if min(anchors) <= max(kept):
        return None
    directions = {}
    for label, step in (("forward", 1), ("backward", -1)):
        errors = [_predict(rows, t, step, x, y, span) for x, y in ((a, b), (b, a))]
        # Ngưỡng thử trên sàn mét. Không bù lỗi của đường này bằng đường kia.
        if not all(isfinite(e["keep"]) and e["swap"] <= _MAX_ERROR_M
                   and e["swap"] + _MIN_GAIN_M < e["keep"]
                   for e in errors):
            return None
        directions[label] = errors
    return dict(t=t, kept=kept, separation_m=separation, **directions)


def _proposal(rows, pair, ticks, last, span, hz):
    start = ticks[0]
    if len(ticks) == 2:
        stop = ticks[1]
        hi = stop + span
    elif len(ticks) == 1 and last[pair[0]] == last[pair[1]]:
        # Không có biên trở về thì không được nối với phần dư, kể cả sau trống.
        stop = hi = last[pair[0]] + 1
    else:
        return None
    lo = start - span
    if lo < 0 or hi > len(rows) or stop - start < span:
        return None
    anchors = _anchors(rows, pair, start, stop, lo, hi, _STEP_TOLERANCE_M + _SPEED_MPS / hz)
    if not anchors:
        return None
    checks = [_boundary(rows, t, pair, anchors, span, hz) for t in ticks]
    if not all(checks):
        return None
    names = list(rows[start - 1])
    indices = [names.index(k) for k in pair]
    event = dict(t=start, stop=stop, hz=hz, span=span, anchors=anchors, boundaries=checks,
                 indices=indices)
    return range(lo, hi), event


def refine(frames, hz, *, enabled=False):
    """Trả (khung, nhật ký JSON). Mặc định giữ nguyên đối tượng đầu vào.

    Mỗi sự kiện chỉ đổi hai ID dự đoán trên [t, stop). Hai vị trí indices
    trong khung t-1 xác định thứ tự ID gốc cho các so sánh ở cả hai biên.
    Không ghi khóa nguồn hay ID vào nhật ký.
    """
    if type(enabled) is not bool:
        raise ValueError("Cờ bật phải là bool")
    if not enabled:
        return frames, []
    if type(hz) is not int or hz <= 0:
        raise ValueError("Nhịp khung phải là số nguyên dương")
    rows, edges, last = _scan(frames)
    span = max(2, (hz + 4) // 5)  # 0,2 giây mỗi phía, cần hai vị trí để tính vận tốc.
    proposals, locks = [], Counter()
    for (a, b, _), ticks in edges.items():
        pair = a, b
        proposal = _proposal(rows, pair, ticks, last, span, hz)
        if proposal:
            # Khóa cả khung dùng để dự báo. Bác mọi ứng viên tranh cùng neo.
            window, event = proposal
            locks.update((j, k) for j in window for k in pair)
            proposals.append((event["t"], pair, window, event))

    edits, events = defaultdict(dict), []
    for start, (a, b), window, event in sorted(proposals):
        if any(locks[j, k] > 1 for j in window for k in (a, b)):
            continue
        for j in range(start, event["stop"]):
            edits[j][a], edits[j][b] = b, a
        events.append(event)
    if not events:
        return frames, []
    result = []
    for j, frame in enumerate(frames):
        mapping = edits.get(j, {})
        result.append([dict(p, id=mapping.get(p["id"], p["id"])) for p in frame])
    return result, events
