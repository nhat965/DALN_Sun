"""T48 · Xử lý cả đoạn theo các bộ ba khóa camera, chỉ trong cùng một phiên."""
from collections import Counter, defaultdict
from itertools import groupby, permutations
from math import dist

from .tracklet_boundary import _ledger
from .view_hypotheses import keys, xy
from . import independent_fusion as fusion

MODES = ("one_side", "once", "island", "island_once", "covered", "bookend", "recent", "unused")


def _candidate(row):
    for i, p in enumerate(row):
        if len(p["sources"]) != 2:
            continue
        x, y = sorted(keys(p))
        near = [j for j,q in enumerate(row) if j != i and len(q["sources"]) >= 2
                and dist(xy(p), xy(q)) <= .82]
        for a,b in permutations(near,2):
            g, h = keys(row[a]), keys(row[b])
            c, d = dict(g), dict(h)
            if (x[0] in c or y[0] in d or x[0] not in d or y[0] not in c
                    or not c.keys() & d.keys() or dist(xy(row[a]), xy(row[b])) <= .5):
                continue
            yield ((x,g), (y,h)), (i,a,b)


def _sides(frames, idx, t, step, signature, hz, mode):
    support = []
    visible = 0
    for span in range(1, hz+1):
        j = t + span*step
        if not 0 <= j < len(frames):
            break
        anchors = []
        for source, core in signature:
            if source not in idx[j] or not core <= idx[j].keys():
                break
            ids = {idx[j][z] for z in core}
            if len(ids) != 1:
                break
            anchors.append(next(iter(ids)))
        if len(set(anchors)) != 2:
            break
        p, q = (frames[j][k] for k in anchors)
        if dist(xy(p), xy(q)) <= .5:
            break
        visible += 1
        if all(idx[j][z] == a for (z, _), a in zip(signature, anchors)):
            support.append(j)
        elif mode == "runs":
            break
    minimum = 1 if mode == "once" else max(2, round(.15*hz))
    if len(support) < minimum or mode == "majority" and len(support)*2 <= visible:
        return []
    if abs(support[0]-t) > (1 if mode in ("adjacent","runs","once") else max(1,round(.4*hz))):
        return []
    return support


def _plan(frames, idx, signature, segment, hz, mode):
    start, end = segment[0][0], segment[-1][0]
    if end-start+1 > hz:
        return []
    past = _sides(frames, idx, start, -1, signature, hz, mode)
    future = _sides(frames, idx, end, 1, signature, hz, mode)
    if not (past and future) and not (mode == "one_side" and (past or future)):
        return []
    left = past[0] if past else start
    right = future[0] if future else end
    if right <= left:
        return []
    plan = []
    for t, (origin, *targets) in segment:
        moves = []
        for (source, core), n in zip(signature, targets, strict=True):
            positions = [xy(frames[j][idx[j][min(core)]]) for j in (left, right)]
            if dist(*positions) > .25+2*(right-left)/hz:
                return []
            center = tuple(((right-t)*u+(t-left)*v)/(right-left) for u,v in zip(*positions))
            if dist(center, xy(frames[t][n])) > .32:
                return []
            moves.append(dict(source=list(source),target=n,left=left,right=right,foot=None,
                              error=None,supportTicks=sorted(past+future)))
        plan.append(dict(t=t,origin=origin,moves=moves))
    return plan


def _protected(frames, events, hz, mode):
    positions = [{p["id"]:p for p in row} for row in frames]
    by_owner = defaultdict(dict)
    for e in events:
        t = e["t"]
        by_owner[frames[t][e["origin"]]["id"]][t] = e
    removed = {(t,name) for name,ticks in by_owner.items() for t in ticks}
    keep = []
    for name, mapping in by_owner.items():
        for _, cluster in groupby(enumerate(sorted(mapping)), lambda p:p[1]-p[0]):
            ticks = [t for _, t in cluster]
            lo, hi = ticks[0]-1, ticks[-1]+1
            if lo < 0 or hi >= len(frames) or name in positions[lo] or name in positions[hi]:
                continue
            if mode in ("recent","unused"):
                width = hz if mode == "recent" else 10*hz
                if any(name in row for row in positions[max(0,lo+1-width):lo]):
                    continue
            block = [mapping[t] for t in ticks]
            if mode not in ("island","island_once"):
                def safe(e, m):
                    k = frames[e["t"]][m["target"]]["id"]
                    if any(k not in positions[t] or (t,k) in removed for t in range(lo, hi+1)):
                        return False
                    if mode == "bookend" and any(tuple(m["source"]) not in keys(positions[t][k])
                                                  for t in (lo,hi)):
                        return False
                    return True
                if not all(safe(e,m) for e in block for m in e["moves"]):
                    continue
            keep.extend(block)
    return keep


def refine(frames, hz, *, mode="off"):
    if mode == "off":
        return frames, []
    if type(hz) is not int or hz <= 0 or mode not in MODES:
        raise ValueError("Nhịp hoặc chế độ sai")
    branch = "once" if mode in ("once","island_once") else "one_side"
    _ledger(frames)
    idx = fusion._prepare(frames)
    clusters = defaultdict(list)
    for t, row in enumerate(frames):
        for signature, points in _candidate(row):
            clusters[signature].append((t, points))
    plans, counts = [], Counter()
    for sig, matches in clusters.items():
        for _, items in groupby(enumerate(matches), lambda p:p[1][0]-p[0]):
            segment = [item for _, item in items]
            plan = _plan(frames, idx, sig, segment, hz, branch)
            if not plan:
                continue
            touched = {(t, i) for t, points in segment for i in points}
            counts.update(touched)
            plans.append((touched, plan))
    removed = {(e["t"],e["origin"]) for _, events in plans for e in events}
    eligible = []
    for points, events in plans:
        if any(counts[r] != 1 for r in points):
            continue
        if any((j, idx[j][tuple(m["source"])]) in removed
               for e in events for m in e["moves"] for j in m["supportTicks"]):
            continue
        eligible.append(events)
    # Một đoạn có thể đi qua nhiều ID cho. Khi một chủ bị loại, loại cả
    # đoạn và kiểm lại hai biên của các chủ còn lại, kể cả đoạn kế bên.
    accepted = [e for events in eligible for e in events]
    while accepted and mode not in ("one_side", "once"):
        kept = {(e["t"], e["origin"]) for e in _protected(frames, accepted, hz, mode)}
        if len(kept) == len(accepted):
            break
        eligible = [events for events in eligible
                    if all((e["t"], e["origin"]) in kept for e in events)]
        accepted = [e for events in eligible for e in events]
    return fusion.combine(frames, accepted, [], enabled=True)
