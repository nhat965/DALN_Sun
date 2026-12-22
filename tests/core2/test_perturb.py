"""Phân biệt dịch trục đồng hồ với thay đổi điểm lấy mẫu, không mượn khung ngoài phiên."""
from collections import Counter
from dataclasses import replace
import unittest

from packages.core2 import observations, geometry, perturb


class TestPerturb(unittest.TestCase):
    def setUp(self):
        self.scope = observations.Scope("a", "b", "c", "xy", (1, 2), 2, first_frame=10, asset="synthetic")
        self.p = observations.Sample(1, 1, "a", (0., 0., 4., 5.), .9, (0., 0.), geometry.isotropic(.18), 1.)
        self.rows = [[replace(self.p, detection=t, camera=c) for c in (1, 2)] for t in range(20)]

    def data(self, **kwargs):
        self.stats = Counter()
        return list(perturb.batches(self.rows, self.scope, perturb.Intervention(**kwargs), self.stats))

    def test_delay_and_crop(self):
        rows = self.data(camera=2, shift=1)
        self.assertEqual(rows[0][1], [(0, 1, "a", 0)])
        self.assertEqual(rows[1][1], [(1, 1, "a", 1), (0, 2, "a", 0)])
        self.assertEqual(rows[1][0][1].frame, 11)
        self.assertEqual(rows[1][0][1].start, 11)
        self.assertEqual(self.stats["read"], 39)
        early = self.data(camera=2, shift=-1)
        self.assertEqual(early[-1][1], [(19, 1, "a", 19)])
        self.assertEqual(early[0][1][1], (1, 2, "a", 1))

    def test_off_scope_and_transform(self):
        rows = self.data(off=(1,), camera=2, dx=.25)
        self.assertEqual(rows[0][0][0].sample.xy, (.25, 0.))
        self.assertEqual(self.rows[0][1].xy, (0., 0.))
        self.assertEqual(self.stats["off"], 20)
        with self.assertRaises(ValueError):
            self.data(camera=6)

    def test_blackout_and_seed(self):
        self.assertEqual(self.data(dropout=.4), self.data(dropout=.4))
        result = self.data(blind=True)
        self.assertEqual(self.stats["occluded"], 4)
        self.assertFalse(result[11][0])
        self.assertEqual(result[12][0][0].start, 22)
        self.assertTrue(all(not row for row, _ in self.data(off=(1, 2))))
