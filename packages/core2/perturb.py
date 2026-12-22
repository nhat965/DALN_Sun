"""Nhiễu kiểm thử sau local. Mọi khung vẫn có chỉ số gốc, không sửa bản ghi camera."""
from dataclasses import dataclass, replace
from math import dist, isfinite
from random import Random
from statistics import median

from .observations import Ledger


@dataclass(frozen=True)
class Intervention:
    off: tuple = ()
    camera: int | None = None
    shift: int = 0
    dx: float = 0.
    dy: float = 0.
    dropout: float = 0.
    blind: bool = False
    seed: int = 22012

    def validate(self, scope):
        if (len(self.off) != len(set(self.off)) or not set(self.off) <= set(scope.cameras)
                or type(self.shift) is not int or not 0 <= self.dropout <= 1 or type(self.blind) is not bool
                or any(not isfinite(x) for x in (self.dx, self.dy))
                or (self.camera is not None and self.camera not in scope.cameras)
                or ((self.shift or self.dx or self.dy) and self.camera is None)):
            raise ValueError("Sai kịch bản nhiễu")
        return self

    def origin(self, tick, cam):
        """Dịch dương làm nguồn trễ. Chưa có khung đầu hoặc cuối thì để thiếu."""
        return tick - self.shift if cam == self.camera else tick


def batches(samples, scope, case, stats):
    case.validate(scope)
    rng = Random(case.seed)
    ledger = Ledger(scope)
    center = None
    for i, row in enumerate(samples):
        stage = [(i, s) for s in row if not case.shift or s.camera != case.camera]
        if case.shift:
            j = case.origin(i, case.camera)
            n = len(stage)
            if 0 <= j < len(samples):
                stage.extend((j, s) for s in samples[j] if s.camera == case.camera)
            else:
                stats["outsideTime"] += 1
            stats["shifted"] += len(stage)-n
        phase = i % (10*scope.fps)
        if case.blind and phase == 5*scope.fps:
            xy = [s.xy for _, s in stage if s.xy is not None]
            center = tuple(median(v) for v in zip(*xy)) if xy else None
        if phase == 6*scope.fps:
            center = None
        observed, keys = [], []
        stats["original"] += len(row)
        stats["afterClock"] += len(stage)
        for t, s in sorted(stage, key=lambda pair: pair[1].token):
            if s.camera in case.off:
                stats["off"] += 1
                continue
            if case.dropout and rng.random() < case.dropout:
                stats["dropout"] += 1
                continue
            if s.xy is not None:
                if center and dist(s.xy, center) < 1.25:
                    stats["occluded"] += 1
                    continue
                if s.camera == case.camera and (case.dx or case.dy):
                    s = replace(s, xy=(s.xy[0]+case.dx, s.xy[1]+case.dy))
                    stats["transformed"] += 1
            observed.append(s)
            keys.append((t, s.camera, s.local, s.detection))
        stats["read"] += len(observed)
        yield ledger.accept(scope, scope.first_frame+i, observed), keys
    if stats["afterClock"] != stats["read"] + stats["off"] + stats["dropout"] + stats["occluded"]:
        raise ValueError("Sai tổng quan sát sau nhiễu")
