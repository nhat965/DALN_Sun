"""Giao diện bộ dựng có thể thay thế. Cấm chuyển tự động từ bản dựng sang sàn đã kiểm định."""
from dataclasses import dataclass
from math import isfinite
from decimal import Decimal, ROUND_CEILING
import re
from typing import Protocol

import numpy as np


@dataclass(frozen=True)
class Cloud:
    """Các điểm sau căn chỉnh, chỉ số góc tham chiếu vào đúng thứ tự camera của scene."""
    xyz: np.ndarray
    semantic: np.ndarray
    camera_index: np.ndarray


@dataclass(frozen=True)
class Reconstruction:
    scene: dict
    cloud: Cloud
    support: dict
    engine: str
    map_version: str
    support_sha256: str

    def check(self):
        s, cloud = self.scene, self.cloud
        if not all(isinstance(v, str) and re.fullmatch("[0-9a-f]{64}", v)
                   for v in (self.map_version, self.support_sha256)):
            raise ValueError("Thiếu khóa phiên bản")
        if (type(s.get("version")) is not int or s["version"] != 1 or not self.engine or s.get("asset_type") not in ("reconstructed", "synthetic")
                or s.get("scale_verified") is not False or
                (s["asset_type"] == "synthetic" and s.get("synthetic_fixture") is not True)):
            raise ValueError("Sai phiên bản, nguồn hoặc trạng thái kiểm định")
        width, depth, step = s["width"], s["depth"], self.support["step_m"]
        if (not all(not isinstance(x, (bool, np.bool_)) and isfinite(x) and 0 < x <= 100
                    for x in (width, depth, step)) or step != s["quality"]["grid_m"]):
            raise ValueError("Sai miền hoặc độ phân giải lưới")
        pitch = Decimal(str(step))
        shape = []
        for span in (depth, width):
            n = int((Decimal(str(span))/pitch).to_integral_value(rounding=ROUND_CEILING))
            if n > 4096:
                raise ValueError("Lưới vượt giới hạn")
            shape.append(n-1 if float((n-1)*pitch) == span else n)
        shape = tuple(shape)
        if shape[0]*shape[1] > 1_000_000:
            raise ValueError("Lưới vượt giới hạn")
        for key in ("observed_floor", "obstacle_support"):
            counts = self.support[key]
            if counts.shape != shape or counts.dtype.kind not in "ui" or np.any(counts < 0):
                raise ValueError("Tần suất hỗ trợ sai kiểu hoặc kích thước")
        ids = [c["id"] for c in s["cameras"]]
        if (not 2 <= len(ids) <= 64 or len(set(ids)) != len(ids)
                or any(not isinstance(k, str) or not k.strip() for k in ids)):
            raise ValueError("Sai danh mục camera")
        for cam in s["cameras"]:
            k, e = np.asarray(cam["K"], float), np.asarray(cam["E"], float)
            if (k.shape != (3, 3) or e.shape != (3, 4) or not np.isfinite(k).all() or not np.isfinite(e).all()
                    or min(k[0, 0], k[1, 1]) <= 0 or not np.allclose(k[2], [0, 0, 1], atol=1e-7)):
                raise ValueError("Thiếu nội hoặc ngoại tham số")
            rot = e[:, :3]
            if (np.shape(cam["camera_xyz"]) != (3,) or not np.allclose(rot.T @ rot, np.eye(3), atol=1e-5) or abs(np.linalg.det(rot)-1) > 1e-5
                    or not np.allclose(-rot.T @ e[:, 3], cam["camera_xyz"], atol=1e-5)):
                raise ValueError("Tâm, trục và pose bất nhất")
            h = k @ e[:, [0, 1, 3]]
            if (np.shape(cam["floor_to_pixel"]) != (3, 3) or np.shape(cam["pixel_to_floor"]) != (3, 3)
                    or not np.allclose(h, cam["floor_to_pixel"], rtol=1e-7, atol=1e-7)
                    or not np.allclose(h @ cam["pixel_to_floor"], np.eye(3), atol=1e-6)):
                raise ValueError("Homography không khớp K và E")
        n = len(cloud.xyz)
        if (n == 0 or cloud.xyz.shape != (n, 3) or n != s["quality"]["point_count"]
                or not np.isfinite(cloud.xyz).all() or cloud.semantic.shape != (n,)
                or cloud.semantic.dtype.kind not in "iu" or cloud.semantic.min() < 0 or cloud.semantic.max() > 255
                or cloud.camera_index.shape != (n,)
                or cloud.camera_index.dtype.kind not in "iu" or cloud.camera_index.min() < 0
                or cloud.camera_index.max() >= len(ids) or np.any(cloud.xyz[:, :2] < 0)
                or np.any(cloud.xyz[:, :2] >= [width, depth])):
            raise ValueError("Đám mây sai miền hoặc sai liên kết camera")
        return self


