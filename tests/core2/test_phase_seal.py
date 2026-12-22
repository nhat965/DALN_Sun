"""R21. Phản ví dụ hai phép ghép trả về hai chủ khác nhau với cùng tổng."""
from unittest import TestCase
from unittest.mock import patch
from scripts.core2 import phase_seal as s, windows


class TestSweep(TestCase):
    def test_fresh_mask_detects_disagreement_even_at_equal_totals(self):
        n = 300
        truth = [[dict(id="a"), dict(id="b")] for _ in range(n)]
        full = [[dict(id="u", sources=[]), dict(id="v", sources=[])] for _ in range(n)]
        rows = [[dict(id="u", sources=[])] for _ in range(n)]
        inputs = (dict(fps=15), truth, None, [{} for _ in range(n)])
        metric = windows.score.metric

        def pairs(row, ref, t):
            return {j: ref[j]["id"] for j in range(len(row))}

        assigned = "a"
        def evaluation(sequence, *args):
            matches = [pairs(f, r, t) if len(f)==2 else {0:assigned}
                       for t, (f, r) in enumerate(zip(sequence, truth, strict=True))]
            m = {("known_"+k):0 for k in windows.FIELDS[1:]}
            m.update(known_same=150*len(sequence[0]), changesAfterGap=0)
            return dict(metrics=m), matches, None, None

        with patch.object(metric.audit, "matches", pairs), patch.object(metric, "metric", evaluation):
            original = s.Certified("s", inputs, full, "ref")
            old = windows.compare(rows, inputs, original.control)
            self.assertNotIn("commonSHA", old)
            fresh, proof = original.check(rows, "ok", old)
            self.assertEqual(proof.intersection, fresh["commonSHA"])
            with self.assertRaises(ValueError):
                original.check(rows, "ok", dict(old, commonSHA="changed"))
            assigned = "b"
            self.assertEqual(windows.compare(rows, inputs, original.control), old)
            alternative = s.compare("s", rows, inputs, original.control)
            self.assertNotEqual(alternative["commonSHA"], proof.intersection)
            with self.assertRaisesRegex(ValueError, "giao điểm"):
                original.check(rows, "new", old)
            with self.assertRaises(ValueError):
                s.same_payload(old, old)
            with self.assertRaises(ValueError):
                s.same_payload(alternative, fresh)
