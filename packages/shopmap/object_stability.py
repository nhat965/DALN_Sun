"""M08 · Độ bền của hình chữ nhật trên một sàn đã dựng, mặc định tắt.

Mỗi lần chỉ bỏ điểm của một camera. Các góc vẫn dùng chung dự đoán,
gốc tọa độ, trục và tỷ lệ. Mọi độ dài và diện tích đều là danh định.
"""

from math import hypot, isfinite
from statistics import fmean, median

import numpy as np
from scipy.optimize import linear_sum_assignment


SHELVES = frozenset(("shelf", "rack", "stock"))
_NO_OBJECTS = "Chưa tách được vật cố định khỏi sàn."


def _mm(rect):
    # ShopMap xuất ba chữ số thập phân. Tính giao, hợp bằng số nguyên
    # để điểm đúng biên IoU 1/2 không bị loại do sai số dấu phẩy động.
    if len(rect) != 4 or not all(type(t) in (int, float) and isfinite(t)
                                 and round(t, 3) == t for t in rect):
        raise ValueError("Sai tọa độ hình chữ nhật ShopMap")
    return tuple(round(t * 1000) for t in rect)


def _area(box):
    x, y, right, back = box
    return (right - x) * (back - y)


def _describe(objects, cameras, width, depth):
    result = {}
    for obj in objects:
        key, views = obj["id"], obj["views"]
        if (not key or key in result or not obj["kind"] or not views
                or len(set(views)) != len(views) or not set(views) <= cameras):
            raise ValueError("Sai mã vật, loại hoặc nguồn góc")
        box = _mm(obj["rect"])
        x, y, right, back = obj["rect"]
        if not (0 <= x < right <= width and 0 <= y < back <= depth):
            raise ValueError("Hộp suy biến hoặc ngoài sàn")
        result[key] = dict(obj, areaM2=_area(box) / 1_000_000, viewCount=len(views))
    return result


def _match(original, candidates):
    """Ghép lại theo hình học. Mã vật cục bộ có thể đổi sau mỗi lần trích."""
    if not original or not candidates:
        return {}
    left, right = list(original.values()), list(candidates.values())
    a, b = [_mm(o["rect"]) for o in left], [_mm(o["rect"]) for o in right]
    # SciPy điền k = min(n,m) ô. Phạt một ô không hợp lệ hơn toàn bộ
    # tổng IoU tối đa k. Cùng số ô hợp lệ thì chỉ còn tối đa hóa tổng IoU.
    penalty = min(len(a), len(b)) + 1.0
    cost = np.full((len(a), len(b)), penalty)
    for i, (x, y, X, Y) in enumerate(a):
        for j, (u, v, U, V) in enumerate(b):
            if left[i]["kind"] != right[j]["kind"]:
                continue
            intersection = max(0, min(X, U) - max(x, u)) * max(0, min(Y, V) - max(y, v))
            union = _area(a[i]) + _area(b[j]) - intersection
            if 2 * intersection >= union:
                cost[i, j] = -intersection / union

    matches = {}
    for i, j in zip(*linear_sum_assignment(cost), strict=True):
        if cost[i, j] == penalty:
            continue
        x, y, X, Y = a[i]
        u, v, U, V = b[j]
        shift = hypot(x + X - u - U, y + Y - v - V) / 2000
        matches[left[i]["id"]] = dict(right[j], iou=float(-cost[i, j]), centerShiftM=shift)
    return matches


def _footprint(before, after):
    """IoU của hai hợp hình chữ nhật, kể cả vật mất/thêm và phần chồng nhau."""
    boxes = [(_mm(obj["rect"]), bit) for group, bit in ((before, 1), (after, 2))
             for obj in group]
    if not boxes:
        return dict(originalAreaM2=0., remainingAreaM2=0., footprintIoU=None)
    xs = sorted({x for box, _ in boxes for x in box[::2]})
    ys = sorted({y for box, _ in boxes for y in box[1::2]})
    col, row = {x: i for i, x in enumerate(xs)}, {y: i for i, y in enumerate(ys)}
    mask = np.zeros((len(ys) - 1, len(xs) - 1), dtype=np.uint8)
    for (x, y, right, back), bit in boxes:
        mask[row[y]:row[back], col[x]:col[right]] |= bit
    areas = np.outer(np.diff(ys).astype(np.int64), np.diff(xs))
    return dict(originalAreaM2=int(areas[(mask & 1) != 0].sum()) / 1_000_000,
                remainingAreaM2=int(areas[(mask & 2) != 0].sum()) / 1_000_000,
                footprintIoU=int(areas[mask == 3].sum()) / int(areas[mask != 0].sum()))


