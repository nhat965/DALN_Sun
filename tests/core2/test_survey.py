"""M04 · Khớp, kiểm và giữ cờ chặn độc lập."""
from copy import deepcopy
import unittest

import numpy as np
from packages.core2 import survey
from scripts.core2 import survey as runner


class TestSurvey(unittest.TestCase):
    def test_full_negative_control_suite(self):
        results, _ = runner.simulations()
        good = results["expected"]
        self.assertEqual(good["check"]["xyMeters"]["n"], 5)
        self.assertEqual(good["unverifiedCameras"], [])
        self.assertEqual(good["validation"], "MAP_ONLY")
        self.assertFalse(good["release"] or good["scale_verified"])
        self.assertIsNone(good["physical_accuracy"])
        self.assertAlmostEqual(results["rejected"]["warp"]["check"]["xyMeters"]["max"], .2)
        self.assertAlmostEqual(results["rejected"]["pixel"]["check"]["perCameraPx"]["synthetic-1"]["max"], 12.)

    def test_fields_and_pixels(self):
        scene, form = runner.fixture()
        self.assertEqual(survey.check(scene)["status"], "MISSING_REFERENCE")
        for k, v in (("measure_error_m", -1), ("pixels", {}), ("map_xy", [True, 2]),
                     ("id", "  m0  "), ("support", "inferred"), ("survey_xy_m", [0., float("nan")])):
            invalid = deepcopy(form)
            invalid["marks"][-1][k] = v
            with self.assertRaises(ValueError):
                survey.check(scene, invalid)
        form["marks"][0]["pixels"]["synthetic-1"][0] = 640
        with self.assertRaises(ValueError):
            survey.check(scene, form)

    def test_measured_camera_sources_required(self):
        scene, form = runner.fixture()
        marks = form["marks"][:1]
        data = dict(step=.5, xyz=np.array([[.2, .2, 0.], [.21, .2, 0.]]), semantic=np.array([3, 28]),
                    source_index=np.array([0, 1]), states=np.array([["floor"]]),
                    blocks=np.array([[False]]), status=np.array([["observed"]]))
        survey.visible_landmarks(scene, data, marks)
        data["source_index"][1] = 0
        with self.assertRaises(ValueError):
            survey.visible_landmarks(scene, data, marks)
        data["status"][0, 0] = "unknown"
        with self.assertRaises(ValueError):
            survey.visible_landmarks(scene, data, marks)

    def test_distinct_calibration_and_observations(self):
        scene, form = runner.fixture()
        form["scope"]["calibration_version"] = "d"*64
        with self.assertRaises(ValueError):
            survey.check(scene, form)
        scene, form = runner.fixture()
        scene["provenance"] = form["scope"]["provenance"] = "reconstructed"
        form["measurement_source"] = "real"
        with self.assertRaisesRegex(ValueError, "bằng chứng"):
            survey.check(scene, form)
