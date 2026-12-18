"""Immutable, session-scoped observations and propagation of ground-plane uncertainty."""
from collections.abc import Iterable
from dataclasses import dataclass
import json
import math
from numbers import Integral, Real

import numpy as np


def _label(value: str, name: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"{name} must be a nonempty string")
    value.encode("utf-8")  # Reject unpaired UTF-16 surrogates before JSON encoding.
    return value


def _index(value: int, name: str) -> int:
    if isinstance(value, bool) or not isinstance(value, Integral) or value < 0:
        raise ValueError(f"{name} must be a nonnegative integer")
    return int(value)


def observation_id(session: str, camera: str, epoch: int, frame: int, detection: int) -> str:
    """Encode the full source key, independent of local track IDs and tracker decisions."""
    key = (_label(session, "session"), _label(camera, "camera"), _index(epoch, "epoch"),
           _index(frame, "frame"), _index(detection, "detection"))
    return json.dumps(key, separators=(",", ":"))


def _number(value: Real, name: str) -> float:
    if isinstance(value, bool) or not isinstance(value, Real) or not math.isfinite(value):
        raise ValueError(f"{name} must be a finite number")
    return float(value)


def _vector(values, length: int, name: str) -> tuple[float, ...]:
    if not isinstance(values, (tuple, list, np.ndarray)) or np.ndim(values) != 1 or len(values) != length:
        raise ValueError(f"{name} must have {length} components")
    return tuple(_number(v, name) for v in values)


def _valid_cov(xx: float, cross: float, yy: float, *, strict: bool) -> bool:
    if xx < 0 or yy < 0:
        return False
    if not cross:
        return not strict or (xx > 0 and yy > 0)
    # Compare exact products at the singular boundary without overflow or sqrt rounding.
    a, b = xx.as_integer_ratio()
    c, d = cross.as_integer_ratio()
    e, f = yy.as_integer_ratio()
    determinant = a * e * d * d - c * c * b * f
    return determinant > 0 if strict else determinant >= 0


@dataclass(frozen=True, slots=True)
class Observation:
    """A detection at normalized seconds t, with pixel XYXY and optional metric XY.

    Ground covariance is (xx, xy, yy) in m². The local token is meaningful only
    within the same session, camera and stream epoch. Clock validity is explicit.
    """
    uid: str
    session: str
    camera: str
    epoch: int
    t: float
    box: tuple[float, float, float, float]
    confidence: float
    xy: tuple[float, float] | None = None
    cov: tuple[float, float, float] | None = None
    clock_verified: bool = False
    local: str | None = None

    def __post_init__(self) -> None:
        for name in ("uid", "session", "camera"):
            _label(getattr(self, name), name)
        if self.local is not None:
            _label(self.local, "local")
        if type(self.clock_verified) is not bool:
            raise ValueError("clock_verified must be a boolean")
        epoch = _index(self.epoch, "epoch")
        t = _number(self.t, "t")
        confidence = _number(self.confidence, "confidence")
        if t < 0 or not 0 <= confidence <= 1:
            raise ValueError("Expected nonnegative seconds and confidence in [0,1]")
        box = _vector(self.box, 4, "box")
        if box[0] >= box[2] or box[1] >= box[3]:
            raise ValueError("Expected positive-area XYXY box")
        if (self.xy is None) != (self.cov is None):
            raise ValueError("Floor coordinates and covariance must be supplied together")
        if self.xy is not None:
            xy = _vector(self.xy, 2, "xy")
            xx, cross, yy = _vector(self.cov, 3, "cov")
            if not _valid_cov(xx, cross, yy, strict=True):
                raise ValueError("Ground covariance must be positive definite")
            object.__setattr__(self, "xy", xy)
            object.__setattr__(self, "cov", (xx, cross, yy))
        # Snapshot mutable detector output before exposing the frozen object.
        object.__setattr__(self, "epoch", epoch)
        object.__setattr__(self, "t", t)
        object.__setattr__(self, "box", box)
        object.__setattr__(self, "confidence", confidence)


def validate_batch(obs: Iterable[Observation]) -> tuple[Observation, ...]:
    """Validate one session without reordering or assuming synchronized camera clocks."""
    rows = tuple(obs)
    seen = set()
    for row in rows:
        if not isinstance(row, Observation):
            raise ValueError("Expected observations")
        if row.session != rows[0].session:
            raise ValueError("Mixed sessions")
        if row.uid in seen:
            raise ValueError("Duplicate observation uid")
        seen.add(row.uid)
    return rows


def _matrix(values, name: str) -> np.ndarray:
    raw = np.asarray(values, dtype=object)
    if raw.shape != (2, 2):
        raise ValueError(f"{name} must be 2x2")
    data = np.array([_number(v, name) for v in raw.flat]).reshape(2, 2)
    if name != "jacobian":
        xx, cross, other, yy = data.flat
        if cross != other or not _valid_cov(xx, cross, yy, strict=False):
            raise ValueError(f"{name} must be symmetric positive semidefinite")
    return data


def project_covariance(jacobian, pixel_cov, cal_cov, time_cov) -> tuple[float, float, float]:
    """Propagate px² through the local m/px Jacobian and add two m² terms."""
    j = _matrix(jacobian, "jacobian")
    pixel = _matrix(pixel_cov, "pixel_cov")
    calibration = _matrix(cal_cov, "cal_cov")
    timing = _matrix(time_cov, "time_cov")
    with np.errstate(over="ignore", invalid="ignore"):
        world = j @ pixel @ j.T + calibration + timing
    if not np.isfinite(world).all():
        raise ValueError("Nonfinite projected covariance")
    return float(world[0, 0]), float(world[0, 1]), float(world[1, 1])
