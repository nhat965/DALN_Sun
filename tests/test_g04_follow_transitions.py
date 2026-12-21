"""Dữ liệu synthetic phân biệt mất đầu, mất đoạn và chưa khớp."""
import unittest
from scripts.g04_follow_transitions import transitions, verify


class Transitions(unittest.TestCase):
    def test_same_missed_and_unmatched(self):
        start = [{"target":"a"}]*5
        revised = [{"target":"z"}]*5
        first = [dict(a="target"),dict(a=None),{},dict(a="target"),dict(a="wrong")]
        second = [{}, {}, dict(z="target"), dict(z=None),dict(z="wrong")]
        data = transitions((start,first),(revised,second),2)
        counts = data["phase0"]
        self.assertEqual(counts["unpaired","missing"],1)
        self.assertEqual(counts["missing","same"],1)
        self.assertEqual(counts["same","unpaired"],1)
        self.assertEqual(counts["other","other"],1)
        self.assertEqual(data["total"].total(),6)
        n = dict(missedStart=0,unpaired=1,same=1,other=1,missing=1)
        verify(counts,n,n,2)
        with self.assertRaises(ValueError):
            verify(counts,n,dict(n,same=0),2)

    def test_lost_start_is_not_counted_as_following(self):
        a = ([{"x":"s"}]*4, [{"s":"x"}]*4)
        b = ([{"x":None}]*4, [{}]*4)
        counts = transitions(a,b,2)
        self.assertEqual(counts["total"]["same","missedStart"],4)
        self.assertEqual(counts["phase0"]["same","missing"],0)
        with self.assertRaises(ValueError):
            transitions(a,([{}]*4,[{}]*4),2)
