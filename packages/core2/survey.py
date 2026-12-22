"""Kiểm định tương đồng XY bằng mốc sàn đo độc lập. Chỉ chẩn đoán, không sửa scene."""
from collections import defaultdict
from math import hypot
import re

import numpy as np

from packages.shopmap.survey_check import number, scope_of


def vector(point):
    if not isinstance(point, (list, tuple)) or len(point) != 2:
        raise ValueError("Cần đúng hai tọa độ")
    return np.array([number(a) for a in point])


def similarity(x, y):
    """Ước lượng y = s R x + t bằng SVD. Loại phản xạ và hình học suy biến."""
    if (x.shape != y.shape or x.ndim != 2 or x.shape[1] != 2 or len(x) < 3
            or not np.isfinite(x).all() or not np.isfinite(y).all()):
        raise ValueError("Thiếu mốc khớp độc lập")
    a, b = x-x.mean(0), y-y.mean(0)
    for centered in (a, b):
        major, minor = np.linalg.svd(centered, compute_uv=False)
        if major < 1e-8 or minor < .05*major:
            raise ValueError("Cụm mốc thẳng hàng hoặc thiếu điều kiện hình học")
    u, d, vt = np.linalg.svd(b.T @ a)
    rot = u @ vt
    if np.linalg.det(rot) < 0:
        raise ValueError("Hệ trục phản xạ hoặc mốc sai thứ tự")
    scale = float(d.sum()/(a*a).sum())
    if not np.isfinite(scale) or scale <= 0:
        raise ValueError("Tỷ lệ không hợp lệ")
    return scale, rot, y.mean(0)-scale*(rot @ x.mean(0))


def visible_landmarks(map_data, arrays, points):
    """Bằng chứng từ đám mây đã ghim. Một phiếu gắn đúng tâm camera, lớp sàn và ô."""
    step = float(arrays["step"])
    names = [c["camera_id"] for c in map_data["cameras"]]
    xyz, labels, cams = (arrays[k] for k in ("xyz", "semantic", "source_index"))
    valid = (np.abs(xyz[:, 2]) < .15) & np.isin(labels, (3, 28))
    state, kind, blocks = arrays["status"], arrays["states"], arrays["blocks"]
    wanted = {}
    for p in points:
        x, y = vector(p["map_xy"])
        i, j = int(np.floor(y/step)), int(np.floor(x/step))
        if (not 0 <= i < len(state) or not 0 <= j < state.shape[1] or state[i, j] != "observed"
                or kind[i, j] != "floor" or blocks[i, j]):
            raise ValueError("Mốc nằm ngoài vùng sàn quan sát đa góc")
        if (i, j) in wanted:
            raise ValueError("Hai mốc cùng ô bằng chứng")
        wanted[i, j] = p
    indices = np.floor(xyz[valid, :2]/step).astype(int)
    linear = indices[:, 1]*state.shape[1]+indices[:, 0]
    count = len(names)
    confirmed = set(np.unique(linear*count + cams[valid]).tolist())
    for (i, j), p in wanted.items():
        for key in p["pixels"]:
            if key not in names or (i*state.shape[1]+j)*count+names.index(key) not in confirmed:
                raise ValueError("Góc khai báo không hỗ trợ mốc")


def _report(errors):
    e = np.array(errors, dtype=float)
    if not e.size or not np.isfinite(e).all():
        raise ValueError("Thiếu phần dư")
    return dict(n=len(e), mae=float(e.mean()), rmse=float(np.sqrt(np.mean(e**2))),
                max=float(e.max()), p95=float(np.quantile(e, .95)))


