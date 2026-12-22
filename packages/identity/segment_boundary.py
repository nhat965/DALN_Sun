"""ID6. Tách đoạn tại lần chuyển nguồn có bằng chứng hai phía trong một phiên.

Dùng mét, nhịp khung danh định và quan sát gốc. Không dùng nhãn hay ảnh.
Chỉ đổi tên đoạn. Hai mã đồng hiện luôn ứng với hai quan sát riêng biệt.
"""
from collections import Counter, defaultdict
from itertools import combinations
from math import dist
from statistics import median

from .tracklet_boundary import _ledger, _side


MODES = ("isolated", "direct", "context", "split", "triple", "combined")


def _evidence(ledger, tracks, t, a, b, crossing, hz, warnings, mode):
    x, y = tracks[a], tracks[b]
    isolated = mode == "isolated"
    if isolated and (t in x or t-1 in y):
        return None
    direct = mode in ("isolated", "direct", "triple", "combined")
    w = 2*hz
    if t < w or t+w > len(ledger):
        return None
    distance = dist(x[t-1][1], y[t][1])
    if distance > (.15 if direct else .35) + 2/hz:
        return None
    left = _side(x, ledger, t-1, -1, w)
    right = _side(y, ledger, t, 1, w)
    if not left or not right:
        return None
    past, future = left[0], right[0]
    nearby = max(1, round(.2*hz))
    minimum = max(2, round(.4*hz))
    # Chặn nhảy sang một quỹ đạo khác ngay sau mốc chuyển.
    centers = [tuple(median(p[1][axis] for j, p in points if abs(j-start) <= nearby)
                     for axis in (0, 1)) for points, start in ((past, t-1), (future, t))]
    if dist(*centers) > .35 + 2*(nearby+1)/hz:
        return None
    usable = left[1] & right[1]
    if direct:
        usable &= crossing
    usable = {z for z in usable if not any(t-w <= j < t+w for j in warnings.get(z, ()))}
    votes = []
    for pair in combinations(sorted(usable) if mode != "triple" else (), 2):
        anchors = set(pair)
        if pair[0][0] == pair[1][0] or anchors.isdisjoint(crossing):
            continue
        l, r = ([j for j, (s, _) in points if anchors <= s] for points in (past, future))
        if min(len(l), len(r)) < minimum or t-1-l[0] > nearby or r[0]-t > nearby:
            continue
        # Không cộng dồn phiếu sau khi mất một nguồn, kể cả ở xa biên.
        lower = next((j+1 for j in range(t-1, t-w-1, -1)
                      if not anchors <= ledger[j].keys()), t-w)
        upper = next((j for j in range(t, t+w) if not anchors <= ledger[j].keys()), t+w)
        l = [j for j in l if j >= lower]
        r = [j for j in r if j < upper]
        if min(len(l), len(r)) < minimum:
            continue
        votes.append(dict(pair=[list(z) for z in pair], past=len(l), future=len(r),
                          left=l[0], right=r[0]))
    if mode in ("triple", "combined") and len(usable) >= 3:
        # Chỉ dùng chuỗi liền kề mốc chuyển. Một góc bền và hai góc bổ trợ.
        streaks = {}
        for z in sorted(usable):
            def count(name, start, step):
                return next((i for i in range(w) if ledger[start+i*step].get(z) != name), w)
            streaks[z] = (count(a, t-1, -1), count(b, t, 1))
        for triple in combinations(sorted(usable), 3):
            support = [min(streaks[z]) for z in triple]
            if min(support) < max(2, nearby) or max(support) < minimum:
                continue
            votes.append(dict(triple=[list(z) for z in triple],
                              past=min(streaks[z][0] for z in triple),
                              future=min(streaks[z][1] for z in triple),
                              streaks=[list(streaks[z]) for z in triple], left=t-1, right=t))
    if not votes:
        return None
    strength = max(min(v["past"], v["future"]) for v in votes)
    return dict(t=t, old=a, new=b, votes=votes, strength=strength, distance=distance,
                crossing=len(crossing), left=len(past), right=len(future))


def _select(proposals, tracks, hz, split):
    """Một đầu chỉ được ghép một lần. Từ chối tranh chấp hoặc chuỗi lan truyền."""
    groups = defaultdict(list)
    for e in proposals:
        groups[e["old"], e["new"]].append(e)
    # Ghi nhận mọi đối thủ trước khi lọc cặp hòa điểm hoặc nhiều lần chuyển.
    leaving = Counter(a for a, _ in groups)
    arriving = Counter(b for _, b in groups)
    unique = []
    for (a, b), group in groups.items():
        if leaving[a] != 1 or arriving[b] != 1:
            continue
        # Dao động ngắn được xét như một lần chuyển. Hai lần cách xa là mơ hồ.
        if max(e["t"] for e in group)-min(e["t"] for e in group) > hz:
            continue
        rank = lambda e: (e["strength"], e["crossing"], -e["distance"])
        best = max(map(rank, group))
        chosen = [e for e in group if rank(e) == best]
        if len(chosen) == 1:
            unique.append(chosen[0])
    exits = defaultdict(list)
    entries = defaultdict(list)
    for e in unique:
        exits[e["old"]].append(e)
        entries[e["new"]].append(e)

    def credible(name, event, outgoing):
        t = event["t"]
        same, other = (exits, entries) if outgoing else (entries, exits)
        if len(same[name]) != 1:
            return False
        if (arriving if outgoing else leaving)[name] != len(other[name]):
            return False
        if other[name]:
            if not split or len(other[name]) != 1:
                return False
            # A rời nhãn trước, B nhận lại nhãn sau. Không cho A → B → C.
            first, last = exits[name][0]["t"], entries[name][0]["t"]
            return last-first >= 4*hz
        n = sum((j < t) == outgoing for j in tracks[name])
        return n >= 2*hz and 4*n >= 3*len(tracks[name])

    accepted = []
    for e in unique:
        a, b, t = e["old"], e["new"], e["t"]
        if not (credible(a, e, True) and credible(b, e, False)):
            continue
        if t in tracks[a] and t-1 in tracks[b]:
            continue
        first, last = _reach(tracks[a], t-1, -1, hz), _reach(tracks[b], t, 1, hz)
        if t-first < 2*hz or last-t+1 < 2*hz:
            continue
        e.update(first=first, last=last)
        accepted.append(e)
    # Không dựa vào một lần tách khác đã bị bác bỏ.
    while True:
        kept = [e for e in accepted if all(f in accepted for k in (e["old"], e["new"])
                                           for f in exits[k]+entries[k])]
        if len(kept) == len(accepted):
            return sorted(kept, key=lambda e: e["t"])
        accepted = kept


