"""K17. Tách phép đo đặt cạnh, lọc và hợp nhất, không tách khóa nguồn."""
from dataclasses import dataclass, replace
from math import isclose, isfinite

from . import graph, guidance, observations, pipeline, projection


@dataclass(frozen=True, slots=True)
class Route:
    grouping: bool = False
    support: bool = False
    fusion: bool = False

    def __post_init__(self):
        if any(type(v) is not bool for v in (self.grouping, self.support, self.fusion)):
            raise ValueError("Cờ dùng điểm mới phải là boolean")


ROUTES = {"control": Route(), "edges": Route(True), "filter": Route(support=True),
          "center": Route(fusion=True), "edges_filter": Route(True, True),
          "edges_center": Route(True, False, True), "filter_center": Route(False, True, True),
          "views": Route(True, True, True)}


def verify(frame, choices, alternative, weights, *, active):
    """So từng điểm với hai đầu đã khóa, kể cả khi hệ số rơi trúng 0 và 1."""
    observations.unique_frame(frame)
    measured = set()
    for obs, q, alt in zip(frame, choices, alternative, strict=True):
        q.apply(obs, "control")
        if q.reason != projection.SWAP or not active:
            if obs != alt:
                raise ValueError("Can thiệp ngoài tập đủ điều kiện")
            continue
        key = obs.sample.token
        measured.add(key)
        w = weights.get(key)
        if type(w) not in (int, float) or not 0 <= w <= 1 or alt.sample.xy is None:
            raise ValueError("Hệ số hoặc điểm không hợp lệ")
        if (obs != replace(alt, sample=replace(alt.sample, xy=obs.sample.xy)) or
                any(not isclose((1-w)*a+w*b, x, rel_tol=1e-12, abs_tol=1e-12)
                    for a, b, x in zip(q.adjusted, q.visible, alt.sample.xy, strict=True))):
            raise ValueError("Nội suy sai điểm hoặc đổi nguồn")
    if measured != weights.keys():
        raise ValueError("Dư hệ số")


def recenter(groups, data, robust):
    """Đổi cách đo trong cùng tập thành viên và cùng thứ tự."""
    by_token = {o.sample.token: o for o in data}
    revised = []
    for group in groups:
        members = tuple(by_token[s] for s in group.sources)
        for raw, new in zip(group.members, members, strict=True):
            if (raw.observation_id != new.observation_id or raw.tracklet_id != new.tracklet_id
                    or raw.sample.box != new.sample.box or raw.previous != new.previous):
                raise ValueError("Tâm thuộc nguồn khác")
        revised.append(graph.fuse(members, robust=robust))
    observations.partition(data, [g.members for g in revised],
                           [(o, "outside") for o in data if o.sample.xy is None])
    return revised


class Pipeline:
    """G và S không nhận bất kỳ ID nào của F. Mỗi đối tượng chỉ xử lý một phiên."""
    def __init__(self, scope, route, support, *, graph_engine=None):
        if not isinstance(route, Route):
            raise ValueError("Thiếu cấu hình")
        self.scope = scope
        self.route = route
        self.support = support
        self.graph = graph_engine if graph_engine is not None else graph.Graph(scope)
        self.manager = guidance.GuidedManager(scope, guidance.Guidance(False, False, False))
        self.failed = False

    def step(self, t, frame, choices, alternative, weights):
        if self.failed:
            raise RuntimeError("Phiên đã dừng do mất toàn vẹn")
        if type(t) is not int or self.manager.frame != t:
            raise ValueError("Sai đồng hồ")
        self.failed = True
        r = self.route
        verify(frame, choices, alternative, weights, active=r != ROUTES["control"])
        spatial = alternative if r.grouping else frame
        filtered = alternative if r.support else frame
        target = alternative if r.fusion else frame
        hints = self.manager.prepare(t, target)
        groups, edges, solution = self.graph.step(t, spatial)
        if hints:
            raise ValueError("Không cho phép gợi ý ID tác động lên phân hoạch")
        centers = recenter(groups, filtered, False)
        merged = groups if r.grouping == r.fusion else recenter(groups, target, True)
        logits = tuple(self.support(centers, filtered))
        if len(logits) != len(groups) or not all(map(isfinite, logits)):
            raise ValueError("Logit thiếu hoặc không hữu hạn")
        live = [g for g, score in zip(merged, logits, strict=True) if score >= 0]
        deferred = [(o, "outside") for o in target if o.sample.xy is None]
        deferred.extend((o, "support") for g, v in zip(merged, logits, strict=True) if v < 0 for o in g.members)
        observations.partition(target, [g.members for g in live], deferred)
        decisions = self.manager.step(t, live)
        if len(decisions) != len(live) or len({d.gid for d in decisions}) != len(live):
            raise ValueError("Mất ràng buộc một đối một")
        result = pipeline.Output(t, tuple(merged), logits, tuple(edges), solution, hints, decisions,
                                 tuple(deferred), tuple(g.xy for g in centers))
        self.failed = False
        return target, result
