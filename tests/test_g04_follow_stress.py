"""Các ca synthetic và phạm vi của kiểm pha khi nhiễu."""
from pathlib import Path
import tempfile
import unittest

from scripts import g04_follow_stress as study


class FollowStress(unittest.TestCase):
    def test_full_schedule_without_overlap(self):
        cases=sum([study.batch(i) for i in range(4)],[])
        self.assertEqual(tuple(cases),study.upstream.protocol.CASES)
        self.assertEqual(len(set(cases)),97)
        with self.assertRaises(ValueError):
            study.batch(-1)

    def test_reject_missing_input_and_invalid_counts(self):
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(ValueError):
                study.locate(Path(tmp),study.batch(1))
        def broken(*args):
            return {k:dict(higher=1,lower=0,equal=0,defined=2) for k in study.FIELDS}
        data=dict(total=dict.fromkeys(study.FIELDS,1))
        with self.assertRaises(ValueError):
            study.difference(data,data,broken)

    def test_prediction_uses_no_score_or_reference(self):
        sample=dict(arms=dict(id5_gap=[[]]),logs=dict(context_union=dict(fusion=[])))
        self.assertEqual(study.produce(sample,15),dict(frames=[[]],events=[]))
