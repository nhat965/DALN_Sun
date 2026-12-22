"""D08. Giao tập quan sát, tách góc và kiểm mốc biên."""
from unittest import TestCase
from scripts.core2 import camera_holdout as d


class TestCameraHoldout(TestCase):
    def test_leave_camera_out(self):
        tags = {(1, "a"): "p", (1, "b"): "p", (2, "a"): "q", (3, "a"): "p", (4, "a"): "p"}
        observed = {k: dict(projected=[k[0], 1, 0]) for k in tags}
        result = d.anchors_for((1, "a"), tags, set(tags)-{(4, "a")}, observed)
        self.assertEqual(result, [[3, 1]])

    def test_temporal_sides_and_boundary(self):
        self.assertEqual(d.temporal([0, 90], 45, 15), (True, True))
        self.assertEqual(d.temporal([0, 91], 45, 15), (True, False))
        self.assertEqual(d.temporal([45], 45, 15), (False, False))

    def test_witness_can_be_wrong(self):
        options = dict(adjusted=(0., .1), foot=(1., 0.))
        err = d.distances(options, [(1., 0.), (1.1, .1)], (0., 0.))
        self.assertEqual(err["selected"], 1.)
        self.assertEqual(err["best"], .1)
        self.assertNotIn("selected", d.distances(options, [], (0., 0.)))
