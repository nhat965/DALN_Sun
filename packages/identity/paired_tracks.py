"""Đoạn hai nhóm nguồn ổn định xuyên thời gian. Chỉ dùng trong một phiên."""
from itertools import combinations
from math import dist
from statistics import median

from .split_interval import _prepare
from .view_hypotheses import keys, xy


def runs(frames):
    """Không chọn theo nhãn, khoảng cách hay tên camera. Chỉ ghép góc rời nhau."""
    _prepare(frames)
    active = {}
    for t, row in enumerate(frames):
        cache = [(p["id"], keys(p), {c for c,_ in keys(p)}) for p in row]
        following = {}
        for i, j in combinations(range(len(row)), 2):
            if not cache[i][2].isdisjoint(cache[j][2]):
                continue
            a, b = sorted((i,j),key=lambda k:(-len(cache[k][1]),tuple(sorted(cache[k][1]))))
            token = (cache[a][:2],cache[b][:2])
            segment = active.pop(token, [])
            segment.append((t,a,b))
            following[token] = segment
        yield from active.values()
        active = following
    yield from active.values()


def geometry(frames, segment):
    offsets = []
    for t, i, j in segment:
        left, right = xy(frames[t][i]), xy(frames[t][j])
        offsets.append(tuple(b-a for a,b in zip(left,right)))
    center = tuple(median(v) for v in zip(*offsets))
    return max(dist(v,(0,0)) for v in offsets), max(dist(v,center) for v in offsets)


def support(frames, segment, hz):
    """Số khung lân cận có toàn bộ khóa cùng xuất hiện trong một nhóm."""
    t,i,j = segment[0]
    end = segment[-1][0]+1
    tokens = keys(frames[t][i]) | keys(frames[t][j])
    def count(ticks):
        return sum(any(tokens <= keys(p) for p in frames[k]) for k in ticks)
    return (count(range(max(0,t-hz),t)), count(range(end,min(len(frames),end+hz))))
