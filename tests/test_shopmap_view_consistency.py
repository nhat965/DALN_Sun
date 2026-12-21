"""Kiểm tra pinhole bằng cảnh synthetic trong bộ nhớ, không đọc cache."""

import json
import unittest

import numpy as np

from packages.shopmap.view_consistency import compare_views, common_support


def scene(k=2, h=1, w=1):
    return {
        "K": np.tile(np.eye(3), (k, 1, 1)),
        "E": np.tile(np.eye(3, 4), (k, 1, 1)),
        "z": np.ones((k, h, w)),
        "labels": np.zeros((k, h, w), dtype=np.uint8),
        "confidence": np.ones((k, h, w)),
    }


class ViewConsistencyTests(unittest.TestCase):
    def test_common_support_uses_source_pixels_not_only_cardinality(self):
        left, right = scene(w=9), scene(w=9)
        left["E"][1,0,3] = 4
        right["E"][1,0,3] = -4
        for variant in (left, right):
            self.assertEqual(compare_views(variant,enabled=True)["aggregate"]["matches"], 4)
        data = common_support({"left": left, "right": right}, enabled=True)
        self.assertEqual(data["left"]["opportunities"], 2)
        self.assertEqual(data["left"], data["right"])
        right["labels"][1,0,0] = 12
        with self.assertRaises(ValueError):
            common_support({"left": left, "right": right}, enabled=True)

    def test_disabled_does_not_read_input(self):
        self.assertEqual(compare_views(None), {"enabled": False})
        for flag in (None, 0, 1, "true"):
            with self.subTest(flag=flag), self.assertRaises(ValueError):
                compare_views(scene(), enabled=flag)

    def test_grid_order_all_directions_and_read_only(self):
        raw = scene(k=3, h=5, w=9)
        raw["confidence"][0] = 0
        raw["confidence"][1] = 11
        before = {key: a.copy() for key, a in raw.items()}
        for a in raw.values():
            a.flags.writeable = False
        report = compare_views(raw, enabled=True)
        self.assertEqual(json.loads(json.dumps(report, allow_nan=False)), report)
        self.assertEqual(report["mode"], "internal_consistency_proxy")
        self.assertIsNone(report["physical_accuracy"])
        pairs = report["pairs"]
        self.assertEqual([(p["source"], p["target"]) for p in pairs],
                         [(0, 1), (0, 2), (1, 0), (1, 2), (2, 0), (2, 1)])
        for p in pairs:
            self.assertEqual(p["opportunities"], 6)
            self.assertEqual(p["matches"], 6)
            self.assertEqual(p["label_agreement"], 1.0)
            self.assertEqual(p["p95_relative_error"], 0)
        self.assertEqual(report["aggregate"]["matches"], 36)
        self.assertEqual(raw.keys(), before.keys())
        for key in raw:
            np.testing.assert_array_equal(raw[key], before[key])

    def test_axial_depth_world_to_camera_and_nearest_off_grid(self):
        raw = scene(h=5, w=5)
        raw["z"].fill(0)
        raw["K"][0] = [[4, 0, 2], [0, 2, 2], [0, 0, 1]]
        raw["K"][1] = [[5, 0, 1], [0, 4, 1], [0, 0, 1]]
        raw["E"][0] = [[0, -1, 0, 1], [1, 0, 0, 0], [0, 0, 1, 1]]
        raw["E"][1] = [[0, 0, 1, 0], [0, 1, 0, 1], [-1, 0, 0, 1]]
        # (4,0) → (1,-2,2) → thế giới (-2,0,1) → (1,1,3) → (8/3,7/3).
        raw["z"][0, 0, 4] = 2
        raw["z"][1, 2, 3] = 3
        forward, reverse = compare_views(raw, enabled=True)["pairs"]
        self.assertEqual(forward["matches"], 1)
        self.assertEqual(forward["median_relative_error"], 0)
        self.assertEqual(reverse["opportunities"], 0)

    def test_inclusive_threshold_direction_and_label_denominator(self):
        raw = scene(w=13)
        raw["z"][0, 0, ::4] = [19, 21, 18, 24]
        raw["z"][1] = 20
        raw["labels"][0, 0, 4] = 1
        forward, reverse = compare_views(raw, enabled=True)["pairs"]
        self.assertEqual(forward["opportunities"], 4)
        self.assertEqual(forward["matches"], 2)
        self.assertEqual(forward["occluded"], 1)
        self.assertEqual(forward["free_space_conflicts"], 1)
        self.assertEqual(forward["occlusion_rate"], 0.25)
        self.assertEqual(forward["free_space_conflict_rate"], 0.25)
        self.assertEqual(forward["label_matches"], 1)
        self.assertEqual(forward["label_agreement"], 0.5)
        self.assertAlmostEqual(forward["median_relative_error"], 0.075)
        self.assertAlmostEqual(forward["p95_relative_error"], 0.185)
        self.assertEqual(reverse["matches"], 1)
        self.assertEqual(reverse["occluded"], 2)
        self.assertEqual(reverse["free_space_conflicts"], 1)
        self.assertEqual(reverse["label_agreement"], 0)

    def test_each_source_sample_counts_even_at_same_target_pixel(self):
        raw = scene(w=5)
        raw["K"][0, 0, 0] = 10
        raw["z"][0, 0, 4] = 2
        raw["z"][1, 0, 1:] = 0
        forward = compare_views(raw, enabled=True)["pairs"][0]
        self.assertEqual(forward["opportunities"], 2)
        self.assertEqual(forward["matches"], 1)
        self.assertEqual(forward["occluded"], 1)

    def test_pooled_samples_not_average_of_pairs(self):
        raw = scene(w=6)
        raw["E"][1, 0, 3] = 1
        raw["z"][1, 0, 5] = 2
        raw["labels"][0, 0, 3] = 2
        # Chiều đi 0→1, 4→5. Chiều về chỉ còn 4→3. Sai lệch gộp [0, 0.5, 0].
        report = compare_views(raw, enabled=True)
        self.assertEqual([p["opportunities"] for p in report["pairs"]], [2, 1])
        total = report["aggregate"]
        self.assertEqual(total["opportunities"], 3)
        self.assertAlmostEqual(total["match_rate"], 2 / 3)
        self.assertEqual(total["label_agreement"], 0.5)
        self.assertEqual(total["median_relative_error"], 0)
        self.assertAlmostEqual(total["p95_relative_error"], 0.45)

    def test_invalid_depth_person_and_ignore_on_both_sides(self):
        raw = scene(w=49)
        for i, offset in enumerate((0, 24)):
            raw["z"][i, 0, offset:offset + 16:4] = [0, -1, np.inf, np.nan]
            raw["labels"][i, 0, offset + 16:offset + 24:4] = [12, 255]
        raw["labels"][:, 0, 48] = 149
        for pair in compare_views(raw, enabled=True)["pairs"]:
            self.assertEqual(pair["opportunities"], 1)
            self.assertEqual(pair["matches"], 1)

    def test_reject_behind_on_plane_and_outside_without_clipping(self):
        for shift in ((0, 0, -2), (0, 0, -1), (-1, 0, 0), (0, 1, 0), (1e40, 0, 0)):
            with self.subTest(shift=shift):
                raw = scene()
                raw["E"][1, :, 3] = shift
                self.assertEqual(compare_views(raw, enabled=True)["pairs"][0]["opportunities"], 0)

    def test_zero_denominators_are_null(self):
        raw = scene()
        raw["z"][0] = 2
        total = compare_views(raw, enabled=True)["aggregate"]
        self.assertEqual(total["match_rate"], 0)
        self.assertIsNone(total["label_agreement"])
        raw["z"][1] = np.nan
        report = compare_views(raw, enabled=True)
        json.dumps(report, allow_nan=False)
        for result in [*report["pairs"], report["aggregate"]]:
            self.assertEqual(result["opportunities"], 0)
            for key in (
                "match_rate", "occlusion_rate", "free_space_conflict_rate",
                "label_agreement", "median_relative_error", "p95_relative_error",
            ):
                self.assertIsNone(result[key])

    def test_invalid_inputs(self):
        raw = scene()
        invalid = [
            None, {}, scene(k=1), scene(h=0), {k: v for k, v in raw.items() if k != "confidence"},
            {**raw, "K": np.eye(3)}, {**raw, "E": np.zeros((2, 4, 4))},
            {**raw, "z": np.ones((2, 1))}, {**raw, "z": raw["z"].astype(complex)},
            {**raw, "labels": raw["labels"].astype(float)},
            {**raw, "labels": np.zeros((2, 2, 1), int)},
            {**raw, "confidence": np.ones((1, 1, 1))},
        ]
        for key, index, value in (
            ("K", (0, 0, 0), 0), ("K", (0, 1, 1), -1), ("K", (1, 2, 1), 1),
            ("K", (0, 1, 2), np.nan), ("E", (0, 2, 3), np.inf),
            ("E", (0, 0, 0), -1), ("E", (1, 2, 2), 2), ("labels", (0, 0, 0), 150),
            ("confidence", (0, 0, 0), np.nan), ("confidence", (1, 0, 0), -1),
        ):
            bad = scene()
            bad[key][index] = value
            invalid.append(bad)
        for case, bad in enumerate(invalid):
            with self.subTest(case=case), self.assertRaises(ValueError):
                compare_views(bad, enabled=True)
