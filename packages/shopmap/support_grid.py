"""Chẩn đoán bằng chứng sàn ShopMap v1, chỉ đọc, mặc định tắt.

Ghim cặp SHA-256 từ cùng lần xuất trước khi gọi. NPZ không tự khai báo
phiên bản bản đồ. Lưới [y, x] bắt đầu tại (0, 0) trong khung tái dựng,
không lật Y như ảnh minh họa. Mọi diện tích đều theo mét vuông danh định.
Các lớp là hỗ trợ quan sát, không xác nhận lối đi hoặc độ chính xác thực địa.
"""

from dataclasses import dataclass
from decimal import Decimal
from hashlib import sha256
from io import BytesIO
import json
import math
from pathlib import Path
import re
from zipfile import BadZipFile

import numpy as np


STATES = ("unknown", "floor", "obstacle", "conflict")
_AXES = "X right, Y back, Z up. metres (approx.). glTF = (X, Z, -Y)"
_SHELVES = {"shelf", "rack", "stock"}
_KINDS = _SHELVES | {"counter", "table", "chair", "box", "pillar", "fixture", "round", "cart", "wall"}
_MEMBERS = ["observed_floor", "obstacle_support", "step_m"]


@dataclass(frozen=True, eq=False)
class SupportGrid:
    """Các mảng cùng kích thước. block là hợp các rect, độc lập với states."""

    map_version: str
    support_sha256: str
    provenance: str
    width: float
    depth: float
    step_m: float
    states: np.ndarray
    cell_area_m2: np.ndarray
    block_area_m2: np.ndarray
    object_count: int
    nested_shelves: tuple[tuple[str, str], ...]

    @property
    def block_mask(self) -> np.ndarray:
        """Ô giao phần trong của ít nhất một rect, kể cả giao một phần."""
        return self.block_area_m2 > 0

    def summary(self) -> dict:
        """Đối chiếu diện tích từng lớp với hợp các rect, không sửa phân loại."""
        classes = {}
        block = self.block_mask
        for state in STATES:
            mask = self.states == state
            classes[state] = {
                "cells": int(mask.sum()),
                "area_m2": float(self.cell_area_m2[mask].sum()),
                "block_cells": int((mask & block).sum()),
                "block_area_m2": float(self.block_area_m2[mask].sum()),
            }
        return {
            "mode": "diagnostic_only",
            "map_version": self.map_version,
            "frame_id": "shopmap:" + self.map_version,
            "support_sha256": self.support_sha256,
            "provenance": self.provenance,
            "scale_verified": False,
            "walkability_verified": False,
            "physical_sync_verified": False,
            "physical_accuracy": None,
            "shape_yx": list(self.states.shape),
            "width_m": self.width,
            "depth_m": self.depth,
            "step_m": self.step_m,
            "classes": classes,
            "object_count": self.object_count,
            "block_area_m2": float(self.block_area_m2.sum()),
            "warnings": [
                {"code": "NESTED_SHELVES", "outer": outer, "inner": inner}
                for outer, inner in self.nested_shelves
            ],
        }


def _pin(pin: str | None, name: str) -> str:
    if not isinstance(pin, str) or not re.fullmatch(r"[0-9a-fA-F]{64}", pin):
        raise ValueError(f"Thiếu hoặc sai SHA-256 đã ghim cho {name}")
    return pin.lower()


def _pinned(source: str | Path | bytes, pin: str, name: str) -> bytes:
    data = source if isinstance(source, bytes) else Path(source).read_bytes()
    if sha256(data).hexdigest() != pin:
        raise ValueError(f"SHA-256 không khớp cho {name}")
    return data


def _number(value) -> bool:
    return type(value) is int or (type(value) is float and math.isfinite(value))


def _edges(span: float, step: float) -> np.ndarray:
    # Nhân theo số thập phân để cạnh 3 × 0,1 trùng đúng rect tại 0,3.
    pitch = Decimal(str(step))
    count = math.ceil(Decimal(str(span)) / pitch)
    if not 1 <= count <= 4096:
        raise ValueError("Kích thước lưới ngoài giới hạn")
    edges = np.array([float(i * pitch) for i in range(count)] + [span], dtype=float)
    # 6 × Decimal(str(1/6)) nhỏ hơn 1 nhưng chuyển sang float được đúng 1.
    if edges[-2] == edges[-1]:
        edges = edges[:-1]
    if len(edges) < 2 or not np.all(np.diff(edges) > 0):
        raise ValueError("Biên lưới không tăng nghiêm ngặt")
    return edges


def _rectangles(objects, width, depth):
    if not isinstance(objects, list) or len(objects) > 250:
        raise ValueError("Danh sách vật thể không hợp lệ")
    rects, shelves = {}, {}
    for obj in objects:
        if not isinstance(obj, dict):
            raise ValueError("Vật thể không hợp lệ")
        key, kind, rect = obj.get("id"), obj.get("kind"), obj.get("rect")
        if (
            not isinstance(key, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,79}", key)
            or key in rects or not isinstance(kind, str) or kind not in _KINDS
        ):
            raise ValueError("Mã hoặc loại vật thể không hợp lệ")
        if not isinstance(rect, list) or len(rect) != 4 or not all(map(_number, rect)):
            raise ValueError("Sai định dạng rect")
        x, y, right, back = rect
        if not (0 <= x < right <= width and 0 <= y < back <= depth):
            raise ValueError("rect suy biến hoặc ngoài sàn")
        rects[key] = rect
        if kind in _SHELVES:
            shelves[key] = rect

    nested = []
    for outer, (x, y, right, back) in shelves.items():
        for inner, (a, b, c, d) in shelves.items():
            if inner == outer or (rects[outer] == rects[inner] and outer > inner):
                continue
            if x <= a and y <= b and c <= right and d <= back:
                nested.append((outer, inner))
    return list(rects.values()), tuple(nested)


