"""R20. Cả hai bộ fit phải đạt điều kiện trước khi đánh giá, kể cả khi chỉ phát một phiên."""
from copy import deepcopy
from unittest import TestCase

from scripts.core2 import fit_proof as p


class TestProofFit(TestCase):
    def test_reject_missing_or_weak_fit(self):
        train = "retail0-c"
        tests = {k:dict(train=k,models={name:dict(steps=12,cost=3.,norm=1e-6)
                 for name in p.replay.segment.SETS}) for k in p.replay.FIT}
        original = deepcopy(tests[train])
        self.assertEqual(p.verify(original,tests)["mono"],0.)
        for change in (dict(norm=1e-5),dict(cost=3.00001),dict(steps=501)):
            broken = deepcopy(tests)
            broken[train]["models"]["mono"].update(change)
            with self.assertRaises(ValueError):
                p.verify(original,broken)
        del tests[train]
        with self.assertRaises(ValueError):
            p.verify(original,tests)