class Backend(Protocol):
    def reconstruct(self) -> Reconstruction: ...


@dataclass(frozen=True)
class Coverage:
    floor_views: np.ndarray
    obstacle_views: np.ndarray
    status: np.ndarray
    walkable_candidate: np.ndarray
    counts: dict


def count_views(mask, cam, linear, shape, cameras):
    unique = np.zeros(shape, np.uint8)
    missed = []
    for index, camera in enumerate(cameras):
        hit = np.unique(linear[mask & (cam == index)])
        unique.ravel()[hit] += 1
        missed.append((camera["id"], hit))
    return unique, missed


def coverage(rebuilt, grid):
    rebuilt.check()
    s, pts = rebuilt.scene, rebuilt.cloud
    if (rebuilt.map_version != grid.map_version or rebuilt.support_sha256 != grid.support_sha256
            or s["width"] != grid.width or s["depth"] != grid.depth or s["quality"]["grid_m"] != grid.step_m
            or grid.provenance != s["asset_type"]):
        raise ValueError("Miền bản đồ khác lưới")
    area = grid.cell_area_m2
    shape = area.shape
    if (shape != rebuilt.support["observed_floor"].shape or grid.block_mask.shape != shape
            or not np.isfinite(area).all() or np.any(area <= 0)
            or abs(float(area.sum())-grid.width*grid.depth) > 1e-8):
        raise ValueError("Diện tích lưới bất nhất")
    step = grid.step_m
    ij = np.floor(pts.xyz[:, :2]/step).astype(int)
    linear = np.ravel_multi_index((ij[:, 1], ij[:, 0]), shape)
    z = pts.xyz[:, 2]
    floor = np.isin(pts.semantic, (3, 28)) & (abs(z) < .15)
    tall = (z > .16) & (z < 3.35) & ~np.isin(pts.semantic, (0, 3, 5, 8, 12, 14, 18, 28, 38, 255))
    views = {}
    counts = {}
    lost = {c["id"]: {} for c in s["cameras"]}
    for key, mask in (("observed_floor", floor), ("obstacle_support", tall)):
        h = np.bincount(linear[mask], minlength=area.size).reshape(shape)
        if not np.array_equal(h, rebuilt.support[key]):
            raise ValueError("Lưới và đám mây không cùng lần dựng")
        counts[key] = h
        v, sources = count_views(mask, pts.camera_index, linear, shape, s["cameras"])
        views[key] = v
        for name, cells in sources:
            lost[name][key] = dict(visible=int(len(cells)), exclusive=int((v.ravel()[cells] == 1).sum()),
                                   exclusiveArea=float(area.ravel()[cells][v.ravel()[cells] == 1].sum()))
    expected = (counts["observed_floor"] > 0).astype(int) + 2*(counts["obstacle_support"] > 1)
    if not np.array_equal(grid.states, np.asarray(["unknown", "floor", "obstacle", "conflict"])[expected]):
        raise ValueError("Nhãn lưới lệch bằng chứng")
    fv, ov = views["observed_floor"], views["obstacle_support"]
    status = np.full(shape, "unknown", dtype="<U16")
    status[grid.states != "unknown"] = "low_confidence"
    confirmed_floor = (grid.states == "floor") & (fv >= 2)
    confirmed_obstacle = (grid.states == "obstacle") & (ov >= 2)
    status[confirmed_floor | confirmed_obstacle] = "observed"
    # Không mở rộng lớp sàn vào các lỗ trống. Giữ riêng lớp suy diễn cho backend khác.
    walkable = confirmed_floor & ~grid.block_mask
    summary = {k: dict(cells=int(np.sum(status == k)), area=float(area[status == k].sum()))
               for k in ("unknown", "inferred", "observed", "low_confidence")}
    # Rút toàn bộ điểm của một tâm camera. Khác đếm ô độc quyền vì vật cần hơn một điểm.
    for i, camera in enumerate(s["cameras"]):
        visible = pts.camera_index != i
        floor_left = np.bincount(linear[visible & floor], minlength=area.size).reshape(shape)
        tall_left = np.bincount(linear[visible & tall], minlength=area.size).reshape(shape)
        holes = (floor_left == 0) & (tall_left < 2)
        lost[camera["id"]].update(remainingUnknown=float(area[holes].sum()),
                                  addedUnknown=float(area[holes & (grid.states != "unknown")].sum()))
    summary.update(byCamera=lost, candidateFree=float(area[walkable].sum()),
                   multiFloor=float(area[confirmed_floor].sum()), multiObject=float(area[confirmed_obstacle].sum()),
                   physicalAccuracy=None, validation="MAP_ONLY", release=False)
    for arr in (fv, ov, status, walkable):
        arr.setflags(write=False)
    return Coverage(fv, ov, status, walkable, summary)