def _block_areas(xs, ys, rects):
    """Chia ô tại mỗi mép rect, lấy hợp rồi cộng các phần về ô ban đầu."""
    if not rects:
        return np.zeros((len(ys) - 1, len(xs) - 1))
    boxes = np.asarray(rects)
    x = np.union1d(xs, boxes[:, ::2])
    y = np.union1d(ys, boxes[:, 1::2])
    covered = np.zeros((len(y) - 1, len(x) - 1), dtype=bool)
    for left, front, right, back in boxes:
        i, j = np.searchsorted(x, [left, right])
        start, stop = np.searchsorted(y, [front, back])
        covered[start:stop, i:j] = True
    areas = np.outer(np.diff(y), np.diff(x)) * covered
    rows = np.add.reduceat(areas, np.searchsorted(y, ys[:-1]), axis=0)
    return np.add.reduceat(rows, np.searchsorted(x, xs[:-1]), axis=1)


def _classify(data, shape, step):
    try:
        archive = np.load(BytesIO(data), allow_pickle=False)
        if not isinstance(archive, np.lib.npyio.NpzFile):
            raise ValueError("Cần tệp support.npz")
        with archive:
            if sorted(archive.files) != _MEMBERS:
                raise ValueError("Sai thành phần support.npz")
            pitch = archive["step_m"]
            if (not isinstance(pitch, np.ndarray) or pitch.shape != ()
                    or pitch.dtype.kind not in "iuf" or pitch.item() != step):
                raise ValueError("step_m không khớp quality.grid_m")
            floor, obstacle = archive["observed_floor"], archive["obstacle_support"]
            for counts in (floor, obstacle):
                if (not isinstance(counts, np.ndarray) or counts.shape != shape
                        or counts.dtype.kind not in "iu" or np.any(counts < 0)):
                    raise ValueError("Sai kích thước hoặc số đếm bằng chứng")
    except (BadZipFile, EOFError) as exc:
        raise ValueError("Tệp support.npz hỏng") from exc
    # Cùng quy ước với ShopMap drawing.evidence. Một điểm cao chưa đủ.
    code = (floor > 0).astype(np.uint8) + 2 * (obstacle > 1).astype(np.uint8)
    return np.asarray(STATES)[code]


def load_support_grid(
    scene: str | Path | bytes,
    support: str | Path | bytes,
    *,
    map_sha256: str | None = None,
    support_sha256: str | None = None,
    enabled: bool = False,
) -> SupportGrid | None:
    """Nhận đường dẫn hoặc bytes gốc. Khi tắt trả None trước khi đọc tệp.

    Khi bật, bên gọi phải cung cấp hai băm đã ghim cùng nhau. Kiểm phần
    hình học sàn của scene v1, không thay bước xác thực camera của Studio.
    """
    if enabled is False:
        return None
    if enabled is not True:
        raise ValueError("enabled phải là bool")
    map_sha256 = _pin(map_sha256, "scene.json")
    support_sha256 = _pin(support_sha256, "support.npz")
    raw = _pinned(scene, map_sha256, "scene.json")
    data = _pinned(support, support_sha256, "support.npz")
    doc = json.loads(raw.decode("utf-8-sig"))
    if not isinstance(doc, dict) or type(doc.get("version")) is not int or doc["version"] != 1:
        raise ValueError("Cần scene ShopMap v1")
    axes = doc.get("coordinate_system")
    if not isinstance(axes, str) or axes.replace(" ", "") != _AXES.replace(" ", ""):
        raise ValueError("Sai hệ tọa độ ShopMap")
    origin = doc.get("asset_type", "reconstructed")
    if origin not in ("synthetic", "reconstructed") or (
        origin == "synthetic" and doc.get("synthetic_fixture") is not True
    ):
        raise ValueError("Sai nguồn cảnh")
    width, depth = doc.get("width"), doc.get("depth")
    quality = doc.get("quality")
    step = quality.get("grid_m") if isinstance(quality, dict) else None
    if not all(_number(v) and 0.2 < v <= 100 for v in (width, depth)):
        raise ValueError("Sai kích thước sàn")
    if not _number(step) or step <= 0:
        raise ValueError("Sai quality.grid_m")
    xs, ys = _edges(width, step), _edges(depth, step)
    shape = (len(ys) - 1, len(xs) - 1)
    if math.prod(shape) > 1_000_000:
        raise ValueError("Lưới quá lớn")
    rects, nested = _rectangles(doc.get("objects"), width, depth)
    states = _classify(data, shape, step)
    areas = np.outer(np.diff(ys), np.diff(xs))
    # Tránh phần dư âm do làm tròn khi cộng nhiều mảnh của một ô phủ kín.
    block = np.minimum(_block_areas(xs, ys, rects), areas)
    for layer in (states, areas, block):
        layer.setflags(write=False)
    return SupportGrid(
        map_sha256, support_sha256, origin, width, depth, step,
        states, areas, block, len(rects), nested,
    )
