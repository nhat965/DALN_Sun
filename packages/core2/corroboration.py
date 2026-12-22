"""K11. Bằng chứng bổ sung cho nhóm bị từ chối. Không sửa quan sát đã chấp nhận."""
from dataclasses import dataclass
from math import dist, isfinite
from statistics import median

MODES = ("control", "isolated", "external", "axis", "axis_external", "axis_motion", "verified")


@dataclass(frozen=True)
class Rule:
    resolution: tuple[int, int]
    noise_px: float
    vertical: float = 1.7
    width: float = 1.
    overlap: float = .5
    movement_noise: float = 3.
    min_samples: int = 3

    def __post_init__(self):
        if (len(self.resolution) != 2 or any(type(x) is not int or x < 2 for x in self.resolution)
                or not all(isfinite(v) and v > 0 for v in
                           (self.noise_px, self.vertical, self.width, self.overlap, self.movement_noise))
                or self.overlap > 1 or type(self.min_samples) is not int or self.min_samples < 1):
            raise ValueError("Sai cấu hình kiểm hình học")


def axis(camera, guide, box, rule):
    """Chiếu một trục giả định cùng bao ngang. Không suy chiều cao cá nhân."""
    l, a, r, b = box
    if not all(map(isfinite, (*box, *guide))) or not (l < r and a < b):
        raise ValueError("Hộp hoặc tọa độ lỗi")
    w, h = rule.resolution
    x, y = guide
    radius = rule.width / 2
    centers = [camera.pixel(x, y, z) for z in (0., rule.vertical)]
    corners = [camera.pixel(x+dx, y+dy, z) for z in (0., rule.vertical)
               for dx in (-radius, radius) for dy in (-radius, radius)]
    if any(p is None for p in centers+corners):
        return dict(ok=False, reason="behind")
    low, high = sorted(v for u, v in centers)
    lo, hi = max(0., low), min(h, high)
    a, b = max(0., a), min(h, b)
    l, r = max(0., l), min(w, r)
    if hi <= lo or a >= b or l >= r:
        return dict(ok=False, reason="outside")
    k = ((lo+hi)*.5-centers[0][1])/(centers[1][1]-centers[0][1])
    u = centers[0][0]*(1-k)+centers[1][0]*k
    x0, x1 = min(p[0] for p in corners), max(p[0] for p in corners)
    overlap = max(0., min(b, hi)-max(a, lo))/(max(b, hi)-min(a, lo))
    excess = (r-l)-(x1-x0)
    off = max(0., l-u, u-r)
    reason = ("vertical" if overlap < rule.overlap else "lateral" if off > rule.noise_px
              else "width" if excess > 2*rule.noise_px else None)
    return dict(ok=reason is None, reason=reason, verticalIoU=overlap,
                excessPx=excess, offCenterPx=off, clipped=lo > low or hi < high)


def median_xy(points):
    return tuple(median(z) for z in zip(*points, strict=True))


def moving(camera, current, t, packets, hz, rule):
    """Đo dịch ảnh và hướng tương ứng trên sàn, giới hạn trong đoạn liên tục."""
    def collect(begin, end):
        pairs = []
        for u in range(begin, end):
            obs = packets[u].get(current.sample.token)
            if obs is None or obs.tracklet_id != current.tracklet_id or obs.sample.xy is None:
                continue
            s = obs.sample
            x, a, y, b = s.box
            predicted = camera.pixel(*s.xy)
            if predicted is not None:
                pairs.append((((x+y)*.5, b), predicted))
        return pairs

    left = collect(max(0, t-hz), t)
    right = collect(t+1, min(len(packets), t+hz+1))
    if min(len(left), len(right)) < rule.min_samples:
        return dict(ok=False, reason="short")
    first, last = ([median_xy(side) for side in zip(*pairs, strict=True)] for pairs in (left, right))
    a, b = (tuple(y-x for x,y in zip(p,q,strict=True)) for p,q in zip(first,last,strict=True))
    magnitude = dist(first[0], last[0])
    dot = a[0]*b[0]+a[1]*b[1]
    reason = ("weak" if magnitude <= rule.noise_px*rule.movement_noise else "direction" if dot <= 0 else None)
    return dict(ok=reason is None, reason=reason, magnitudePx=magnitude, dot=dot)


def evaluate(t, sources, item, owners, packets, cameras, hz, rule):
    """Từng nhân chứng được xử lý theo camera và mốc bắt đầu riêng."""
    active = {c for c, k in sources}
    if not sources or len(sources) != len(active) or not 0 <= t < len(owners):
        raise ValueError("Thiếu nguồn hoặc lặp camera")
    details = []
    for z, (l, r, name) in zip(sources, item["witnesses"], strict=True):
        if not 0 <= l < t < r < len(owners) or name != item["id"]:
            raise ValueError("Sai ranh giới hoặc chủ đoạn")
        token = tuple(z)
        obs = packets[t][token]
        if obs.sample.xy is None:
            raise ValueError("Không đủ điểm chiếu để xét")
        outside = []
        for i in (l, r):
            group = owners[i][name]
            if token not in map(tuple, group["sources"]) or packets[i][token].tracklet_id != obs.tracklet_id:
                raise ValueError("Thay đoạn nguồn hoặc phiên")
            outside.append({packets[i][c,k].tracklet_id for c,k in group["sources"] if c not in active})
        cam = cameras[token[0]]
        details.append(dict(camera=token[0], local=token[1], start=obs.start,
                            outside=list(map(len, outside)), continuous=len(outside[0] & outside[1]),
                            axis=axis(cam, item["guide"], obs.sample.box, rule),
                            motion=moving(cam, obs, t, packets, hz, rule)))
    return dict(external=all(all(o["outside"]) for o in details),
                axis=all(o["axis"]["ok"] for o in details),
                motion=all(o["motion"]["ok"] for o in details), sources=details)


def permit(mode, check):
    x, g, m = check["external"], check["axis"], check["motion"]
    return {"control": False, "isolated": True, "external": x, "axis": g,
            "axis_external": g and x, "axis_motion": g and m, "verified": g and (x or m)}[mode]
