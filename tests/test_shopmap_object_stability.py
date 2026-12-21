"""M08 · Chỉ dùng hình học synthetic trong bộ nhớ, không nạp dữ liệu cửa hàng."""

from copy import deepcopy
from hashlib import sha256
import json
from pathlib import Path
import unittest
from unittest.mock import Mock, mock_open, patch

import numpy as np

from packages.shopmap import object_stability as stability
from scripts import shopmap_floor_audit as adapter
from scripts import shopmap_object_stability as cli


def box(key, x, right, kind="shelf", views=("C1",)):
    return dict(id=key, kind=kind, rect=[x, 0, right, 1], height=1.5,
                views=list(views), support_points=50, assumed_depth=False)


def match(before, after):
    return stability._match({o["id"]: o for o in before}, {o["id"]: o for o in after})


class AssignmentTests(unittest.TestCase):
    def test_three_half_overlaps_beat_two_perfect_matches(self):
        before = [box(str(i), i, i + 3) for i in range(3)]
        after = [box(str(i), i + 1, i + 4) for i in range(3)]
        pairs = match(before, after)
        self.assertEqual(len(pairs), 3)
        self.assertEqual({p["id"] for p in pairs.values()}, {"0", "1", "2"})
        self.assertEqual(sum(p["iou"] for p in pairs.values()), 1.5)

    def test_total_iou_breaks_tie_and_ids_do_not(self):
        before = [box("a", 0, 4), box("b", 1, 5)]
        after = [box("a", 1, 5), box("b", 0, 4)]
        pairs = match(before, after)
        self.assertEqual([pairs[k]["id"] for k in ("a", "b")], ["b", "a"])
        self.assertEqual(sum(p["iou"] for p in pairs.values()), 2)
        self.assertEqual(list(match(before, after[:1])), ["b"])
        self.assertEqual(match(before[:1], after)["a"]["id"], "b")

    def test_exact_threshold_type_and_no_candidate(self):
        original = [box("a", .1, .4)]
        self.assertEqual(match(original, [box("b", .2, .5)])["a"]["iou"], .5)
        self.assertFalse(match(original, [box("b", .201, .501), box("a", .1, .4, "rack")]))
        self.assertFalse(match(original, []))

    def test_occupied_area_counts_overlap_once(self):
        before = [box("a", 0, 2), box("b", 1, 3)]
        result = stability._footprint(before, [box("c", 2, 4)])
        self.assertEqual(result, dict(originalAreaM2=3., remainingAreaM2=2., footprintIoU=.25))
        self.assertIsNone(stability._footprint([], [])["footprintIoU"])


