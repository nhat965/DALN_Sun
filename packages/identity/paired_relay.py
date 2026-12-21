"""T15 · Phân công tối ưu hai quỹ đạo tại biên neo đa góc, chỉ nghiên cứu."""
from collections import defaultdict
from math import dist, isclose

from . import anchor_relay, tracklet_boundary as boundary


def _transition(left, right, tracks, previous, cuts, hz, ledger):
    """Chỉ tạo cạnh mới nếu có khóa chung không bị ngắt và đủ gần."""
    i, a = left
    j, b = right
    s, x = tracks[a][i]
    u, y = tracks[b][j]
    dt = j-i
    radius = .15 + 2*dt/hz
    distance = dist(x, y)
    shared = sorted(z for z in s & u if not any(i < k <= j for k in cuts.get(z, ())))
    changed = previous[right] != left
    if changed and dt > 1:
        # Trên một cạnh mới, khóa đã hiện giữa hai mốc không thể làm neo trực tiếp.
        shared = [z for z in shared if not any(z in ledger[h] for h in range(i+1,j))]
    if changed and (not shared or dt > hz or distance > radius):
        return None
    # Một cạnh tốn tối đa hai đơn vị. Cộng chi phí mất nhịp cho từng mốc trống.
    cost = min(1., distance/radius) + 1 - len(shared)/len(s | u) + (dt-1)/hz
    event = dict(before=list(left), after=list(right), distance=distance,
                 common=[list(z) for z in shared]) if changed else None
    return cost, event


def _solve(e, tracks, cuts, hz, mode, ledger):
    a, b, t = e["old"], e["new"], e["t"]
    pair = (a, b)
    start = t - 2*hz
    stop = t + 2*hz
    # Vùng cần tối ưu và cả hai cạnh kề. Phần đuôi luôn giữ nguyên thứ tự.
    previous, first, end = {}, [], stop
    for k in pair:
        before = None
        future = []
        for j in sorted(tracks[k]):
            previous[j,k], before = before, (j,k)
            if j >= stop:
                future.append(j)
        if future:
            end = max(end, future[0]+1)
        first.append(max(((j,k) for j in tracks[k] if j < start), default=None))

    # Trạng thái là lần xuất hiện cuối cùng trên từng nhánh.
    states = {tuple(first): (0., (), (), False)}
    control = 0.
    for j in sorted(set(tracks[a]) | set(tracks[b])):
        if j < start or j >= end:
            continue
        points = [(j,k) for k in pair if j in tracks[k]]
        for p in points:
            if previous[p] is not None:
                control += _transition(previous[p], p, tracks, previous, cuts, hz, ledger)[0]
        options = (int(j >= t),) if mode == "swap" or j >= stop else (0, 1)
        following = {}
        for state, (cost, path, changes, tied) in states.items():
            for swap in options:
                last, value, additions = list(state), cost, ()
                for p in points:
                    idx = pair.index(p[1]) ^ swap
                    if last[idx] is not None:
                        link = _transition(last[idx], p, tracks, previous, cuts, hz, ledger)
                        if link is None:
                            break
                        value += link[0]
                        if link[1]:
                            additions += (dict(link[1], owner=pair[idx]),)
                    last[idx] = p
                else:
                    key = tuple(last)
                    best = following.get(key)
                    if best is not None and isclose(best[0], value, abs_tol=1e-9):
                        following[key] = (*best[:3], True)
                    elif best is None or value < best[0]:
                        following[key] = (value, path+((j,swap),), changes+additions, tied)
        if not following:
            return None
        states = following

    ranked = sorted(states.values(), key=lambda v: v[0])
    score, path, changed, tie = ranked[0]
    if tie or (len(ranked)>1 and isclose(ranked[1][0], score, abs_tol=1e-9)):
        return None
    # Không đổi nhãn nếu không còn cạnh chuyển từ A sang B trên nhánh A.
    if score >= control-1e-9 or not any(edge["before"][1] == a and edge["after"][1] == b
                                      and edge["owner"] == a for edge in changed):
        return None
    swaps = {j for j,swapped in path if swapped and j < stop}
    swaps.update(j for k in pair for j in tracks[k] if j >= stop)
    return swaps, dict(t=t, old=a, new=b, score=score, control=control, edges=list(changed),
                       beforeTail=sorted(j for j in swaps if j < stop), tailFrom=stop)


def refine(frames, hz, warnings=(), *, mode="off", protected=(), local=None):
    if mode == "off":
        return frames, []
    if mode not in ("swap", "flow"):
        raise ValueError("Sai cấu hình")
    warnings = tuple(warnings)
    _, proposals = anchor_relay.refine(frames, hz, warnings, mode="long", protected=protected)
    if not proposals:
        return frames, []
    ledger, tracks = boundary._ledger(frames)
    cuts = defaultdict(list)
    for event in warnings:
        cuts[tuple(event["source"])].append(event["t"])
    used, changes, logs = set(), {}, []
    for e in proposals:
        a, b = e["old"], e["new"]
        if used.intersection((a,b)):
            raise ValueError("Nối dây chuyền")
        used.update((a,b))
        chosen = _solve(e, tracks, cuts, hz, mode, ledger)
        if chosen is None:
            continue
        swaps, log = chosen
        logs.append(log)
        for j in swaps:
            changes[j,a] = b
            changes[j,b] = a
    out = [[dict(p, id=changes.get((j,p["id"]),p["id"])) for p in row]
           for j,row in enumerate(frames)]
    boundary._ledger(out)
    return out, logs