def _reach(track, start, step, hz):
    """Tìm thành phần liên thông từ biên, dừng trước nguồn tái xuất xa."""
    prev = start
    ticks = sorted((j for j in track if step*(j-start) > 0), reverse=step < 0)
    for j in ticks:
        dt = abs(j-prev)
        a, x = track[prev]
        b, y = track[j]
        if dt > hz or a.isdisjoint(b) or dist(x, y) > .55 + 2*dt/hz:
            break
        prev = j
    return prev


def _apply(frames, tracks, events):
    """Nối đúng hai đoạn đã kiểm. Cấp mã riêng nếu phần dư bị chia đôi."""
    incoming, outgoing = {}, {}
    used = set(tracks)
    for e in events:
        a, b, t = e["old"], e["new"], e["t"]
        if a in outgoing or b in incoming or a == b:
            raise ValueError("Trùng đầu nối")
        joined = a
        if min(tracks[a]) < e["first"] or max(tracks[a]) >= t:
            joined = f"ID6:{t}:{a}"
            while joined in used:
                joined = "_" + joined
            used.add(joined)
        outgoing[a] = (t, joined, e["first"])
        incoming[b] = (t, joined, e["last"])
        e["joined"] = joined
        e["linked"] = sum(t <= j <= e["last"] for j in tracks[b])
        e["prefix"] = sum(e["first"] <= j < t for j in tracks[a])
    if any(outgoing[k][0] >= incoming[k][0] for k in outgoing.keys() & incoming.keys()):
        raise ValueError("Nối dây chuyền")
    # Mỗi phần dư chỉ được kế thừa các cạnh đã có ở đầu vào. Sau khi
    # nhấc đoạn giữa, không tự nối đầu còn lại với đuôi cùng tên.
    residuals = {}
    for name in sorted(incoming.keys() | outgoing.keys()):
        previous, active = False, name
        for t in sorted(tracks[name]):
            if ((name in incoming and incoming[name][0] <= t <= incoming[name][2])
                    or (name in outgoing and outgoing[name][2] <= t < outgoing[name][0])):
                if previous:
                    active = None
                continue
            if active is None:
                active = f"ID6:tail:{t}:{name}"
                while active in used:
                    active = "_" + active
                used.add(active)
            previous = True
            residuals[t, name] = active
    result = []
    prior_tick, old_tick = {}, {}
    approved = {(e["t"], e["old"], e["new"]) for e in events}
    for t, frame in enumerate(frames):
        row = []
        for p in frame:
            name = p["id"]
            if name in incoming and incoming[name][0] <= t <= incoming[name][2]:
                name = incoming[name][1]
            elif name in outgoing and outgoing[name][2] <= t < outgoing[name][0]:
                name = outgoing[name][1]
            else:
                name = residuals.get((t, name), name)
            if name in prior_tick:
                last, before = prior_tick[name]
                if (before != p["id"] or old_tick.get(p["id"]) != last) and not (
                        last == t-1 and (t, before, p["id"]) in approved):
                    raise ValueError("Phát sinh liên kết ngoài nhật ký")
            prior_tick[name] = (t, p["id"])
            old_tick[p["id"]] = t
            row.append(dict(p, id=name))
        if len({p["id"] for p in row}) != len(row):
            raise ValueError("Va chạm ID sau nối")
        result.append(row)
    return result


def refine(frames, hz, cuts=(), *, mode="off", protected=()):
    """Mặc định trả nguyên đầu vào. Mỗi lần gọi chỉ nhận một phiên."""
    if mode == "off":
        return frames, []
    if type(hz) is not int or hz <= 0 or mode not in MODES:
        raise ValueError("Nhịp hoặc nhánh không hợp lệ")
    ledger, tracks = _ledger(frames)
    warnings = defaultdict(list)
    for e in cuts:
        z, t = tuple(e["source"]), e["t"]
        if (type(t) is not int or not 0 < t < len(frames)
                or len(z) != 2 or type(z[0]) is not int or type(z[1]) is not str or z not in ledger[t]):
            raise ValueError("Cảnh báo sai phiên")
        warnings[z].append(t)
    proposals = []
    protected = set(protected)
    for t in range(1, len(ledger)):
        left, right = ledger[t-1], ledger[t]
        crossed = defaultdict(set)
        for z in left.keys() & right.keys():
            if left[z] != right[z]:
                crossed[left[z], right[z]].add(z)
        for (a, b), crossing in sorted(crossed.items()):
            if a in protected or b in protected:
                continue
            proof = _evidence(ledger, tracks, t, a, b, crossing, hz, warnings, mode)
            if proof:
                proposals.append(proof)
    events = _select(proposals, tracks, hz, mode == "split")
    return _apply(frames, tracks, events), events
