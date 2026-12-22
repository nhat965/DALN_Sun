"""Chuỗi nguồn bất biến. Một sổ chỉ nhận dữ liệu của một cửa hàng trong một phiên."""
from dataclasses import dataclass
from fractions import Fraction
from math import isfinite

from .geometry import Covariance


def _name(value):
    return type(value) is str and bool(value.strip()) and value.strip() == value


def _index(value):
    return type(value) is int and value >= 0


@dataclass(frozen=True, slots=True)
class Scope:
    store: str
    session: str
    calibration: str
    coordinates: str
    cameras: tuple[int, ...]
    fps: int
    first_frame: int = 0
    asset: str = "real"

    def __post_init__(self):
        if (not all(map(_name, (self.store, self.session, self.calibration, self.coordinates)))
                or type(self.cameras) is not tuple or not self.cameras
                or len(set(self.cameras)) != len(self.cameras)
                or any(not _index(c) or c == 0 for c in self.cameras)
                or not _index(self.first_frame) or not _index(self.fps) or self.fps == 0
                or self.asset not in ("real", "synthetic", "reconstructed")):
            raise ValueError("Thiếu hoặc sai phạm vi phiên")


@dataclass(frozen=True, slots=True)
class Sample:
    """Một detection đã thực sự nối vào local track. Vị trí tính bằng mét danh định."""
    camera: int
    detection: int
    local: str
    box: tuple[float, float, float, float]
    score: float
    xy: tuple[float, float] | None
    uncertainty: Covariance | None
    weight: float
    reactivated: bool = False
    embedding: tuple[float, ...] | None = None

    def __post_init__(self):
        if (not _index(self.camera) or self.camera == 0 or not _index(self.detection)
                or not _name(self.local) or type(self.reactivated) is not bool
                or type(self.box) is not tuple or len(self.box) != 4
                or not all(map(isfinite, self.box)) or not 0 <= self.score <= 1
                or not self.box[0] < self.box[2] or not self.box[1] < self.box[3]
                or not isfinite(self.weight) or self.weight < 0):
            raise ValueError("Sai nguồn, hộp, trọng số hoặc điểm detector")
        if self.xy is None:
            if self.uncertainty is not None or self.weight != 0:
                raise ValueError("Vị trí chưa biết phải giữ rỗng")
        elif (type(self.xy) is not tuple or len(self.xy) != 2 or not all(map(isfinite, self.xy))
              or not isinstance(self.uncertainty, Covariance) or self.weight <= 0):
            raise ValueError("Sai vị trí hoặc thiếu độ bất định")
        if self.embedding is not None and (type(self.embedding) is not tuple or not self.embedding
                                           or not all(map(isfinite, self.embedding)) or not any(self.embedding)):
            raise ValueError("Đặc trưng rỗng hoặc không hữu hạn")

    @property
    def token(self):
        return self.camera, self.local


@dataclass(frozen=True, slots=True)
class Observation:
    scope: Scope
    frame: int
    sample: Sample
    start: int
    previous: tuple[int, int] | None  # chỉ số khung và detection trước của cùng camera, local ID

    @property
    def observation_id(self):
        return self.scope, self.frame, self.sample.camera, self.sample.detection

    @property
    def tracklet_id(self):
        return self.scope, self.sample.camera, self.sample.local, self.start

    @property
    def track(self):
        """Khóa rút gọn chỉ dùng bên trong một sổ đã kiểm phạm vi."""
        return self.sample.camera, self.sample.local, self.start

    @property
    def timestamp(self):
        # Chỉ đồng hồ danh định. Không giả lập đồng bộ vật lý hay tích lũy sai số float.
        return Fraction(self.frame, self.scope.fps)


class Ledger:
    def __init__(self, scope, *, allow_embedding=False):
        self.scope = scope
        self.allow_embedding = allow_embedding
        self.next_frame = scope.first_frame
        self._last = {}

    def accept(self, scope, frame, samples):
        if scope != self.scope or not _index(frame) or self.next_frame != frame:
            raise ValueError("Sai phiên, hiệu chuẩn, thiếu hoặc đảo khung")
        pending, detections, result = {}, set(), []
        for s in samples:
            key = s.camera, s.detection
            if s.camera not in scope.cameras or key in detections or s.token in pending:
                raise ValueError("Trùng nguồn hoặc camera ngoài phiên")
            if s.embedding is not None and not self.allow_embedding:
                raise ValueError("Đặc trưng ngoại hình chưa được bật cho phiên này")
            detections.add(key)
            prior = self._last.get(s.token)
            start = prior[2] if prior and prior[0] == frame-1 and not s.reactivated else frame
            result.append(Observation(scope, frame, s, start, prior[:2] if prior else None))
            pending[s.token] = (frame, s.detection, start)
        # Chỉ ghi sau khi xác thực toàn bộ khung, kể cả khi khung rỗng.
        self._last.update(pending)
        self.next_frame += 1
        return tuple(result)


def unique_frame(frame):
    """Chặn cả trường hợp một detection mang hai local ID hoặc ngược lại."""
    available = {o.observation_id: o for o in frame}
    if (len(available) != len(frame) or len({(o.scope, o.frame) for o in frame}) > 1
            or len({o.sample.token for o in frame}) != len(frame)
            or any(o.sample.camera not in o.scope.cameras or not _index(o.frame)
                   or not _index(o.start) or not o.scope.first_frame <= o.start <= o.frame for o in frame)):
        raise ValueError("Khung có nguồn lặp hay khác phạm vi")
    return available


def partition(frame, groups, deferred):
    """Chứng minh mỗi nguồn đầu vào thuộc đúng một nhóm hoặc có lý do chờ."""
    available = unique_frame(frame)
    for group in groups:
        if not group or len(group) != len({o.sample.camera for o in group}):
            raise ValueError("Nhóm rỗng hoặc trùng camera")
        for o in group:
            if o.sample.xy is None or available.pop(o.observation_id, None) != o:
                raise ValueError("Nguồn chưa chiếu, bị đổi hoặc được dùng hai lần")
    for o, reason in deferred:
        if not _name(reason) or available.pop(o.observation_id, None) != o:
            raise ValueError("Nguồn chờ không hợp lệ")
    if available:
        raise ValueError("Mất quan sát trong quá trình liên kết")
