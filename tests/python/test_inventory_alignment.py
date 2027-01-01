"""Synthetic boundaries for a diagnostic comparing different stores and products."""
from collections import Counter, defaultdict
import unittest

from packages.dataset_validation.inventory_alignment import compare, majority, vote


class AlignmentTests(unittest.TestCase):
    def test_excludes_both_dimensions_and_counts_unmatched_denominator(self):
        self.assertIsNone(vote(2, 5, 0))
        self.assertIsNone(vote(1, 5, 7))
        self.assertEqual(vote(2, 11, 5), 3)
        peers = [('A', 'a', 3), ('B', 'b', 3), ('C', 'c', 3), ('D', 'd', 2), ('E', 'e', None)]
        focal = [('X', 'a', 1), ('C', 'z', 1), ('X', 'z', 1)]
        self.assertEqual(majority(peers+focal, 'X', 'z'), (5, 3, 3, 3))
        self.assertEqual(majority(peers[:-1]), (4, None, None, None))
        self.assertEqual(majority(peers+[('F', 'f', None)])[1], None)
        self.assertEqual(majority([('A', str(i), 3) for i in range(10)])[1], None)

    def test_no_cross_channel_history_or_future_dependence(self):
        def batch(channel, date, k):
            return [(channel, date, str(i), 'a'+str(i), 1, 10, 10-k) for i in range(6)]
        before = batch('1', '2024-02-28', 3) + batch('1', '2024-02-29', 2)
        after = batch('1', '2024-03-02', 1) + batch('2', '2024-03-03', 5)
        totals = defaultdict(Counter)
        prefix = list(compare(before, defaultdict(Counter)))
        extended = list(compare(before+after, totals))
        self.assertEqual(prefix, extended[:len(prefix)])
        self.assertEqual(totals['total']['common'], 6)
        self.assertEqual(totals['total']['sameDay'], 24)
        self.assertEqual(totals['total']['decrementCommon'], 6)
        self.assertEqual(totals['total']['previousCommon'], 0)
        self.assertEqual(totals['dailyPanels']['downByOne'], 1)
        self.assertEqual(totals['total']['oneToOne'], 6)
        self.assertEqual(totals['total']['gained'], 18)
        with self.assertRaisesRegex(ValueError, 'Duplicate'):
            list(compare(before[:1]*2, defaultdict(Counter)))
