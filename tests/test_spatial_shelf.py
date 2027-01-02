"""Synthetic pixel and grouping tests, independent of the optional ZIP."""
from dataclasses import replace
import unittest

import numpy as np

from packages.dataset_validation.shelf_appearance import features, duplicate_components
from packages.dataset_validation.shelf_count_audit import Sample, error, partition
from packages.dataset_validation.shelf_category_transfer import scale_summary, split, paired_error, assignment


class ShelfReview(unittest.TestCase):
    def setUp(self):
        self.rgb = np.random.default_rng(2).integers(0, 256, size=(128, 128, 3), dtype=np.uint8).tobytes()
        self.item = features(self.rgb)
        self.cfg = dict(pHashMaxDistance=6, dHashMaxDistance=5, thumbnailMaxMae=10)

    def test_pixel_only_features(self):
        with self.assertRaises(ValueError):
            features(self.rgb+b"42")
        with self.assertRaises(ValueError):
            features({"rgb": self.rgb, "count": 42})
        self.assertTrue(np.isfinite(scale_summary(self.rgb)).all())
        self.assertTrue(np.isfinite(features(bytes(len(self.rgb))).vector).all())
        np.testing.assert_array_equal(features(self.rgb).vector, self.item.vector)

    def test_transitive_purge(self):
        records = [replace(self.item, sha=str(i), phash=(1 << (6*i))-1, dhash=(1 << (8*i))-1)
                   for i in range(4)]
        labels, stats = duplicate_components(records, self.cfg)
        self.assertEqual(labels, [0, 0, 0, 0])
        self.assertEqual(stats["nearEdges"], 3)
        examples = [Sample("B" if i == 3 else "A", "apple", r, 2, "abc", None) for i, r in enumerate(records)]
        eligible, out = partition(examples, self.cfg)
        self.assertEqual(eligible, [])
        self.assertEqual(out["exclusions"]["crossDeviceComponent"], 4)

    def test_disputed_coordinates_and_no_zero_denominator(self):
        a = Sample("A", "apple", self.item, 4, "one", None)
        b = replace(a, annotation="two")
        eligible, out = partition([a, b], self.cfg)
        self.assertEqual((len(eligible), out["disputedRGB"], out["conflictingCounts"]), (0, 1, 0))
        scores = error(np.array([0, 2]), np.array([2, 1]))
        self.assertEqual((scores["mae"], scores["positiveMapePct"], scores["bias"]), (1.5, 50, .5))

    def test_category_holdout_evicts_linked_components(self):
        a = Sample("A", "apple", self.item, 4, "one", None, 5)
        b = replace(a, category="pear")
        train, test = split([a, b, replace(b, component=8)], "apple")
        self.assertEqual(train.tolist(), [False, False, True])
        self.assertEqual(test.tolist(), [True, False, False])

    def test_paired_uncertainty_preserves_groups_and_split_identity(self):
        a = Sample("A", "apple", self.item, 4, "one", None, 5)
        b = replace(a, appearance=replace(self.item, sha="1"*64))
        self.assertNotEqual(assignment([a, b], [1, 0]), assignment([a, b], [0, 1]))
        self.assertEqual(assignment([a, b], [1, 1]), assignment([b, a], [1, 1]))
        r = paired_error([a, b], np.array([4, 4]), np.array([3, 5]), np.array([2, 8]))
        self.assertEqual(r, dict(groups=1, maeDeltaVsMedian=-2., lower=-2., upper=-2.))
