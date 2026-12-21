"""Kiểm thử synthetic trong bộ nhớ, không cần dữ liệu hoặc camera cửa hàng."""

from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import unittest
from unittest.mock import patch

import numpy as np

from packages.shopmap.support_grid import load_support_grid


def scene_bytes(**changes):
    scene = {
        "version": 1,
        "asset_type": "synthetic",
        "synthetic_fixture": True,
        "coordinate_system": "X right, Y back, Z up. metres (approx.). glTF = (X, Z, -Y)",
        "width": 2.25,
        "depth": 1.5,
        "quality": {"grid_m": 1.0},
        "objects": [],
    }
    return json.dumps({**scene, **changes}).encode("utf-8")


def npz_bytes(**changes):
    data = {
        "observed_floor": np.array([[0, 2, 0], [2, 0, 5]], dtype=np.int64),
        "obstacle_support": np.array([[0, 0, 2], [2, 1, 1]], dtype=np.uint16),
        "step_m": 1.0,
    }
    buffer = BytesIO()
    np.savez_compressed(buffer, **{**data, **changes})
    return buffer.getvalue()


def pins(scene, support):
    # Chỉ fixture tự tạo mới ghim ngay tại chỗ.
    return {"map_sha256": sha256(scene).hexdigest(), "support_sha256": sha256(support).hexdigest()}


def diagnostic(scene, support):
    return load_support_grid(scene, support, enabled=True, **pins(scene, support))


def box(key, rect, kind="shelf"):
    return {"id": key, "kind": kind, "rect": rect}


