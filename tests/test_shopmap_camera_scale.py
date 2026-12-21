"""M06 · Chỉ dùng camera và điểm sàn tổng hợp, không ghi báo cáo ra đĩa."""

import json
from pathlib import Path
from unittest import TestCase
from unittest.mock import mock_open, patch

import numpy as np

from packages.shopmap.camera_scale import evaluate, fit_scales
from scripts import shopmap_scale_audit as cli


def plane(points, labels, sources, centers):
    # Pháp tuyến theo X trong hệ dự đoán. Dời sàn khi mẫu khớp thay đổi.
    a = np.array([points[:, 0].mean(), 0., 0.])
    normal = np.array([1., 0., 0.])
    return a, normal, (centers - a) @ normal, 1.


class ScaleTest(TestCase):
    def setUp(self):
        xyz = np.array([[0., 0., 1.], [4., 0., 2.], [1., 2., 3.],
                        [0., 3., 4.], [3., 4., 5.]])
        self.centers = xyz[:, [2, 0, 1]] + [7., 3., -2.]
        self.ref = 2.5 * xyz + [10., -3., 0.]
        self.sources = np.repeat([0, 1, 2, 4], 80)  # Góc 3 không có điểm sàn.
        self.points = np.column_stack((np.full(320, 7.), self.sources, np.arange(320)))

    def test_exact_similarity_and_disjoint_folds(self):
        calls = []

        def record(p, labels, v, c):
            calls.append((p, v, c))
            return plane(p, labels, v, c)

        for a in (self.points, self.sources, self.centers, self.ref):
            a.flags.writeable = False
        data = evaluate(self.points, self.sources, self.centers, self.ref, record)
        self.assertEqual(len(calls), 6)
        self.assertEqual(len(data["leaveOneOut"]), 5)
        for i, fold in enumerate(data["leaveOneOut"]):
            p, v, c = calls[i + 1]
            train = np.delete(np.arange(5), i)
            self.assertEqual(fold["testCamera"], i)
            self.assertEqual(fold["trainCameras"], train.tolist())
            self.assertEqual(fold["trainPairs"], 6)
            self.assertEqual(fold["testFloorPoints"], 0 if i == 3 else 80)
            np.testing.assert_array_equal(c, self.centers[train])
            np.testing.assert_array_equal(p, self.points[self.sources != i])
            np.testing.assert_array_equal(train[v], p[:, 1])
            for row in fold["results"].values():
                self.assertAlmostEqual(row["scale"], 2.5)
                self.assertEqual(len(row["pairErrorsM"]), 4)
        for name, row in data["held"].items():
            self.assertAlmostEqual(data["full"][name]["scale"], 2.5)
            self.assertEqual(data["full"][name]["pairs"]["n"], 10)
            self.assertEqual(row["pairs"]["n"], 20)
            self.assertEqual(row["heights"]["n"], 5)
            self.assertAlmostEqual(row["pairs"]["rmseM"], 0)
            self.assertAlmostEqual(row["heights"]["rmseM"], 0)
        json.dumps(data, allow_nan=False)

    def test_held_centers_heights_and_floor_only_affect_scoring_in_that_fold(self):
        i = 2
        self.points[self.sources == i, 0] += .5
        self.centers[i, 0] += 1
        self.ref[i] += [3., -1., 10.]
        data = evaluate(self.points, self.sources, self.centers, self.ref, plane)
        fold = data["leaveOneOut"][i]
        expected = [2.5 * np.linalg.norm(self.centers[i] - self.centers[j])
                    - np.linalg.norm(self.ref[i] - self.ref[j]) for j in fold["trainCameras"]]
        for name, row in fold["results"].items():
            self.assertAlmostEqual(row["scale"], 2.5)
            self.assertAlmostEqual(row["heightErrorM"], -7.5)
            np.testing.assert_allclose(row["pairErrorsM"], expected)
            rows = [f["results"][name] for f in data["leaveOneOut"]]
            pairs = [e for r in rows for e in r["pairErrorsM"]]
            heights = [r["heightErrorM"] for r in rows]
            for key, errors in (("pairs", pairs), ("heights", heights)):
                scores = data["held"][name][key]
                self.assertAlmostEqual(scores["rmseM"], np.linalg.norm(errors) / len(errors)**.5)
                self.assertAlmostEqual(scores["maeM"], np.mean(np.abs(errors)))

    def test_flag_held_center_below_floor_without_removing_errors(self):
        self.points[self.sources == 0, 0] -= 2.
        self.points[self.sources != 0, 0] += 1.1
        report = evaluate(self.points, self.sources, self.centers, self.ref, plane)
        self.assertEqual(report["invalidHeights"], [0])
        fold = report["leaveOneOut"][0]
        self.assertFalse(fold["aboveFittedFloor"])
        for key, values in fold["results"].items():
            self.assertLess(values["heightErrorM"], -self.ref[0, 2])
            self.assertEqual(report["held"][key]["heights"]["n"], len(self.ref))

    def test_distinct_estimators_on_stretched_square(self):
        x = np.array([[0., 0., 1.], [1., 0., 1.], [0., 1., 1.], [1., 1., 1.]])
        s = fit_scales(x, x * [2., 4., 5.], x[:, 2])
        self.assertEqual(s["baseline"], 5.)
        self.assertAlmostEqual(s["pairMedian"], np.sqrt(10))
        self.assertAlmostEqual(s["pairLeastSquares"], (3 + np.sqrt(10)) / 2)
        self.assertAlmostEqual(s["umeyama"], 3.)

    def test_umeyama_disallows_reflection(self):
        x = np.array([[1., 1., 4.], [-1., -1., 4.], [1., -1., 2.], [-1., 1., 2.]])
        s = fit_scales(x, x * [-1., 1., 1.], x[:, 2])
        self.assertAlmostEqual(s["pairMedian"], 1.)
        self.assertAlmostEqual(s["umeyama"], 1 / 3)

    def test_rejects_invalid_centers_or_support(self):
        for bad in (np.zeros_like(self.ref), self.ref[:3], self.ref * np.nan,
                    self.ref * [1, 1, -1], self.ref * [0, 0, 1], self.ref[[0, 1, 2, 3, 3]]):
            with self.assertRaises(ValueError):
                fit_scales(self.centers, bad, self.ref[:, 2])
        for bad in (self.sources - 1, self.sources + 1, self.sources.astype(float),
                    np.zeros_like(self.sources)):
            with self.assertRaises(ValueError):
                evaluate(self.points, bad, self.centers, self.ref, plane)

    def test_cli_writes_exclusively_and_rejects_nonfinite_before_open(self):
        output = mock_open()
        report = {"results": {"held": {}, "full": {}, "invalidHeights": [2]}}
        with (patch.object(cli.sys, "argv", ["audit", "synthetic", "out.json"]),
              patch.object(cli, "audit", return_value=report),
              patch.object(Path, "open", output), patch("builtins.print")):
            cli.main()
            output.assert_called_once_with("x", encoding="utf-8")
            self.assertEqual(json.loads(output().write.call_args.args[0]), report)
            output.reset_mock()
            report["invalid"] = float("nan")
            with self.assertRaises(ValueError):
                cli.main()
            output.assert_not_called()
