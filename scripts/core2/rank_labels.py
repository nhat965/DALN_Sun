"""Dùng nhãn chỉ khi học trên phiên nguồn hoặc đánh giá sau niêm phong."""
from collections import Counter, defaultdict


def assess(parts, hits, votes):
    labels, stats = {}, Counter()
    for i, part in enumerate(parts):
        found = [hits[p.tick][p.slot] for p in part.points if p.slot in hits[p.tick]]
        witnesses = {votes[p.tick][s] for p in part.points for s in p.sources if s in votes[p.tick]}
        stats["parts"] += 1
        if len(found) < 2 or 2*len(found) < len(part.points):
            stats["fewHits"] += 1
        elif len(set(found)) > 1:
            stats["mixedFloor"] += 1
        elif not witnesses:
            stats["unvoted"] += 1
        elif witnesses != set(found):
            stats["conflict"] += 1
        else:
            stats["eligible"] += 1
            labels[i] = found[0]
    return labels, stats


def links(edges, labels):
    return {pair: int(labels[i] == labels[j]) for pair in edges
            for i, j in [pair] if i in labels and j in labels}


def contrasts(pairs):
    """Cặp cạnh cùng đầu hoặc cùng cuối, không thêm so sánh nếu một phía chưa biết."""
    sides = defaultdict(lambda: ([], []))
    for key, correct in pairs.items():
        for end, node in enumerate(key):
            sides[end, node][correct].append(key)
    for negative, positive in sides.values():
        for a in positive:
            for b in negative:
                yield a, b, .5/(len(positive)*len(negative))


def successors(parts, labels, hz):
    """Đích gần nhất có phiếu của cùng người trong cửa sổ, không dùng mã số dự đoán."""
    groups = defaultdict(list)
    for i, owner in labels.items():
        groups[owner].append(i)
    for path in groups.values():
        for i, j in zip(path, path[1:]):
            if 0 < parts[j].first-parts[i].last <= 3*hz:
                yield i, j
