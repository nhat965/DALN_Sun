import unittest
from scripts.core2 import diagnostics as diag
from scripts.core2 import box_oracle


class TestCamera(unittest.TestCase):
    def test_lag_paired_samples(self):
        refs = [{"a": (t / 10, 0.)} for t in range(16)]
        samples = []
        for t in range(16):
            diag.probe_lag(t, "a", ((t-2)/10, 0.), refs, samples)
        result = diag.lag_stats(samples)
        self.assertEqual((result["n"], result["lowest"]), (6, -2))
        refs[4] = {}
        samples = []
        diag.probe_lag(5, "a", (.3, 0.), refs, samples)
        self.assertEqual(samples, [])

    def test_other_camera_can_also_be_rejected(self):
        a, b = (2, "c"), (4, "d")
        tags = {a: "p", b: "p"}
        self.assertEqual(diag.other_cameras(tags, set(), a), (1, 0))
        self.assertEqual(diag.other_cameras(tags, {b}, a), (1, 1))
        self.assertEqual(diag.other_cameras({a: "q", b: "p"}, {b}, a), (0, 0))

    def test_nees_normalization(self):
        rows = diag.np.array([[2., 0., 1., 0., 0., 1., 0., 0., 0.]])
        r = diag.uncertainty(rows, [0., 2., 0., 0.])
        self.assertEqual((r["nees2"], r["one"], r["two"]), (1., 0., 1.))

    def test_box_only_replaces_coordinates(self):
        local = {1: [[["z", 0, 1, 2, 3, .8]]], 2: [[["z", 2, 3, 4, 5, .6]]]}
        boxes = [{1: {"x": [1, 2, 3, 4]}, 2: {}}]
        result = box_oracle.substitute(local, boxes, [{(1, "z"): "x"}])
        self.assertEqual(result[2], local[2])
        self.assertEqual(result[1][0][0], ["z", 1, 2, 3, 4, .8])
        self.assertEqual(local[1][0][0], ["z", 0, 1, 2, 3, .8])
