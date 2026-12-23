"""D21. Nguồn tổng hợp, không lẫn vào chỉ số video."""
from fractions import Fraction
from unittest import TestCase

from scripts.core2 import transfer_expiry as audit


class ExpiryTest(TestCase):
    def test_boundaries(self):
        from packages.local_tracking import bytetrack
        for hz,cutoff in ((Fraction(20000,1001),19),(Fraction(13093,1000),13),(30,30),(15,15)):
            b,result = audit.limits(bytetrack,hz)
            self.assertEqual(b,cutoff)
            self.assertEqual(result["above"]["removedAt"],[cutoff+1])
            self.assertTrue(result["at"]["same"])

    def test_gap_frame_guards(self):
        original = [[[1]] for _ in range(20)]
        frames,spans = audit.dropout(original,[dict(t=1,u=8),dict(t=10,u=18)],3)
        self.assertEqual(spans,[(3,6),(13,16)])
        self.assertEqual(audit.edge_counts(frames,spans),
                         dict(windows=2,left=2,right=2,shared=2,bridged=2))
        self.assertTrue(all(original))
        self.assertRaises(ValueError,audit.dropout,original,[dict(t=1,u=4)],3)
        self.assertRaises(ValueError,audit.edge_counts,original,spans)
