"""Bằng chứng hai đoạn khác chủ tại thời điểm một camera vẫn thấy cả hai nguồn."""
from dataclasses import dataclass
from itertools import combinations
from bisect import bisect_left, bisect_right


@dataclass(frozen=True, slots=True)
class Anchor:
    tick: int
    owners: tuple[str, str]
    rivals: tuple[int, ...]


@dataclass(frozen=True, slots=True)
class Proof:
    pair: tuple
    left: Anchor | None
    right: Anchor | None
    bridge: tuple[Anchor, Anchor] | None
    separate_past: bool
    separate_future: bool

    @property
    def both(self):
        return self.left is not None and self.right is not None


class History:
    """Chỉ đọc phân hoạch sơ bộ. Mã đoạn đã tách theo phiên, camera và tái kích hoạt."""
    def __init__(self, rows, starts, hz, seconds=3):
        if type(hz) is not int or type(seconds) is not int or min(hz, seconds) <= 0:
            raise ValueError("Sai đồng hồ")
        self.radius = hz*seconds
        self.starts = starts
        self.index = []
        self.maps = []
        previous = {}
        for t, (frame, begin) in enumerate(zip(rows, starts, strict=True)):
            index, maps = {}, {}
            if any(type(x) is not int or not 0 <= x <= t or (x != t and previous.get(k) != x)
                   for k,x in begin.items()):
                raise ValueError("Khóa đoạn gián đoạn")
            previous = begin
            for p in frame:
                name = p["id"]
                if not p["sources"] or name in maps or type(name) is not str or not name:
                    raise ValueError("Thiếu hoặc lặp chủ")
                cameras = {}
                for src in p["sources"]:
                    z = tuple(src)
                    if z not in begin or z in index or z[0] in cameras:
                        raise ValueError("Thiếu, trùng nguồn hoặc camera")
                    track = (*z, begin[z])
                    cameras[z[0]] = track
                    index[z] = name
                maps[name] = cameras
            self.maps.append(maps)
            self.index.append(index)
        # Lập trước danh sách mốc tách cho từng cặp từng xuất hiện trong cùng nhóm.
        keys = set()
        for m in self.maps:
            for targets in m.values():
                keys.update(combinations(sorted(targets.values()), 2))
        self.splits = {p: [] for p in keys}
        self.rivals = {p: [] for p in keys}
        for t, maps in enumerate(self.maps):
            members = {tr: k for k, v in maps.items() for tr in v.values()}
            for a, b in combinations(sorted(members), 2):
                pair = a,b
                if pair not in keys:
                    continue
                x, y = members[a], members[b]
                if x == y:
                    continue
                self.splits[pair].append(t)
                common = tuple(sorted(maps[x].keys() & maps[y].keys()))
                if common:
                    self.rivals[pair].append(Anchor(t, (x, y), common))
        self.stamps = {p: [x.tick for x in v] for p,v in self.rivals.items()}

    def proof(self, t, a, b):
        if (not 0 <= t < len(self.index) or a == b or a not in self.index[t]
                or self.index[t][a] != self.index[t].get(b)):
            raise ValueError("Cần hai nguồn khác nhau trong cùng nhóm")
        pair = tuple(sorted(((*a, self.starts[t][a]), (*b, self.starts[t][b]))))
        lo, hi = t-self.radius, t+self.radius
        pos = self.splits[pair]
        i = bisect_left(pos, t)
        left = i > 0 and pos[i-1] >= lo
        right = i < len(pos) and pos[i] <= hi
        stamps = self.stamps[pair]
        options = self.rivals[pair]
        j = bisect_left(stamps, t)
        prev = options[j-1] if j and stamps[j-1] >= lo else None
        after = options[j] if j < len(stamps) and stamps[j] <= hi else None
        joint = None
        if prev and after:
            if prev.owners == after.owners:
                joint = prev, after
            else:
                # Chỉ so mã trong cùng một lượt phát lại, cùng một phiên.
                past = {x.owners: x for x in options[bisect_left(stamps, lo):j]}
                for y in options[j:bisect_right(stamps, hi)]:
                    if y.owners not in past:
                        continue
                    x = past[y.owners]
                    if joint is None or y.tick-x.tick < joint[1].tick-joint[0].tick:
                        joint = x, y
        return Proof(pair, prev, after, joint, left, right)
