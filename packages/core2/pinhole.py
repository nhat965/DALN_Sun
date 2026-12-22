"""Chuyển hộp pinhole có quan sát thật của tracker sang sổ. Không áp dụng cho ảnh méo."""
from collections import Counter
from math import isfinite

from packages.local_tracking.bytetrack import ByteTrack, ByteTrackConfig, Detection
from .geometry import PlaneCamera, isotropic
from .observations import Ledger, Sample


def camera_model(camera):
    k, e = camera["K"], camera["E"]
    if (camera.get("distortion") is not None or camera.get("distortion_parameters") is not None
            or len(k) != 3 or any(len(r) != 3 for r in k) or k[0][1] != 0 or k[1][0] != 0
            or tuple(k[2]) != (0., 0., 1.) or len(e) != 3 or any(len(r) != 4 for r in e)):
        raise ValueError("Chưa hỗ trợ méo ảnh, trục xiên hoặc ma trận ngoài hợp đồng")
    model = PlaneCamera(tuple(camera["camera_xyz"]), tuple(e[j][i] for i in range(3) for j in range(3)),
                        (k[0][0], k[1][1], k[0][2], k[1][2]))
    for row in e:
        if not isfinite(row[3]) or abs(sum(a*b for a, b in zip(row, (*model.center, 1.), strict=True))) > 1e-6:
            raise ValueError("Tâm và ngoại thông số không tương thích")
    if model.center[2] <= 0:
        raise ValueError("Tâm phải ở trên mặt sàn")
    return model


def as_sample(det, obs, camera, model, noise_pixels):
    if obs.observation_status != "OBSERVED" or obs.detection_id is None or obs.detection_id != det.detection_id:
        raise ValueError("Không được đổi nguồn hoặc đưa hộp dự đoán vào sổ")
    x1, _, x2, y = det.xyxy
    hit = model.intersect((x1+x2)/2., y)
    xy, cov = (None, None) if hit is None else (hit[0], isotropic(noise_pixels).propagate(hit[1]))
    return Sample(camera, int(det.detection_id), str(obs.local_track_id), det.xyxy, det.score, xy, cov,
                  det.score if hit else 0., obs.reactivated)


class LocalStream:
    """Theo phiên. Tên camera bên ngoài được ánh xạ một đối một qua bảng của phiên."""
    def __init__(self, scope, sensors, *, noise_pixels):
        self.scope = scope
        if scope.asset != "synthetic" or len(sensors) != len(scope.cameras):
            raise ValueError("Đầu nối này chỉ dành cho mô phỏng")
        self.noise = noise_pixels
        isotropic(noise_pixels)
        self.by_id = dict(zip(scope.cameras, sensors, strict=True))
        self.models = {k: camera_model(v) for k, v in self.by_id.items()}
        self.names = {s["id"] for s in sensors}
        if len(self.names) != len(sensors):
            raise ValueError("Tên camera trùng")
        cfg = ByteTrackConfig(nominal_frame_rate=scope.fps)
        self.local = {k: ByteTrack(cfg) for k in scope.cameras}
        self.ledger = Ledger(scope)
        self.counts = Counter()
        self.failed = False

    def step(self, scope, t, row):
        if self.failed:
            raise RuntimeError("Cần phát lại sau lỗi nhận hộp")
        if scope != self.scope or t != self.ledger.next_frame or type(t) is not int or set(row) != self.names:
            raise ValueError("Sai phạm vi hoặc thiếu khung nguồn")
        self.failed = True
        samples, events = [], []
        for k, cam in self.by_id.items():
            key = cam["id"]
            w, h = cam["resolutions"][0]
            boxes = row[key]
            if any(set(item) != {"box", "score"} for item in boxes):
                raise ValueError("Cấm mã hoặc trường ngoài danh sách cho phép")
            raw = {str(i): Detection(str(i), tuple(x["box"]), x["score"]) for i, x in enumerate(boxes)}
            for det in raw.values():
                det.validate()
                x, y, X, Y = det.xyxy
                if not (0 <= x < X < w and 0 <= y < Y < h):
                    raise ValueError("Hộp ngoài ảnh")
            self.counts["raw"] += len(raw)
            tracks = self.local[k].update(t, list(raw.values()))
            for obs in tracks:
                self.counts[obs.observation_status] += 1
                if obs.observation_status != "OBSERVED":
                    if obs.detection_id is not None:
                        raise ValueError("Hộp dự đoán mang mã detection")
                    events.append(dict(camera=key, local=obs.local_track_id, reason=obs.state))
                    continue
                det = raw.pop(obs.detection_id)
                samples.append(as_sample(det, obs, k, self.models[k], self.noise))
                self.counts["reactivated"] += int(obs.reactivated)
            for missing in raw:
                events.append(dict(camera=key, detection=int(missing), reason="local_unmatched"))
                self.counts["localUnmatched"] += 1
        stamped = self.ledger.accept(scope, t, samples)
        self.failed = False
        return stamped, events