class SupportGridTests(unittest.TestCase):
    def test_roundoff_cannot_add_zero_area_column(self):
        step = 1/6
        scene = scene_bytes(width=1., depth=1., quality={"grid_m": step},
                            objects=[box("01", [0., 0., 1., 1.])])
        arr = np.zeros((6, 6), dtype=np.uint16)
        result = diagnostic(scene, npz_bytes(step_m=step, observed_floor=arr, obstacle_support=arr))
        self.assertEqual(result.states.shape, (6, 6))
        self.assertTrue((result.cell_area_m2 > 0).all())
        self.assertAlmostEqual(result.summary()["block_area_m2"], 1.)

    def test_disabled_does_no_io(self):
        with patch.object(Path, "read_bytes", side_effect=AssertionError):
            self.assertIsNone(load_support_grid("missing.json", "missing.npz"))
            for flag in (1, "true", None):
                with self.assertRaisesRegex(ValueError, "enabled"):
                    load_support_grid("missing.json", "missing.npz", enabled=flag)

    def test_both_pins_required_and_bound_to_exact_bytes(self):
        scene, support = scene_bytes(), npz_bytes()
        expected = pins(scene, support)
        for key in expected:
            for invalid in (None, "", " " * 64, "0" * 64):
                with self.subTest(key=key, invalid=invalid), self.assertRaisesRegex(ValueError, "SHA-256"):
                    load_support_grid(scene, support, enabled=True, **{**expected, key: invalid})
        with self.assertRaisesRegex(ValueError, "scene.json"):
            load_support_grid(scene + b" ", support, enabled=True, **expected)
        same_shape = npz_bytes(observed_floor=np.zeros((2, 3), dtype=int))
        with self.assertRaisesRegex(ValueError, "support.npz"):
            load_support_grid(scene, same_shape, enabled=True, **expected)

    def test_paths_read_once_and_bom_included_in_hash(self):
        scene = b"\xef\xbb\xbf" + scene_bytes(asset_type="reconstructed", synthetic_fixture=False)
        support = npz_bytes()
        with patch.object(Path, "read_bytes", side_effect=[scene, support]) as read:
            result = load_support_grid(Path("scene.json"), "support.npz", enabled=True, **pins(scene, support))
        self.assertEqual(read.call_count, 2)
        report = result.summary()
        self.assertEqual(report["frame_id"], "shopmap:" + sha256(scene).hexdigest())
        self.assertEqual(report["support_sha256"], sha256(support).hexdigest())
        self.assertEqual(report["provenance"], "reconstructed")
        self.assertEqual(report["mode"], "diagnostic_only")
        self.assertFalse(report["scale_verified"])
        self.assertFalse(report["walkability_verified"])
        self.assertFalse(report["physical_sync_verified"])
        self.assertIsNone(report["physical_accuracy"])
        self.assertNotIn("walkable", report)
        json.dumps(report, allow_nan=False)

    def test_states_thresholds_axes_and_clipped_last_cell(self):
        grid = diagnostic(scene_bytes(), npz_bytes())
        np.testing.assert_array_equal(grid.states, [
            ["unknown", "floor", "obstacle"],
            ["conflict", "unknown", "floor"],
        ])
        np.testing.assert_allclose(grid.cell_area_m2, [[1, 1, 0.25], [0.5, 0.5, 0.125]])
        report = grid.summary()
        self.assertEqual(report["shape_yx"], [2, 3])
        self.assertEqual(report["provenance"], "synthetic")
        self.assertFalse(grid.block_mask.any())
        classes = report["classes"]
        self.assertEqual({k: v["cells"] for k, v in classes.items()},
                         {"unknown": 2, "floor": 2, "obstacle": 1, "conflict": 1})
        self.assertEqual({k: v["area_m2"] for k, v in classes.items()},
                         {"unknown": 1.5, "floor": 1.125, "obstacle": 0.25, "conflict": 0.5})
        self.assertEqual(sum(v["area_m2"] for v in classes.values()), grid.width * grid.depth)
        for layer in (grid.states, grid.cell_area_m2, grid.block_area_m2):
            with self.assertRaises(ValueError):
                layer[0, 0] = layer[0, 1]

    def test_partial_rectangles_union_and_nested_warning_do_not_change_evidence(self):
        objects = [
            box("small", [1, 0.2, 1.4, 1], "rack"),
            box("large", [0.8, 0, 2.25, 1.25]),
            box("overlap", [0.5, 0, 1.5, 0.5]),
            box("other", [1.1, 0.25, 1.3, 0.4], "table"),
        ]
        grid = diagnostic(scene_bytes(objects=objects), npz_bytes())
        np.testing.assert_allclose(grid.block_area_m2, [[0.35, 1, 0.25], [0.05, 0.25, 0.0625]])
        np.testing.assert_array_equal(grid.states, diagnostic(scene_bytes(), npz_bytes()).states)
        report = grid.summary()
        self.assertEqual(report["object_count"], 4)
        self.assertEqual(report["warnings"], [
            {"code": "NESTED_SHELVES", "outer": "large", "inner": "small"}
        ])
        self.assertAlmostEqual(report["block_area_m2"], 1.45 * 1.25 + 0.3 * 0.5)
        for state, area in (("unknown", 0.6), ("floor", 1.0625), ("obstacle", 0.25), ("conflict", 0.05)):
            self.assertAlmostEqual(report["classes"][state]["block_area_m2"], area)

    def test_coincident_shelves_warn_once_touching_edges_do_not_block(self):
        rect = [0, 0, 1, 1]
        objects = [box("B", rect, "stock"), box("A", rect), box("C", [1, 0, 2, 1])]
        grid = diagnostic(scene_bytes(objects=objects), npz_bytes())
        self.assertEqual(grid.nested_shelves, (("A", "B"),))
        self.assertEqual(grid.summary()["block_area_m2"], 2)
        self.assertEqual(grid.summary()["classes"]["unknown"]["block_cells"], 1)
        np.testing.assert_array_equal(grid.block_mask, [[True, True, False], [False, False, False]])

    def test_block_union_matches_independent_quarter_metre_tiles(self):
        # Các cạnh nằm đúng trên ô nhỏ 0,25 m. Đếm ô nhỏ một lần dù nhiều rect phủ.
        rng = np.random.default_rng(22)
        for count in (1, 4, 12, 30):
            tiles = np.zeros((6, 9), dtype=bool)
            objects = []
            for i in range(count):
                x, right = sorted(rng.choice(10, size=2, replace=False))
                y, back = sorted(rng.choice(7, size=2, replace=False))
                tiles[y:back, x:right] = True
                rect = [float(v) / 4 for v in (x, y, right, back)]
                objects.append(box(str(i), rect, "table"))
            grid = diagnostic(scene_bytes(objects=objects), npz_bytes())
            reference = [[tiles[y:y+4, x:x+4].sum() / 16 for x in (0, 4, 8)] for y in (0, 4)]
            np.testing.assert_array_equal(grid.block_area_m2, reference)

    def test_single_partial_cell_preserves_unknown_inside_rect(self):
        scene = scene_bytes(width=0.6, depth=0.4, objects=[box("A", [0, 0, 0.2, 0.3])])
        grid = diagnostic(scene, npz_bytes(observed_floor=[[0]], obstacle_support=[[0]]))
        self.assertEqual(grid.states[0, 0], "unknown")
        self.assertAlmostEqual(grid.cell_area_m2[0, 0], 0.24)
        self.assertAlmostEqual(grid.block_area_m2[0, 0], 0.06)

    def test_decimal_edges_do_not_create_spurious_intersections(self):
        scene = scene_bytes(width=0.4, depth=0.3, quality={"grid_m": 0.1},
                            objects=[box("A", [0.3, 0, 0.4, 0.3])])
        empty = np.zeros((3, 4), dtype=np.uint32)
        grid = diagnostic(scene, npz_bytes(step_m=0.1, observed_floor=empty, obstacle_support=empty))
        self.assertFalse(grid.block_mask[:, :3].any())
        self.assertTrue(grid.block_mask[:, 3].all())
        self.assertAlmostEqual(grid.block_area_m2.sum(), 0.03)
        self.assertAlmostEqual(grid.cell_area_m2.sum(), 0.12)

    def test_reject_bad_scene_even_when_pinned(self):
        for change in (dict(version=True), dict(version=2), dict(coordinate_system="mm"),
                       dict(width=True), dict(width=float("nan")), dict(depth=-1), dict(quality={}),
                       dict(quality={"grid_m": 0}), dict(quality={"grid_m": 1.01}),
                       dict(synthetic_fixture=False), dict(asset_type="real"), dict(width=3.1)):
            with self.subTest(change=change), self.assertRaises(ValueError):
                diagnostic(scene_bytes(**change), npz_bytes())

    def test_reject_invalid_rectangles_and_duplicate_ids(self):
        good = box("A", [0, 0, 1, 1])
        for objects in ([good, good], [box("A", [-1, 0, 1, 1])], [box("A", [0, 0, 3, 1])],
                        [box("A", [1, 0, 1, 1])], [box("A", [0, 0, 1, float("nan")])],
                        [box("A", [0, 0, 1])], [box("A", [0, 0, 1, 1], "unknown")]):
            with self.subTest(objects=objects), self.assertRaises(ValueError):
                diagnostic(scene_bytes(objects=objects), npz_bytes())

    def test_reject_invalid_counts_shapes_and_step(self):
        for field in ("observed_floor", "obstacle_support"):
            for counts in (np.zeros((3, 2), int), np.zeros((2, 3, 1), int),
                           np.zeros((2, 3), bool), np.ones((2, 3), float),
                           np.full((2, 3), -1), np.full((2, 3), None, object)):
                with self.subTest(field=field, dtype=counts.dtype, shape=counts.shape), self.assertRaises(ValueError):
                    diagnostic(scene_bytes(), npz_bytes(**{field: counts}))
        for step in (0, True, -1.0, 1.01, float("inf"), float("nan"), [1.0]):
            with self.subTest(step=step), self.assertRaises(ValueError):
                diagnostic(scene_bytes(), npz_bytes(step_m=step))

    def test_reject_missing_extra_or_damaged_npz(self):
        incomplete = BytesIO()
        np.savez(incomplete, step_m=1)
        for data in (incomplete.getvalue(), npz_bytes(extra=1), b"", b"invalid", npz_bytes()[:-20]):
            with self.assertRaises(ValueError):
                diagnostic(scene_bytes(), data)
