"""Ước lượng thử nghiệm từ điểm sàn có nhãn, trong một hệ tọa độ duy nhất."""
from dataclasses import dataclass

import numpy as np


@dataclass(frozen=True)
class Plane:
    center: np.ndarray
    normal: np.ndarray
    heights: np.ndarray
    # Tỷ lệ mẫu RANSAC của ước lượng ban đầu, không chấm lại bằng mẫu mới.
    initial_fraction: float


def fit(points, camera, centers, initializer, *, method="baseline"):
    """Đầu vào chỉ gồm các mẫu đã được gán nhãn sàn. Không cần tỷ lệ thực địa."""
    p = np.asarray(points)
    v = np.asarray(camera)
    c = np.asarray(centers, dtype=float)
    if (p.ndim != 2 or p.shape[1] != 3 or len(p) < 180 or c.ndim != 2
            or c.shape[1] != 3 or len(c) < 2 or v.shape != (len(p),)
            or v.dtype.kind not in "iu" or v.min() < 0 or v.max() >= len(c)
            or not np.isfinite(p).all() or not np.isfinite(c).all()
            or method not in ("baseline", "huber", "balanced")):
        raise ValueError("Sai cấu hình, nguồn điểm sàn hoặc tâm camera")
    a, n, height, fraction = initializer(p, np.full(len(p), 3, dtype=int), v, c)
    if (not np.isfinite(np.r_[a,n,height,fraction]).all() or not np.isclose(n@n, 1)
            or len(height) != len(c) or not np.allclose((c-a)@n, height)
            or min(height) <= 0 or not 0 <= fraction <= 1):
        raise ValueError("Mặt phẳng ban đầu không hợp lệ")
    if method == "baseline":
        return Plane(a, n, height, fraction)
    # Chỉ khớp lại trong dải quanh mặt đồng thuận. Đơn vị gốc là tùy ý.
    scale = float(np.median(height))
    delta = .018*scale
    mask = np.abs((p-a)@n) < 4*delta
    sample, ids = p[mask].astype(float), v[mask]
    if len(sample) < 180 or len(np.unique(ids)) < 2:
        raise ValueError("Thiếu hỗ trợ sàn từ hai góc")
    prior = np.ones(len(ids))
    if method == "balanced":
        # Không để một vài điểm lẻ có tổng trọng lượng ngang một góc đầy đủ.
        prior /= np.sqrt(np.bincount(ids)[ids])
    start = n
    for _ in range(12):
        weights = prior / np.maximum(1., np.abs((sample-a)@n)/delta)
        weights /= weights.sum()
        a = weights@sample
        q = sample-a
        values, vectors = np.linalg.eigh((q.T*weights)@q)
        if values[1] <= max(1e-9*values[2], 1e-8*scale**2):
            raise ValueError("Vùng sàn gần thẳng hàng")
        n = vectors[:, 0]
        if n@start < 0:
            n = -n
    heights = (c-a)@n
    if (not np.isfinite(heights).all() or heights.min() <= 0
            or heights.max() > 3*np.median(heights) or n@start < .98):
        raise ValueError("Mặt sàn thay đổi vượt miền ổn định")
    return Plane(a, n, heights, fraction)


def residuals(points, plane, height):
    """Đo bằng mét danh định từ độ cao đã giả định, giữ cả các điểm ngoài dải fit."""
    if not np.isfinite(height) or height <= 0:
        raise ValueError("Chiều cao sai")
    if not len(points):
        return None
    errors = np.abs((points-plane.center)@plane.normal) * (height/np.median(plane.heights))
    if not np.isfinite(errors).all():
        raise ValueError("Sai số không hữu hạn")
    return dict(n=len(errors), median=float(np.median(errors)), p95=float(np.percentile(errors,95)),
                inliers=int((errors < .15).sum()), fraction=float((errors < .15).mean()))