def _metrics(trials):
    kept = [m for m in trials if m is not None]
    ious = [m["iou"] for m in kept]
    shifts = [m["centerShiftM"] for m in kept]
    return dict(trials=len(trials), kept=len(kept), lost=len(trials) - len(kept),
                meanIoU=fmean(ious) if kept else None, medianIoU=median(ious) if kept else None,
                minIoU=min(ious, default=None),
                meanCenterShiftM=fmean(shifts) if kept else None,
                medianCenterShiftM=median(shifts) if kept else None,
                maxCenterShiftM=max(shifts, default=None))


def _strata(objects, cameras):
    """Vật thêm không có số góc gốc. Tách riêng lần bỏ góc từng hỗ trợ vật."""
    result = {}
    for count in sorted({o["viewCount"] for o in objects}):
        group = [o for o in objects if o["viewCount"] == count]
        trials = [o["byOmittedCamera"][c] for o in group for c in cameras]
        support = [o["byOmittedCamera"][c] for o in group for c in cameras if c in o["views"]]
        result[str(count)] = dict(objects=len(group), **_metrics(trials),
                                  supportingViewOmitted=_metrics(support))
    return result


def _summary(before, after, camera, *, stratify=False):
    trials = [o["byOmittedCamera"][camera] for o in before]
    stats = _metrics(trials)
    stats.update(original=len(before), remaining=len(after), added=len(after) - stats["kept"],
                 **_footprint(before, after))
    if stratify:
        stats["byOriginalViewCount"] = _strata(before, [camera])
    return stats


def evaluate(scene, cloud, extract_objects, *, enabled=False):
    """Một cảnh ShopMap v1. Giữ nguyên chỉ số nguồn điểm từ C1 đến Cn."""
    if enabled is False:
        return None
    if enabled is not True:
        raise ValueError("enabled phải là bool")
    width, depth = scene["width"], scene["depth"]
    step = scene["quality"]["grid_m"]
    cameras = [c["id"] for c in scene["cameras"]]
    xyz, labels, sources = cloud
    if (len(cameras) < 2 or cameras != [f"C{i + 1}" for i in range(len(cameras))]
            or not all(isfinite(t) and t > 0 for t in (width, depth, step))
            or xyz.shape != (len(sources), 3) or labels.shape != sources.shape
            or sources.ndim != 1 or sources.dtype.kind not in "iu"
            or not np.array_equal(np.unique(sources), np.arange(len(cameras)))
            or not np.isfinite(xyz).all()):
        raise ValueError("Sai sàn, tập điểm hoặc nguồn camera")
    original = _describe(scene["objects"], set(cameras), width, depth)
    full, _, _ = extract_objects(xyz, labels, sources, width, depth, step)
    if not original or full != scene["objects"]:
        raise ValueError("Trích đủ góc không khớp bản dựng")

    objects = list(original.values())
    shelves = [o for o in objects if o["kind"] in SHELVES]
    for obj in objects:
        obj["byOmittedCamera"] = {}
    folds = []
    for i, camera in enumerate(cameras):
        keep = sources != i
        try:
            extracted, _, _ = extract_objects(
                xyz[keep], labels[keep], sources[keep], width, depth, step)
        except ValueError as exc:
            # Bản ShopMap đã ghim báo riêng khi không còn đề xuất nào.
            if not str(exc).startswith(_NO_OBJECTS):
                raise
            extracted = []
        candidates = _describe(extracted, set(cameras) - {camera}, width, depth)
        matches = _match(original, candidates)
        for key, obj in original.items():
            obj["byOmittedCamera"][camera] = matches.get(key)
        matched_ids = {m["id"] for m in matches.values()}
        remaining = list(candidates.values())
        kinds = sorted({o["kind"] for o in objects + remaining})
        folds.append(dict(
            omittedCamera=camera, removedPoints=int((~keep).sum()),
            all=_summary(objects, remaining, camera, stratify=True),
            shelves=_summary(shelves, [o for o in remaining if o["kind"] in SHELVES],
                             camera, stratify=True),
            byKind={k: _summary([o for o in objects if o["kind"] == k],
                                [o for o in remaining if o["kind"] == k], camera) for k in kinds},
            addedObjects=[o for o in remaining if o["id"] not in matched_ids],
        ))
    for obj in objects:
        trials = obj["byOmittedCamera"]
        obj["reproducedFolds"] = sum(m is not None for m in trials.values())
        obj["reproducedWithoutSupportingView"] = sum(trials[c] is not None for c in obj["views"])
    return dict(cameraCount=len(cameras), objectCount=len(objects), shelfCount=len(shelves),
                objects=objects, leaveOneOut=folds,
                byOriginalViewCount=dict(all=_strata(objects, cameras),
                                         shelves=_strata(shelves, cameras)))
