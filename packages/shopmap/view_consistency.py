"""Proxy nhất quán nội bộ giữa các dự đoán độ sâu pinhole của một cảnh."""

import numpy as np


_STEP = 4
_TOLERANCE = 0.05
_PERSON, _IGNORE = 12, 255


def _inputs(raw):
    keys = ("K", "E", "z", "labels", "confidence")
    if not isinstance(raw, dict) or not all(key in raw for key in keys):
        raise ValueError("Cần dict chứa K, E, z, labels và confidence")
    K, E, z, labels, confidence = (np.asarray(raw[key]) for key in keys)
    if z.ndim != 3 or z.shape[0] < 2 or min(z.shape) < 1:
        raise ValueError("Cần z[k,h,w] với ít nhất hai góc và raster không rỗng")
    k = len(z)
    if K.shape != (k, 3, 3) or E.shape != (k, 3, 4):
        raise ValueError("Cần K[k,3,3] và E[k,3,4] cùng số góc với z")
    if labels.shape != z.shape or confidence.shape != z.shape:
        raise ValueError("labels và confidence phải cùng raster và số góc với z")
    if any(a.dtype.kind not in "iuf" for a in (K, E, z, confidence)):
        raise ValueError("K, E, z và confidence phải là mảng số thực")
    if labels.dtype.kind not in "iu" or np.any(
        (labels < 0) | ((labels >= 150) & (labels != _IGNORE))
    ):
        raise ValueError("Nhãn ADE20K phải là số nguyên 0–149 hoặc 255")
    if not np.isfinite(confidence).all() or np.any(confidence < 0):
        raise ValueError("confidence phải hữu hạn và không âm")

    K, E = K.astype(float, copy=False), E.astype(float, copy=False)
    if (
        not np.isfinite(K).all()
        or np.any(K[:, 0, 0] <= 0) or np.any(K[:, 1, 1] <= 0)
        or np.any(K[:, 1, 0] != 0) or np.any(K[:, 2] != [0, 0, 1])
    ):
        raise ValueError("K pinhole phải hữu hạn, tam giác trên, tiêu cự dương và hàng cuối [0,0,1]")
    R = E[:, :, :3]
    if (
        not np.isfinite(E).all()
        or not np.allclose(R @ R.transpose(0, 2, 1), np.eye(3), atol=1e-5, rtol=0)
        or np.any(np.linalg.det(R) <= 0)
    ):
        raise ValueError("E phải hữu hạn và chứa phép quay thuận trực chuẩn")
    valid = np.isfinite(z) & (z > 0) & (labels != _PERSON) & (labels != _IGNORE)
    return K, E, z, labels, valid


def _source_points(K, E, z, labels, valid):
    y, x = np.nonzero(valid[::_STEP, ::_STEP])
    y, x = y * _STEP, x * _STEP
    pixels = np.stack((x, y, np.ones_like(x)))
    rays = np.linalg.solve(K, pixels).T
    camera = rays * z[y, x, None]
    # E = [R | t], quy ước điểm theo hàng. Z là độ sâu dọc trục quang.
    world = (camera - E[:, 3]) @ E[:, :3]
    return world, labels[y, x]


def _project(world, source_labels, K, E, z, labels, valid, *, indices=False):
    camera = world @ E[:, :3].T + E[:, 3]
    front = np.flatnonzero(camera[:, 2] > 0)
    uvz = camera[front] @ K.T
    u, v = np.rint(uvz[:, :2] / uvz[:, 2:]).T
    h, w = z.shape
    inside = (0 <= u) & (u < w) & (0 <= v) & (v < h)
    x, y = u[inside].astype(np.intp), v[inside].astype(np.intp)
    keep = valid[y, x]
    source = front[inside][keep]
    x, y = x[keep], y[keep]
    result = camera[source, 2] / z[y, x], source_labels[source] == labels[y, x]
    return (*result, source) if indices else result


def _summary(ratio, same_label):
    # So sánh tỷ số trực tiếp để giữ cả hai biên 0,95 và 1,05.
    behind = ratio > 1 + _TOLERANCE
    ahead = ratio < 1 - _TOLERANCE
    match = ~(behind | ahead)
    n = ratio.size
    matches = int(match.sum())
    occluded = int(behind.sum())
    conflicts = int(ahead.sum())
    agreed = int((match & same_label).sum())
    median, p95 = np.percentile(np.abs(ratio - 1), [50, 95]).tolist() if n else (None, None)
    return {
        "opportunities": n,
        "matches": matches,
        "occluded": occluded,
        "free_space_conflicts": conflicts,
        "match_rate": matches / n if n else None,
        "occlusion_rate": occluded / n if n else None,
        "free_space_conflict_rate": conflicts / n if n else None,
        "median_relative_error": median,
        "p95_relative_error": p95,
        "label_matches": agreed,
        "label_agreement": agreed / matches if matches else None,
    }


