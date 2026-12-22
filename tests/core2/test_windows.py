import unittest
from scripts.core2 import windows as w


class TestWindows(unittest.TestCase):
    def test_parity_with_old_sweep(self):
        rows = [[dict(id=k, sources=[[1, "x"]])] if k else [] for k in ("a","b","a","", "c","b","b","a")]
        hit = [{0: k} if k else {} for k in ("A","A","B","", "","B","A","A")]
        truth = [[dict(id=k) for k in keys] for keys in ("AB","AB","AB","B","A","AB","AB","AB")]
        labels = [{p["id"] for p in f} for f in truth]
        counts = w.sweep(w.tables(rows, truth, hit), 4)
        compare = w.prior.sweep(rows, hit, labels, 4)
        for a, b in zip(counts, compare, strict=True):
            self.assertEqual(a, {k: b[k] for k in w.FIELDS})
        events = w.gaps(rows, hit, [{(1,"x"): "A"}]*len(hit))
        self.assertEqual(events["gaps"], 3)
        self.assertEqual(events["other"], 3)

    def test_no_eligible_start(self):
        rows = [[], [], []]
        table = w.tables(rows, rows, [{}, {}, {}])
        self.assertEqual(sum(w.sweep(table, 2)[0].values()), 0)
        with self.assertRaises(ValueError):
            w.sweep(table, 3)
