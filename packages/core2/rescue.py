"""K10. Xét lại nhóm đã bị lọc, chỉ khi còn quan sát và có neo cùng đoạn ở hai đầu."""
from bisect import bisect_left
from collections import Counter, defaultdict
from dataclasses import dataclass
from math import dist, isfinite

MODES = ("control", "history", "isolated", "blend")


@dataclass(frozen=True)
class Config:
    seconds: float = 3.
    speed: float = 2.
    slack: float = .45

    def __post_init__(self):
        if not all(isfinite(x) and x > 0 for x in (self.seconds, self.speed, self.slack)):
            raise ValueError("Sai cấu hình phục hồi")


def xy(p):
    return p["x"], p["y"]


def indexed(rows, groups, starts):
    """Lập bảng nguồn từ các quyết định đã khóa. Không học ngược từ điểm được cứu."""
    owners, anchors, track = [], defaultdict(list), []
    prev = {}
    for t, (frame, raw, tokens) in enumerate(zip(rows, groups, starts, strict=True)):
        current = {v["id"]: v for v in frame}
        if len(current) != len(frame) or any(not k or not all(map(isfinite, xy(v))) for k, v in current.items()):
            raise ValueError("Trùng mã hoặc tâm không hợp lệ")
        if any(type(begin) is not int or (begin != t and prev.get(z) != begin) for z, begin in tokens.items()):
            raise ValueError("Mất đoạn hoặc tái sử dụng đoạn cũ")
        prev = tokens
        accepted = {tuple(map(tuple, p["sources"])): p["id"] for p in frame}
        if len(accepted) != len(frame):
            raise ValueError("Nhóm được dùng lại")
        keys = set()
        lookup = {}
        for x, y, sources, logit in raw:
            if (not sources or not all(map(isfinite, (x, y, logit)))
                    or len({c for c, _ in sources}) != len(sources)):
                raise ValueError("Thiếu nguồn, lặp camera hoặc sai điểm")
            names = tuple(map(tuple, sources))
            gid = accepted.pop(names, None)
            if (gid is None) != (logit < 0):
                raise ValueError("Phân hoạch và quyết định support khác nhau")
            for key in names:
                if key in keys or key not in tokens or not 0 <= tokens[key] <= t:
                    raise ValueError("Lặp hoặc sai đoạn nguồn")
                keys.add(key)
                z = key, tokens[key]
                lookup[key] = z
                if gid is not None:
                    anchors[z].append((t, gid))
        if accepted:
            raise ValueError("Có điểm không xác minh được nguồn")
        owners.append(current)
        track.append(lookup)
    return owners, anchors, track


def bracket(timeline, t, hz, cfg):
    j = bisect_left(timeline, (t,))
    if not 0 < j < len(timeline):
        return None, "no_bracket"
    (l, first), (r, last) = timeline[j-1:j+1]
    if not l < t < r or r-l > cfg.seconds*hz:
        return None, "horizon"
    if first != last:
        return None, "owner_change"
    return (l, r, first), None


def segment(left, right, l, r, t, point, hz, cfg):
    if not l < t < r or r-l > cfg.seconds*hz:
        return None
    def valid(a, b, delta):
        return dist(a, b) <= cfg.slack + cfg.speed*delta/hz
    if (not valid(left, right, r-l) or not valid(left, point, t-l)
            or not valid(point, right, r-t)):
        return None
    return tuple((a*(r-t)+b*(t-l))/(r-l) for a, b in zip(left, right, strict=True))


