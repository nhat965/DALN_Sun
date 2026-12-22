"""EXT-D1. Ghi nhận cạnh thật trước gán, chỉ xuất các tổng đã đối soát sau niêm phong."""
from collections import Counter
from math import hypot

from . import pairs, pair_index, transfer_engine as engine, transfer_eval as scoring


class Probe(engine.identity.Manager):
    """Không thay đổi điểm hay thứ tự ứng viên. Một byte trên một cặp hai mốc kề."""
    ALLOWED, SHARED, VOTED, OWNED, CONTESTED, OUTSIDE, TIME = (1, 2, 4, 8, 16, 32, 64)

    def _candidate(self, t, track, group, votes, owners):
        value = super()._candidate(t, track, group, votes, owners)
        if track.last == t-1:
            keys = self._keys(group)
            dt = 1/self.scope.fps
            x, y = track.predict(dt, self.cfg)
            residual = hypot(group.xy[0]-x, group.xy[1]-y)
            cov = group.covariance + track.covariance
            limit = min(.70, max(.25, cov.radius(1.75))) + self.cfg.speed*dt
            status = ((self.ALLOWED if value is not None else 0)
                      | (self.SHARED if track.history[-1][2].intersection(keys) else 0)
                      | (self.VOTED if any(votes[k] for k in keys) else 0)
                      | (self.OWNED if any(owners.get(k) == track.gid for k in keys) else 0)
                      | (self.CONTESTED if any(k in owners and owners[k] != track.gid for k in keys) else 0)
                      | (self.OUTSIDE if residual > limit else 0) | (self.TIME if dt > .25 else 0))
            self.candidates[self.index[id(group)]][self.previous[track.gid]] = status
            self.checks += 1
        return value

    def trace(self, t, groups, prior):
        self.index = {id(g):i for i,g in enumerate(groups)}
        self.previous = {p["id"]:i for i,p in enumerate(prior)}
        self.checks = 0
        self.candidates = [bytearray(len(prior)) for _ in groups]
        decisions = self.step(t,groups)
        if (len(self.index) != len(groups) or self.checks != len(prior)*len(groups)
                or any(d.group is not g for d,g in zip(decisions,groups,strict=True))):
            raise ValueError("Bỏ sót cạnh kề hoặc đảo nhóm")
        return decisions, (self.candidates, tuple(d.action for d in decisions), len(self._owners))


def category(mask):
    """Ưu tiên khoảng cách trước chính sách thiếu bằng chứng. Không suy diễn nguyên nhân vật lý."""
    if mask & Probe.ALLOWED:
        if mask & Probe.OUTSIDE:
            raise ValueError("Cạnh ngoài bán kính vẫn được chọn")
        return "available"
    if mask & Probe.OUTSIDE:
        return "outside"
    if mask & Probe.TIME and not mask & (Probe.SHARED | Probe.VOTED | Probe.OWNED):
        return "noSupportLongStep"
    if mask & Probe.CONTESTED and not mask & (Probe.SHARED | Probe.OWNED):
        return "contested"
    return "otherRejected"


def explain(rows, trace, truth, inside, metric):
    counts, reasons = Counter(), Counter()
    before = {}
    for t,(frame, log, actual) in enumerate(zip(rows, trace, truth, strict=True)):
        edges, actions, owners = log
        counts["framesWithOwners"] += int(owners > 0)
        idx = [j for j,p in enumerate(frame) if inside(p)]
        hits = scoring.core30_train.matches([frame[j] for j in idx], actual, t)
        after = {a:idx[j] for j,a in hits.items()}
        current = {p["id"] for p in frame}
        for actor in after.keys() & before.keys():
            i, j = before[actor], after[actor]
            gid = rows[t-1][i]["id"]
            mask = edges[j][i]
            counts["opportunities"] += 1
            counts["noShared"] += int(not mask & Probe.SHARED)
            if gid == frame[j]["id"]:
                if not mask & Probe.ALLOWED:
                    raise ValueError("Gán một cạnh bị cấm")
                continue
            reasons[category(mask)] += 1
            counts["switched"] += 1
            counts["switchedNoShared"] += int(not mask & Probe.SHARED)
            counts["previousAssignedElsewhere"] += int(gid in current)
            counts["newIdentity"] += int(actions[j] == "new")
            counts["contested"] += int(bool(mask & Probe.CONTESTED))
            counts["availableButAssignedElsewhere"] += int(gid in current and bool(mask & Probe.ALLOWED))
        before = after
    if (metric["switches"] != reasons.total() or metric["adjacent"] != counts["opportunities"]
            or counts["switched"] != reasons.total()):
        raise ValueError("Không khép số đổi hoặc số cơ hội")
    return dict(counts, reasons=reasons)


def camera_boxes(labels, cameras):
    boxes = {c:{} for c in cameras}
    for p in labels:
        actor = str(p["personID"])
        seen = set()
        for v in p["views"]:
            c = v["viewNum"]+1
            if c not in boxes or c in seen:
                raise ValueError("Góc thừa hoặc lặp")
            seen.add(c)
            l,t,r,b = (v[k]/3 for k in ("xmin","ymin","xmax","ymax"))
            if min(r,640) > max(0,l) and min(b,360) > max(0,t):
                if actor in boxes[c]:
                    raise ValueError("Hai hộp cùng người cùng góc")
                boxes[c][actor] = l,t,r,b
    return boxes


def ballot_audit(legacy, graph, streams, labels, data):
    """Bỏ phiếu trên mọi hộp local trong từng góc. Mẫu số đánh giá là nguồn có phép chiếu."""
    audit = {k:{m:pairs.PairAudit() for m in ("legacy","graph")} for k in ("mutual","stable")}
    for t,(a,b,gt,frame) in enumerate(zip(legacy,graph,labels,data,strict=True)):
        boxes = camera_boxes(gt,streams)
        tags, stable = {}, {}
        for c,(local,_) in streams.items():
            votes, quality = pair_index.ballot_table(local[t],boxes[c])
            for k,actor in votes.items():
                tags[c,k] = actor
                if quality[k] == "stable":
                    stable[c,k] = actor
        old, new = ([[tuple(z) for z in p["sources"]] for p in row] for row in (a,b))
        total = {z for z,o in frame.items() if o.sample.xy is not None}
        for arm,blocks in (("legacy",old),("graph",new)):
            if {z for group in blocks for z in group} != total:
                raise ValueError("Đổi tập nguồn")
            for kind,bank in (("mutual",tags),("stable",stable)):
                audit[kind][arm].add(blocks,old,total,bank)
    return {k:{m:q.report() for m,q in group.items()} for k,group in audit.items()}
