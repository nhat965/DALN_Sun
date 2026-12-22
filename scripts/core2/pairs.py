"""Phân tích sau niêm phong. Phiếu hộp D16 là bằng chứng từng phần."""
from collections import Counter, defaultdict
from itertools import combinations


def ratio(num, den):
    return num / den if den else None


def outcome(blocks, tags):
    pairs, known, groups = set(), set(), defaultdict(set)
    seen, mixed, evaluated = set(), 0, 0
    for i, g in enumerate(blocks):
        voted = []
        cameras = set()
        for z in g:
            if z in seen or z[0] in cameras:
                raise ValueError("Lặp nguồn hoặc camera")
            cameras.add(z[0])
            seen.add(z)
            if z in tags:
                voted.append(z)
                groups[tags[z]].add(i)
        known.update(voted)
        pairs.update(combinations(sorted(voted), 2))
        evaluated += int(len(voted) >= 2)
        mixed += int(len({tags[z] for z in voted}) > 1)
    return seen, known, pairs, mixed, evaluated, sum(len(g) > 1 for g in groups.values())


class PairAudit:
    """Mẫu số giữ cố định ở tập cặp tương hỗ có phép chiếu trước support."""
    def __init__(self):
        self.c = Counter()
        self.cameras = defaultdict(Counter)

    def add(self, blocks, original, universe, tags):
        total = set(universe)
        permitted = {z: actor for z, actor in tags.items() if z in total}
        counts = Counter(permitted.values())
        same = sum(n*(n-1)//2 for n in counts.values())
        seen, known, proposed, mixed, voted, split = outcome(blocks, permitted)
        start, _, old, _, _, _ = outcome(original, permitted)
        if not seen <= total or not start <= total:
            raise ValueError("Có nguồn ngoài mẫu số đầu vào")
        correct = {pair for pair in proposed if permitted[pair[0]] == permitted[pair[1]]}
        bad = proposed - correct
        ref_bad = {pair for pair in old if permitted[pair[0]] != permitted[pair[1]]}
        suppressed = old - proposed
        both = {(u, v) for u, v in suppressed if u in known and v in known}
        self.c.update(dict(
            tp=len(correct), fp=len(bad), fn=same-len(correct), groups=len(blocks),
            sourceTotal=len(total), sourceKept=len(seen), knownTotal=len(permitted),
            knownKept=len(known), strictMixed=mixed, twoVotes=voted, splitTicks=split,
            actorTicks=sum(n >= 2 for n in counts.values()), baselineBad=len(ref_bad),
            removed=len(suppressed), badRemoved=len(ref_bad - bad), newBad=len(bad - ref_bad),
            badSeparated=len(both & ref_bad), separated=len(both)))
        for token in total:
            d = self.cameras[token[0]]
            d["projected"] += 1
            d["kept"] += int(token in seen)
            d["voted"] += int(token in permitted)
            d["keptVoted"] += int(token in known)

    def report(self):
        z = self.c
        return dict(z, cameras=dict(self.cameras), precision=ratio(z["tp"], z["tp"]+z["fp"]),
                    recall=ratio(z["tp"], z["tp"]+z["fn"]),
                    mixedRate=ratio(z["strictMixed"], z["twoVotes"]),
                    splitRate=ratio(z["splitTicks"], z["actorTicks"]),
                    rejectionPrecision=ratio(z["badRemoved"], z["removed"]),
                    rejectionRecall=ratio(z["badRemoved"], z["baselineBad"]),
                    intactSeparationPrecision=ratio(z["badSeparated"], z["separated"]),
                    intactSeparationRecall=ratio(z["badSeparated"], z["baselineBad"]),
                    votedRetention=ratio(z["knownKept"], z["knownTotal"]),
                    retention=ratio(z["sourceKept"], z["sourceTotal"]))