def check(t, raw, lookup, anchors, owners, hz, cfg):
    x, y, sources, score = raw
    if score >= 0:
        raise ValueError("Đã qua lọc")
    refs = []
    for source in sources:
        result, reason = bracket(anchors[lookup[tuple(source)]], t, hz, cfg)
        if reason:
            return None, reason
        refs.append(result)
    gid = refs[0][-1]
    if any(g != gid for l, r, g in refs):
        return None, "source_conflict"
    if gid in owners[t]:
        return None, "already_visible"
    l, r = max(z[0] for z in refs), min(z[1] for z in refs)
    # Dùng hai điểm lân cận nhất của cùng mã, không nhảy qua quan sát chen giữa.
    l = next(i for i in range(t-1, l-1, -1) if gid in owners[i])
    r = next(i for i in range(t+1, r+1) if gid in owners[i])
    positions = [(xy(owners[i][gid]), xy(owners[j][gid]), i, j) for i, j, _ in refs]
    positions.append((xy(owners[l][gid]), xy(owners[r][gid]), l, r))
    guide = None
    for a, b, i, j in positions:
        guide = segment(a, b, i, j, t, (x, y), hz, cfg)
        if guide is None:
            return None, "kinematic"
    midpoint = ((x+guide[0])/2, (y+guide[1])/2)
    rivals = [min(dist(q, xy(p)) for q in ((x, y), guide, midpoint)) for p in owners[t].values()]
    return dict(id=gid, left=l, right=r, witnesses=refs, raw=(x, y), guide=guide,
                nearest=min(rivals, default=None), supportLogit=score), None


def candidates(rows, groups, starts, hz, cfg=Config()):
    if type(hz) is not int or hz <= 0:
        raise ValueError("Sai đồng hồ")
    owners, anchors, track = indexed(rows, groups, starts)
    stats, options = Counter(), []
    for t, frame in enumerate(groups):
        choices = defaultdict(list)
        for j, raw in enumerate(frame):
            if raw[3] < 0:
                stats["negative"] += 1
                item, reason = check(t, raw, track[t], anchors, owners, hz, cfg)
                if reason:
                    stats[reason] += 1
                else:
                    choices[item["id"]].append((j, item))
        valid = {}
        for name, pool in choices.items():
            if len(pool) > 1:
                stats["competing"] += len(pool)
            else:
                j, item = pool[0]
                valid[j] = item
                stats["eligible"] += 1
        options.append(valid)
    # Hai điểm phục hồi trong cùng khoảng không được mâu thuẫn lẫn nhau.
    blocked = set()
    previous = defaultdict(list)
    for t, valid in enumerate(options):
        for j, q in valid.items():
            key = q["id"], q["left"], q["right"]
            for s, i, v in previous[key]:
                if dist(q["raw"], v["raw"]) > cfg.slack + cfg.speed*(t-s)/hz:
                    blocked.update(((t, j), (s, i)))
            previous[key].append((t, j, q))
            for i, other in valid.items():
                if i != j:
                    d = min(dist(q[x], other[y]) for x in ("raw", "guide") for y in ("raw", "guide"))
                    d = min(d, dist(tuple((a+b)/2 for a,b in zip(q["raw"], q["guide"], strict=True)),
                                    tuple((a+b)/2 for a,b in zip(other["raw"], other["guide"], strict=True))))
                    q["nearest"] = d if q["nearest"] is None else min(d, q["nearest"])
    for t, j in blocked:
        del options[t][j]
    stats["eligible"] -= len(blocked)
    stats["discontinuity"] += len(blocked)
    if sum(stats.values()) != 2*stats["negative"]:
        raise ValueError("Thiếu lý do")
    return options, stats


def apply(rows, groups, options, mode, cfg=Config()):
    if mode not in MODES:
        raise ValueError("Không rõ nhánh")
    result, traces, events = [], [], []
    for t, (frame, raw, choices) in enumerate(zip(rows, groups, options, strict=True)):
        new, evidence = list(frame), list(raw)
        if mode != "control":
            for j, item in sorted(choices.items()):
                if mode != "history" and item["nearest"] is not None and item["nearest"] <= cfg.slack:
                    continue
                x, y, sources, score = raw[j]
                if score >= 0 or score != item["supportLogit"] or (x, y) != item["raw"]:
                    raise ValueError("Thay thông tin ứng viên")
                if mode == "blend":
                    x, y = (x+item["guide"][0])/2, (y+item["guide"][1])/2
                new.append(dict(id=item["id"], sources=sources, x=x, y=y))
                # Vị trí 3 là dấu chấp nhận hữu hiệu của bộ chấm đóng băng. Logit gốc luôn ở vị trí 4.
                evidence[j] = [raw[j][0], raw[j][1], sources, 0., score, "temporal_recovery"]
                events.append(dict(tick=t, group=j, slot=len(new)-1, **item))
        if len({p["id"] for p in new}) != len(new):
            raise ValueError("Lặp mã trong một khung")
        result.append(new)
        traces.append(evidence)
    return result, traces, events
