"""Unit oracles for projection and interval eligibility, with synthetic inputs."""
import unittest

from packages.spatial_foundation.studio_inference import Heatmap, project


class StudioInferenceTest(unittest.TestCase):
    def test_camera_ground_status(self):
        calibration = {
            "imageToWorld": [0.01, 0, 0, 0, 0.01, 0, 0, 0, 1],
            "coveragePolygon": [[0, 0], [5, 0], [5, 5], [0, 5]],
            "bounds": [-1, -1, 6, 6],
            "floors": [[[0, 0], [3, 0], [3, 3], [0, 3]]],
        }
        self.assertEqual(project([150, 225], 800, 600, calibration, True), ([1.5, 2.25, 0], "PROJECTED"))
        self.assertEqual(project([400, 225], 800, 600, calibration, True), (None, "OUTSIDE_DESIGN_FLOOR"))
        self.assertEqual(project([550, 225], 800, 600, calibration, True), (None, "OUTSIDE_CALIBRATION_COVERAGE"))
        self.assertEqual(project([150, 600], 800, 600, calibration, True), (None, "OUTSIDE_ENCODED_IMAGE"))
        self.assertEqual(project([150, 225], 800, 600, None, True), (None, "UNCALIBRATED"))

    def test_heat_uses_actual_elapsed_and_cannot_bridge_gaps(self):
        heat = Heatmap(10)
        a = {"track": [0.1, 0.2, 0]}
        heat.observe(0, 0.00, a)
        heat.observe(1, 0.11, a)
        heat.observe(2, 0.20, {})
        heat.observe(3, 0.31, a)
        heat.observe(4, 0.70, a)
        heat.observe(6, 0.80, a)
        heat.observe(7, 0.89, {"other": [0.1, 0.2, 0]})
        heat.observe(8, 1.01, {"other": [1.1, 1.2, 0]})
        out = heat.result()
        self.assertAlmostEqual(out["seconds"], 0.23)
        self.assertEqual(len(out["cells"]), 1)
        self.assertEqual([out["cells"][0][key] for key in ("x", "y")], [0, 0])


if __name__ == "__main__":
    unittest.main()
