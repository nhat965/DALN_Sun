"""Tổng mốc khớp, ràng buộc trái và phải, không công bố định danh gốc."""
import unittest
from scripts.core2.id_loss import assignment, np


class IDLossCase(unittest.TestCase):
    def test_loss_separates_fragmentation_and_collision(self):
        report = assignment(np.array([[7, 1], [5, 2]]))
        self.assertEqual(report, dict(matches=15, idtp=9, fragments=3, rowConflict=3, contamination=6, colConflict=0))

    def test_no_hypothesis(self):
        report = assignment(np.empty((4, 0), dtype=int))
        self.assertEqual(sum(report.values()), 0)

    def test_negative_not_allowed(self):
        with self.assertRaises(ValueError):
            assignment(np.array([[-1]]))