def check(scene, form=None, *, arrays=None):
    scope = scope_of(scene)
    if (scene["coordinate_system"]["axes"] != "X_RIGHT_Y_BACK_Z_UP"
            or scope["frame_id"] != "shopmap:"+scope["map_version"] or scope["measurement_unit"] != "m"
            or scope["provenance"] not in ("synthetic", "reconstructed")
            or scene["validation_status"] != "MAP_ONLY" or scene["scale_verified"] is not False
            or not all(re.fullmatch("[0-9a-f]{64}", scope[k]) for k in ("map_version", "calibration_version"))):
        raise ValueError("Sai khung chiếu sàn")
    result = dict(scope=scope, validation="MAP_ONLY", status="MISSING_REFERENCE", scale_verified=False,
                  physical_accuracy=None, release=False, physical_sync_verified=False)
    if form is None:
        return result
    simulated = scope["provenance"] == "synthetic"
    expected = "synthetic" if simulated else "real"
    if (form["scope"] != scope or form["version"] != "survey-xy-v1" or form["unit"] != "m"
            or form["measurement_source"] != expected or form["independent"] is not True
            or not isinstance(form["survey_frame"], str) or not form["survey_frame"].strip()
            or form["survey_frame"].strip() == scope["frame_id"]
            or not isinstance(form["marks"], list) or not 6 <= len(form["marks"]) <= 500):
        raise ValueError("Thiếu mốc độc lập, sai nguồn đo hoặc phiên bản")
    tol, px_tol = number(form["max_error_m"]), number(form["max_error_px"])
    if min(tol, px_tol) <= 0:
        raise ValueError("Thiếu ngưỡng nghiệm thu")
    if not simulated:
        if arrays is None:
            raise ValueError("Cần lớp bằng chứng cùng lần dựng")
        visible_landmarks(scene, arrays, form["marks"])
    cameras = {cam["camera_id"]: cam["camera_parameters"] for cam in scene["cameras"]}
    if len(cameras) != len(scene["cameras"]):
        raise ValueError("Trùng camera")
    splits = {"fit": [], "check": []}
    seen = set()
    coordinates = []
    pixel_marks = defaultdict(list)
    for m in form["marks"]:
        key = m["id"]
        label = m["split"]
        x, y = vector(m["map_xy"]), vector(m["survey_xy_m"])
        pixel = m["pixels"]
        pick, err = number(m["pick_error"]), number(m["measure_error_m"])
        floor = scene["floor_geometry"]
        if (not isinstance(key, str) or not key.strip() or key.strip().casefold() in seen
                or not 0 <= x[0] < floor["width"] or not 0 <= x[1] < floor["depth"] or label not in splits
                or not isinstance(pixel, dict) or not set(pixel) <= cameras.keys() or len(pixel) < 2
                or m.get("support") != "observed" or min(pick, err) <= 0):
            raise ValueError("Sai mã mốc, tập, sàn hoặc nguồn camera")
        for a, b, pa, eb in coordinates:
            if hypot(*(a-x)) <= pa+pick or hypot(*(b-y)) <= eb+err:
                raise ValueError("Mốc đo trùng hoặc nằm trong biên sai số của nhau")
        coordinates.append((x, y, pick, err))
        seen.add(key.strip().casefold())
        for cam, uv in pixel.items():
            z = vector(uv)
            cp = cameras[cam]
            if (not np.all(z >= 0) or not np.all(z < vector(cp["resolution"]))
                    or cp["image_space"] != "shopmap_input"):
                raise ValueError("Sai không gian ảnh")
            if any(hypot(*(p-z)) < 1e-6 for p in pixel_marks[cam]):
                raise ValueError("Tái dùng pixel đối chiếu")
            pixel_marks[cam].append(z)
        splits[label].append((x, y, pixel, pick, err))
    params = []
    for label, marks in splits.items():
        if len(marks) < 3:
            raise ValueError("Cần ba mốc phân bố đủ rộng ở mỗi tập")
        x = np.array([m[0] for m in marks])
        y = np.array([m[1] for m in marks])
        params.append(similarity(x, y))
    (scale, rot, translation), test = params
    # Bộ tham số check chỉ dùng cho độ lệch tỷ lệ, không hiệu chỉnh lại kết quả fit.
    result.update(candidate=dict(scale=scale, rotation=rot.tolist(), shift=translation.tolist()),
                  checkScaleDrift=abs(test[0]/scale-1), surveyFrame=form["survey_frame"],
                  max_error_m=tol, max_error_px=px_tol)
    accepted = True
    for label, rows in splits.items():
        residuals, conservative = [], []
        pixels = defaultdict(list)
        for x, y, uv, pick, err in rows:
            gap = hypot(*(scale*(rot @ x)+translation-y))
            residuals.append(gap)
            conservative.append(gap+scale*pick+err)
            # Chiếu ngược mốc đo bằng phép khớp fit, độc lập với điểm chọn trên bản đồ.
            world = rot.T @ (y-translation)/scale
            for cam, measured in uv.items():
                cp = cameras[cam]
                h = np.asarray(cp["floor_to_pixel"], dtype=float)
                if h.shape != (3, 3) or not np.isfinite(h).all():
                    raise ValueError("Sai homography")
                p = h @ [*world, 1.]
                if p[2] <= 1e-9:
                    raise ValueError("Mốc sau camera")
                pixels[cam].append(hypot(*(p[:2]/p[2]-vector(measured))))
        result[label] = dict(xyMeters=_report(residuals), residualWithInputErrors=max(conservative),
                             perCameraPx={k: _report(v) for k, v in sorted(pixels.items())})
        accepted &= max(conservative) <= tol and max(max(v) for v in pixels.values()) <= px_tol
    result["unverifiedCameras"] = sorted(cameras.keys()-result["check"]["perCameraPx"].keys())
    result["status"] = "REVIEW_ONLY" if accepted else "OUTSIDE_TOLERANCE"
    return result