def compare_views(raw, *, enabled=False) -> dict:
    """Đối chiếu từng cặp có hướng, chỉ đọc khi bật.

    Bên gọi xác nhận cùng cảnh, cùng phiên bản, ảnh đã khử méo và K đã
    quy đổi về raster của z. E biến đổi thế giới sang camera. confidence
    chỉ được kiểm tra đầu vào, không dùng làm trọng số hoặc ngưỡng lọc.

    Tâm pixel nguyên từ (0,0), lấy gần nhất bằng rint (hòa chọn số chẵn).
    Mỗi mẫu nguồn chiếu tới một pixel đích hợp lệ tạo một cơ hội. Sai lệch
    là |Z chiếu / Z đích − 1|. Điểm xa hơn ngoài dung sai có thể bị chắn,
    điểm gần hơn mâu thuẫn với khoảng trống. Phân vị gộp trên mọi cơ hội,
    đồng thuận nhãn chỉ trên điểm khớp. Không suy ra độ chính xác vật lý.
    """
    if enabled is False:
        return {"enabled": False}
    if enabled is not True:
        raise ValueError("enabled phải là bool")

    pairs, ratios, agreements = [], [], []
    try:
        with np.errstate(over="raise", divide="raise", invalid="raise"):
            K, E, z, labels, valid = _inputs(raw)
            for i in range(len(z)):
                world, source_labels = _source_points(K[i], E[i], z[i], labels[i], valid[i])
                for j in range(len(z)):
                    if i == j:
                        continue
                    ratio, same_label = _project(
                        world, source_labels, K[j], E[j], z[j], labels[j], valid[j]
                    )
                    pairs.append({"source": i, "target": j, **_summary(ratio, same_label)})
                    ratios.append(ratio)
                    agreements.append(same_label)
    except (FloatingPointError, np.linalg.LinAlgError) as exc:
        raise ValueError("Không thể tính phép chiếu hữu hạn") from exc

    return {
        "enabled": True,
        "mode": "internal_consistency_proxy",
        "physical_accuracy": None,
        "physical_sync_verified": False,
        "scale_verified": False,
        "grid_step_px": _STEP,
        "relative_tolerance": _TOLERANCE,
        "relative_to": "target_z",
        "pairs": pairs,
        "aggregate": _summary(np.concatenate(ratios), np.concatenate(agreements)),
    }


def common_support(variants, *, enabled=False):
    """Cùng camera nguồn, pixel nguồn và camera đích. Tọa độ đích có thể khác."""
    if enabled is False:
        return {"enabled": False}
    if enabled is not True or len(variants) < 2:
        raise ValueError("Cần ít nhất hai phép chiếu")
    arrays = {name: _inputs(raw) for name, raw in variants.items()}
    _, _, _, labels, mask = next(iter(arrays.values()))
    if any(not np.array_equal(labels, data[3]) or not np.array_equal(mask, data[4])
           for data in arrays.values()):
        raise ValueError("Không cùng raster, nhãn hoặc tập pixel nguồn")
    evidence = {name: [] for name in arrays}
    for i in range(len(mask)):
        points = {name: _source_points(K[i], E[i], z[i], labels[i], mask[i])
                  for name, (K, E, z, _, _) in arrays.items()}
        for j in range(len(mask)):
            if i == j:
                continue
            projections = {}
            common = np.ones(len(next(iter(points.values()))[0]), dtype=bool)
            for name, (K, E, z, _, _) in arrays.items():
                ratio, agree, source = _project(*points[name], K[j], E[j], z[j],
                                                labels[j], mask[j], indices=True)
                valid = np.zeros_like(common)
                valid[source] = True
                common &= valid
                projections[name] = (ratio, agree, source)
            for name, (ratio, agree, source) in projections.items():
                choose = common[source]
                evidence[name].append((ratio[choose], agree[choose]))
    summaries = {}
    for name, parts in evidence.items():
        ratios, agreements = zip(*parts)
        summaries[name] = _summary(np.concatenate(ratios), np.concatenate(agreements))
    return summaries
