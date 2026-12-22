"""Luồng Core 2.0 theo phiên từ quan sát đã chiếu tới quỹ đạo, không gọi bộ gán G04."""
from dataclasses import dataclass
from math import isfinite

from . import graph, guidance, observations


@dataclass(frozen=True, slots=True)
class Output:
    frame: int
    groups: tuple
    scores: tuple
    edges: tuple
    solution: object
    hints: dict
    decisions: tuple
    deferred: tuple
    support_centers: tuple

    def evidence(self):
        return [[*g.xy, list(map(list, g.sources)), v] for g, v in zip(self.groups, self.scores, strict=True)]

    def points(self, *, filtered=True):
        return [d.point(smoothed=filtered) for d in self.decisions]


class Pipeline:
    """Một phiên duy nhất. Nếu bước bên ngoài thất bại, phát lại từ checkpoint, không tiến nửa khung."""
    def __init__(self, scope, settings, support):
        self.scope = scope
        self.settings = settings
        self.graph = guidance.GuidedGraph(scope, settings)
        self.manager = guidance.GuidedManager(scope, settings)
        self.support = support
        self.failed = False

    def step(self, frame, data):
        if self.failed:
            raise RuntimeError("Phải phát lại sau khi mất tính toàn vẹn")
        if type(frame) is not int or self.manager.frame != frame:
            raise ValueError("Sai thứ tự khung")
        return self._process(frame, tuple(data))

    def _process(self, frame, data):
        self.failed = True
        hints = self.manager.prepare(frame, data)
        self.graph.hints = hints
        groups, edges, solution = self.graph.step(frame, data)
        # Giữ quy ước tâm trung bình có trọng số tại đầu vào mạng support.
        reference = [graph.fuse(g.members, robust=False) for g in groups]
        logits = tuple(self.support(reference, data))
        if len(logits) != len(groups) or not all(isfinite(v) for v in logits):
            raise ValueError("Sai kết quả lọc")
        live = [g for g, l in zip(groups, logits, strict=True) if l >= 0]
        deferred = [(o, "outside") for o in data if o.sample.xy is None]
        for group, logit in zip(groups, logits, strict=True):
            if logit < 0:
                deferred.extend((o, "support") for o in group.members)
        observations.partition(data, [g.members for g in live], deferred)
        nodes = sorted((o for o in data if o.sample.xy is not None), key=lambda o: o.sample.token)
        disputed = {nodes[i].track for edge in edges if edge.reason == "track_conflict" for i in (edge.i, edge.j)}
        decisions = self.manager.step(frame, live, disputed=disputed)
        if len(live) != len(decisions) or len({d.gid for d in decisions}) != len(live):
            raise ValueError("Vi phạm gán một đối một")
        self.failed = False
        return Output(frame, tuple(groups), logits, tuple(edges), solution, hints, decisions, tuple(deferred),
                      tuple(g.xy for g in reference))