class StabilityTests(unittest.TestCase):
    def setUp(self):
        self.views = [dict(id=f"C{i}", files=[f"synthetic-{i}"]) for i in range(1, 4)]
        self.scene = dict(
            version=1, width=8., depth=5., coordinate_system="synthetic XY",
            assumed_camera_height_m=2.5, scale_verified=False,
            cameras=self.views, quality=dict(grid_m=.07, point_count=6),
            objects=[box("01", 1, 2), box("02", 3, 4, "counter", ("C2", "C3"))],
        )
        self.cloud = (
            np.array([[i, 1., 1.] for i in range(6)]),
            np.array([10, 45, 45, 10, 45, 45]), np.array([0, 1, 2, 0, 1, 2]),
        )
        for arr in self.cloud:
            arr.flags.writeable = False
        self.outputs = [
            (deepcopy(self.scene["objects"]), None, None),
            ([box("01", 3, 4, "counter", ("C2", "C3")), box("02", 1, 2, "table", ("C2",))],
             None, None),
            ([box("01", 1.2, 2.2), box("02", 3, 4, "counter", ("C3",)),
              box("03", 5, 6, "shelf", ("C3",))], None, None),
            ValueError("Chưa tách được vật cố định khỏi sàn. Thêm góc có kệ."),
        ]

    def test_disabled_reads_nothing_and_rejects_truthy_flags(self):
        with patch.object(adapter, "load_site", side_effect=AssertionError):
            self.assertIsNone(cli.audit("missing"))
            self.assertIsNone(stability.evaluate(None, None, None))
            for flag in (1, "false", None):
                with self.assertRaises(ValueError):
                    cli.audit("missing", enabled=flag)
                with self.assertRaises(ValueError):
                    stability.evaluate(None, None, None, enabled=flag)

    def test_one_fixed_frame_and_original_source_indices(self):
        before = deepcopy(self.scene)
        extract = Mock(side_effect=self.outputs)
        result = stability.evaluate(self.scene, self.cloud, extract, enabled=True)
        self.assertEqual(self.scene, before)
        self.assertEqual(extract.call_count, 4)
        for i, call in enumerate(extract.call_args_list, start=-1):
            self.assertEqual(call.args[3:], (8., 5., .07))
            for original, filtered in zip(self.cloud, call.args[:3], strict=True):
                np.testing.assert_array_equal(filtered, original[self.cloud[2] != i])
        self.assertEqual([f["removedPoints"] for f in result["leaveOneOut"]], [2] * 3)
        json.dumps(result, allow_nan=False)

    def test_single_view_shelf_type_change_and_empty_fold(self):
        result = stability.evaluate(self.scene, self.cloud, Mock(side_effect=self.outputs),
                                    enabled=True)
        first, second, third = result["leaveOneOut"]
        self.assertEqual([first["all"][k] for k in ("kept", "lost", "added")], [1, 1, 1])
        self.assertEqual(first["all"]["footprintIoU"], 1)
        self.assertEqual(first["shelves"]["footprintIoU"], 0)
        self.assertEqual(first["byKind"]["table"]["added"], 1)
        self.assertEqual(first["addedObjects"][0]["id"], "02")
        self.assertEqual(second["shelves"]["added"], 1)
        self.assertAlmostEqual(second["shelves"]["meanIoU"], 2 / 3)
        self.assertAlmostEqual(second["shelves"]["meanCenterShiftM"], .2)
        self.assertAlmostEqual(second["shelves"]["footprintIoU"], .8 / 2.2)
        self.assertEqual(third["all"]["lost"], 2)
        self.assertIsNone(third["all"]["meanIoU"])
        self.assertIsNone(third["shelves"]["meanCenterShiftM"])
        shelf, counter = result["objects"]
        self.assertEqual((shelf["viewCount"], shelf["reproducedFolds"]), (1, 1))
        self.assertEqual(shelf["reproducedWithoutSupportingView"], 0)
        self.assertIsNone(shelf["byOmittedCamera"]["C1"])
        self.assertEqual(shelf["byOmittedCamera"]["C2"]["views"], ["C1"])
        self.assertEqual(counter["reproducedFolds"], 2)
        self.assertEqual(counter["reproducedWithoutSupportingView"], 1)
        strata = result["byOriginalViewCount"]
        self.assertEqual(strata["shelves"]["1"]["trials"], 3)
        self.assertEqual(strata["shelves"]["1"]["supportingViewOmitted"]["lost"], 1)
        self.assertEqual(strata["all"]["2"]["kept"], 2)
        self.assertEqual(second["all"]["byOriginalViewCount"]["2"]["kept"], 1)

    def test_bad_source_geometry_or_unexpected_exception_fails_closed(self):
        xyz, labels, sources = self.cloud
        for invalid in (sources.astype(float), sources + 1, sources[:3]):
            with self.assertRaises(ValueError):
                stability.evaluate(self.scene, (xyz, labels, invalid), Mock(), enabled=True)
        for fault in (([box("01", 1, 2)], None, None),  # C1 đã bị bỏ
                      ([box("01", 2, 2, views=("C2",))], None, None),
                      ValueError("Lỗi khác")):
            with self.assertRaises(ValueError):
                stability.evaluate(self.scene, self.cloud, Mock(side_effect=[self.outputs[0], fault]),
                                   enabled=True)
        extract = Mock(return_value=([], None, None))
        with self.assertRaisesRegex(ValueError, "đủ góc"):
            stability.evaluate(self.scene, self.cloud, extract, enabled=True)
        extract.assert_called_once()

    def test_pinned_export_checked_before_ablation(self):
        rec = Mock(spec=["reconstruct", "extract_objects"])
        rec.reconstruct.return_value = self.scene, {"step_m": .07}, self.cloud
        rec.extract_objects.side_effect = self.outputs
        info = dict(heightMedian=2.5, revision="synthetic", manifest="mock", sceneCalibration="mock")
        raw = {"synthetic": True}
        exported = dict(self.scene, asset_type="reconstructed")
        payload = json.dumps(exported).encode()
        with (patch.object(adapter, "load_site", return_value=(rec, info, self.views, raw)) as load,
              patch.object(adapter, "PINS", {cli.SCENE: sha256(payload).hexdigest()}),
              patch.object(Path, "read_bytes", return_value=payload) as read,
              patch.object(adapter, "sha", return_value="synthetic")):
            report = cli.audit("synthetic", enabled=True)
            load.assert_called_once_with("synthetic")
            rec.reconstruct.assert_called_once_with(raw, self.views, 2.5)
            self.assertEqual(report["status"], "MAP_ONLY")
            self.assertIsNone(report["physicalAccuracy"])
            self.assertFalse(report["scaleVerified"])
            self.assertFalse(report["physicalSyncVerified"])
            self.assertEqual(rec.extract_objects.call_count, 4)
            rec.extract_objects.reset_mock()
            read.return_value = payload + b" "
            with self.assertRaisesRegex(ValueError, "bản xuất Crop"):
                cli.audit("synthetic", enabled=True)
            read.return_value = payload
            rec.reconstruct.return_value = dict(self.scene, width=9.), {"step_m": .07}, self.cloud
            with self.assertRaisesRegex(ValueError, "Khung sàn"):
                cli.audit("synthetic", enabled=True)
            changed = deepcopy(self.scene)
            changed["objects"][0]["views"] = ["C2"]
            rec.reconstruct.return_value = changed, {"step_m": .07}, self.cloud
            with self.assertRaisesRegex(ValueError, "Đối tượng"):
                cli.audit("synthetic", enabled=True)
            rec.extract_objects.assert_not_called()

    def test_cli_exclusive_and_finite_writes_only(self):
        output = mock_open()
        report = dict(results=dict(leaveOneOut=[]))
        with (patch.object(cli.sys, "argv", ["audit", "synthetic", "out.json"]),
              patch.object(cli, "audit", return_value=report) as audit,
              patch.object(Path, "open", output), patch.object(Path, "exists") as exists,
              patch("builtins.print")):
            exists.return_value = True
            with self.assertRaises(FileExistsError):
                cli.main()
            audit.assert_not_called()
            exists.return_value = False
            cli.main()
            audit.assert_called_once_with(Path("synthetic"), enabled=True)
            output.assert_called_once_with("x", encoding="utf-8")
            self.assertEqual(json.loads(output().write.call_args.args[0]), report)
            output.reset_mock()
            report["invalid"] = float("nan")
            with self.assertRaises(ValueError):
                cli.main()
            output.assert_not_called()
