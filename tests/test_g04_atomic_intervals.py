"""Các kịch bản synthetic cho T28."""
from copy import deepcopy
import unittest

from packages.identity import atomic_intervals as layer


def point(name, camera):
    return dict(id=name, x=.5, y=.3, sources=[[camera, "local"]])


def change(t, target=1):
    return dict(t=t, origin=0, moves=[dict(source=[1, "local"], target=target)])


class AtomicIntervals(unittest.TestCase):
    def setUp(self):
        self.rows = [[point("a", 1), point("b", 2), point("c", 3)] for _ in range(4)]
        self.proposals = [change(0), change(1), change(3)]

    def test_recovers_only_complete_runs(self):
        original = deepcopy(self.rows)
        for i in (0, 1):
            out, log = layer.refine(self.rows, ([], self.proposals),
                                    [[change(i), change(3)]], enabled=True)
            self.assertEqual(log, [change(3)])
            self.assertEqual(out[:3], original[:3])
            self.assertEqual(out[3][0]["sources"], [[1, "local"], [2, "local"]])
        self.assertEqual(self.rows, original)

    def test_all_phases_must_agree_on_destination_and_source(self):
        for wrong in (change(1, 2), change(1)):
            if wrong["moves"][0]["target"] == 1:
                wrong["moves"][0]["source"][1] = "autre"
            _, log = layer.refine(self.rows, (self.proposals, []),
                                  [self.proposals, [change(0), wrong]], enabled=True)
            self.assertFalse(log)

    def test_order_changes_do_not_split_run(self):
        self.rows[1].reverse()
        modified = dict(change(1), origin=2)
        _, log = layer.refine(self.rows, ([], [change(0), modified]), [[change(0)]], enabled=True)
        self.assertFalse(log)

    def test_preserves_old_path_and_refuses_incomplete_inputs(self):
        self.assertIs(layer.refine(self.rows, None, None)[0], self.rows)
        for evidence in ([], [[change(0), change(0)]]):
            with self.assertRaises(ValueError):
                layer.refine(self.rows, ([], []), evidence, enabled=True)
        with self.assertRaises(ValueError):
            layer.candidates(self.rows, [], 1)
        with self.assertRaises(ValueError):
            layer.candidates(self.rows, [{}]*4, True)
