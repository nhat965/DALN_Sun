"""M06. So hệ số mét danh định trên mỗi đơn vị VGGT, không biến đổi cảnh."""

import numpy as np

from packages.shopmap import floor_fit


def _distances(centers):
    i, j = np.triu_indices(len(centers), k=1)
    return np.linalg.norm(centers[i] - centers[j], axis=1)


def fit_scales(centers, calibrated, heights):
    """Chỉ nhận các góc khớp. Hai hệ XYZ độc lập, cùng thứ tự camera."""
    x = np.asarray(centers, dtype=float)
    y = np.asarray(calibrated, dtype=float)
    h = np.asarray(heights, dtype=float)
    if (x.ndim != 2 or x.shape[1] != 3 or len(x) < 3 or y.shape != x.shape
            or h.shape != (len(x),) or not all(np.isfinite(a).all() for a in (x, y, h))
            or np.any(h <= 0) or np.any(y[:, 2] <= 0)):
        raise ValueError("Tâm hoặc chiều cao camera không hợp lệ")

    d, target = _distances(x), _distances(y)
    if np.any(d <= 0) or np.any(target <= 0):
        raise ValueError("Trùng tâm camera")

    baseline = np.median(y[:, 2]) / np.median(h)
    # Umeyama với phép quay thuận. Chỉ lấy hệ số, không áp dụng R hoặc t.
    x = x - x.mean(axis=0)
    y = y - y.mean(axis=0)
    u, singular, vt = np.linalg.svd(y.T @ x)
    if singular[1] <= 3 * np.finfo(float).eps * singular[0]:
        raise ValueError("Không đủ phương độc lập để khớp đồng dạng")
    if np.linalg.det(u @ vt) < 0:
        singular[-1] *= -1
    scales = {
        "baseline": float(baseline),
        "pairMedian": float(np.median(target / d)),
        "pairLeastSquares": float((d @ target) / (d @ d)),
        "umeyama": float(singular.sum() / np.sum(x * x)),
    }
    if not all(np.isfinite(s) and s > 0 for s in scales.values()):
        raise ValueError("Hệ số tỷ lệ không hợp lệ")
    return scales


def _summary(errors):
    errors = np.asarray(errors, dtype=float)
    absolute = np.abs(errors)
    if not np.isfinite(errors).all() or not errors.size:
        raise ValueError("Thiếu sai số hữu hạn")
    return dict(n=errors.size, rmseM=float(np.sqrt(np.mean(errors**2))),
                maeM=float(absolute.mean()), medianAbsM=float(np.median(absolute)),
                p95AbsM=float(np.percentile(absolute, 95)))


def evaluate(points, sources, centers, calibrated, initializer):
    """Khớp một mặt sàn chung cho bốn nhánh trong mỗi lượt bỏ camera.

    points chỉ gồm điểm sàn VGGT. sources là chỉ số góc gốc của từng điểm.
    Hệ hiệu chuẩn dùng Z=0. Sai số có dấu bằng dự đoán trừ hiệu chuẩn.
    """
    p, v = np.asarray(points), np.asarray(sources)
    c, ref = np.asarray(centers, dtype=float), np.asarray(calibrated, dtype=float)
    if (c.ndim != 2 or c.shape[1] != 3 or len(c) < 4 or ref.shape != c.shape
            or p.ndim != 2 or p.shape[1] != 3 or v.shape != (len(p),)
            or v.dtype.kind not in "iu" or np.any(v < 0) or np.any(v >= len(c))):
        raise ValueError("Sai tập camera hoặc nguồn điểm sàn")

    cameras = np.arange(len(c))
    plane = floor_fit.fit(p, v, c, initializer, method="baseline")
    scales = fit_scales(c, ref, plane.heights)
    d, target = _distances(c), _distances(ref)
    full = {
        name: dict(scale=s, pairs=_summary(s * d - target),
                   heights=_summary(s * plane.heights - ref[:, 2]))
        for name, s in scales.items()
    }

    folds = []
    for i in range(len(c)):
        # Một góc không thấy sàn vẫn có tâm và chiều cao để chấm.
        train = cameras[cameras != i]
        keep = v != i
        local = np.searchsorted(train, v[keep])
        other = floor_fit.fit(p[keep], local, c[train], initializer, method="baseline")
        fitted = fit_scales(c[train], ref[train], other.heights)

        # Chỉ sau khi khớp mới dùng tâm giữ lại. Không lấy độ cao từ mặt sàn đủ góc.
        height = (c[i] - other.center) @ other.normal
        distances = np.linalg.norm(c[train] - c[i], axis=1)
        reference = np.linalg.norm(ref[train] - ref[i], axis=1)
        results = {
            name: dict(scale=s, pairErrorsM=(s * distances - reference).tolist(),
                       heightErrorM=float(s * height - ref[i, 2]))
            for name, s in fitted.items()
        }
        folds.append(dict(testCamera=i, trainCameras=train.tolist(),
                          aboveFittedFloor=bool(height > 0),
                          trainPairs=len(train) * (len(train) - 1) // 2,
                          trainFloorPoints=int(keep.sum()), testFloorPoints=int((~keep).sum()),
                          results=results))

    # Hai lượt chấm mỗi cặp dùng hai tập khớp giao nhau, mỗi lượt bỏ một đầu.
    held = {}
    for name in scales:
        rows = [fold["results"][name] for fold in folds]
        held[name] = dict(pairs=_summary([row["pairErrorsM"] for row in rows]),
                          heights=_summary([row["heightErrorM"] for row in rows]))
    return dict(full=full, leaveOneOut=folds, held=held,
                invalidHeights=[row["testCamera"] for row in folds if not row["aboveFittedFloor"]])
