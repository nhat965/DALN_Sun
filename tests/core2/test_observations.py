from dataclasses import replace
from fractions import Fraction
from math import nan
import unittest

from packages.core2.observations import Ledger, Scope, Sample, partition
from packages.core2.geometry import isotropic
from scripts.core2.source import links


class Integrity(unittest.TestCase):
    def setUp(self):
        self.scope = Scope("shop", "s1", "r1", "floor", (1, 2), 15, 90, "synthetic")
        self.a = Sample(1, 7, "1", (0., 1., 3., 4.), .8, (1., 2.), isotropic(.2), .6)
        self.b = replace(self.a, camera=2)
        self.ledger = Ledger(self.scope)

    def test_simultaneous_namespace_and_missing(self):
        a, b = self.ledger.accept(self.scope, 90, [self.a, self.b])
        self.assertNotEqual(a.observation_id, b.observation_id)
        self.assertNotEqual(a.tracklet_id, b.tracklet_id)
        self.assertEqual(a.timestamp, Fraction(6))
        self.ledger.accept(self.scope, 91, [])
        after, = self.ledger.accept(self.scope, 92, [self.a])
        self.assertNotEqual(a.tracklet_id, after.tracklet_id)
        self.assertEqual(after.previous, (90, 7))
        reactivated, = self.ledger.accept(self.scope, 93, [replace(self.a, reactivated=True)])
        self.assertNotEqual(reactivated.start, after.start)

    def test_invalid_batch_is_atomic(self):
        for other in (replace(self.a, detection=2), replace(self.a, local="2"),
                      replace(self.a, camera=3), replace(self.b, embedding=(.5, .6))):
            with self.assertRaises(ValueError):
                self.ledger.accept(self.scope, 90, [self.a, other])
        a, = self.ledger.accept(self.scope, 90, [self.a])
        self.assertIsNone(a.previous)
        for t in (90, 92, 91.0):
            with self.assertRaises(ValueError):
                self.ledger.accept(self.scope, t, [])
        for s in (replace(self.scope, store="b"), replace(self.scope, session="s2"),
                  replace(self.scope, calibration="r2")):
            with self.assertRaises(ValueError):
                self.ledger.accept(s, 91, [])

    def test_no_unexplained_observation(self):
        a, b = frame = self.ledger.accept(self.scope, 90, [self.a, self.b])
        partition(frame, [[a, b]], [])
        partition(frame, [[a]], [(b, "conflict")])
        for g, d in (([[a, a]], []), ([[a]], []), ([[a, b]], [(b, "support")]),
                     ([[a]], [(b, "")]), ([[a, replace(b, start=5)]], [])):
            with self.assertRaises(ValueError):
                partition(frame, g, d)

    def test_empty_xy_is_not_a_projection(self):
        missing = replace(self.a, xy=None, weight=0, uncertainty=None)
        frame = self.ledger.accept(self.scope, 90, [missing])
        with self.assertRaises(ValueError):
            partition(frame, [frame], [])
        partition(frame, [], [(frame[0], "outside")])
        for k, v in (("box", (1., 2., 3., nan)), ("score", nan), ("xy", None), ("weight", 0.)):
            with self.assertRaises(ValueError):
                replace(self.a, **{k: v})

    def test_metadata_mismatch_rejected_before_read(self):
        from pathlib import Path
        from scripts.core2.source import stream, expected_scope
        key = "retail0-c"
        entry = dict(frames=1, meta=dict(variant=key, session=key, calibration="r", fps=15,
                                        physicalSyncVerified=False, start=90, stop=91))
        scope = expected_scope(key, entry, (1, 2))
        for altered in (replace(scope, store="other"), replace(scope, coordinates="different"),
                        replace(scope, fps=30), replace(scope, first_frame=0), replace(scope, cameras=(1,))):
            with self.assertRaisesRegex(ValueError, "đồng hồ"):
                list(stream(Path("unavailable"), key, entry, altered, {1: 0, 2: 0}))

    def test_no_detection_for_predicted(self):
        known = ["1", 0, "ACTIVE", "OBSERVED", False]
        gap = ["2", None, "LOST", "PREDICTED", False]
        self.assertEqual(links(dict(count=1, eligible=[0], tracks=[known, gap])), {"1": (0, False)})
        for bad in (["2", 0, "LOST", "PREDICTED", False], ["2", 0, "ACTIVE", "OBSERVED", False],
                    ["2", None, "ACTIVE", "OBSERVED", False]):
            with self.assertRaises(ValueError):
                links(dict(count=1, eligible=[0], tracks=[known, bad]))
