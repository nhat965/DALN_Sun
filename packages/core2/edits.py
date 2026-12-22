"""Các chuyển tiếp liền của mọi đường theo tọa độ (khung, vị trí trong khung)."""
from math import dist


def index(rows):
    last, edges = {}, set()
    for t, frame in enumerate(rows):
        for j, p in enumerate(frame):
            name = p["id"]
            if not name or (name in last and last[name][0] >= t):
                raise ValueError("Mã thiếu hoặc xuất hiện hai lần")
            if name in last:
                edges.add((last[name], (t, j)))
            last[name] = (t, j)
    return edges


def delta(parent, revised, hz, config):
    """Kể cả khi mã cha hai đầu trùng nhau nhưng điểm kế trước đã đổi."""
    if type(hz) is not int or hz <= 0:
        raise ValueError("Sai tần số")
    for x, y in zip(parent, revised, strict=True):
        for a, b in zip(x, y, strict=True):
            if dict(a, id=b["id"]) != b:
                raise ValueError("Đổi quan sát trong bước thay mã")
    old, new = index(parent), index(revised)
    changed = {"added": [], "removed": []}
    for state, links in (("added", new-old), ("removed", old-new)):
        for (t, i), (r, j) in sorted(links):
            a, b = parent[t][i], parent[r][j]
            dt = (r-t)/hz
            d = dist((a["x"], a["y"]), (b["x"], b["y"]))
            valid = 0 < dt <= config.horizon and d <= config.slack + config.speed*dt
            if state == "added" and not valid:
                raise ValueError("Nối mới nằm ngoài rào")
            changed[state].append(dict(left=t, i=i, right=r, j=j, before=a["id"], after=b["id"],
                                       withinGate=valid, parentChanged=a["id"] != b["id"]))
    return changed
