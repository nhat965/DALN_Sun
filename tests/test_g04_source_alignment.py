"""D16 · Mẫu hộp và nhãn synthetic."""
import unittest

from scripts.g04_source_alignment import align, reciprocal


class Alignment(unittest.TestCase):
    def test_opposite_direction(self):
        row = [["k", 0, 0, 10, 10, .95]]
        boxes = [{1:{0:[0, 0, 10, 10]}}]
        votes = [{(1, "k"):"0"}]
        self.assertEqual(reciprocal({1:[row]}, boxes, votes), votes)
        row.append(["other", 0, 0, 10, 10, .3])
        self.assertEqual(reciprocal({1:[row]}, boxes, votes), [{}])

    def test_missing_and_unknown(self):
        groups = [dict(sources=[[1, "a"], [2, "b"], [3, "c"]]), dict(sources=[[1, "x"]])]
        labels = {(1, "a"):"0", (1, "x"):"1", (2, "b"):"1"}
        self.assertEqual(align(groups, {0:0}, labels),
                         {(1, "a"):"agree", (1, "x"):"noMatch", (2, "b"):"conflict", (3, "c"):"noBox"})
