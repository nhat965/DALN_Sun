import unittest
from scripts.core2.pairs import PairAudit


class PairTest(unittest.TestCase):
    def test_rejection_and_disappearance_are_not_equal(self):
        a, b, c = (1, "a"), (2, "b"), (3, "c")
        labels = {a: "p", b: "p", c: "q"}
        baseline = [(a, b, c)]
        for groups, intact in (([(a, b)], 0), ([(a, b), (c,)], 2)):
            audit = PairAudit()
            audit.add(groups, baseline, labels.keys(), labels)
            r = audit.report()
            self.assertEqual(r["tp"], 1)
            self.assertEqual(r["badRemoved"], 2)
            self.assertEqual(r["badSeparated"], intact)
            self.assertEqual(r["intactSeparationRecall"], intact/2)
            self.assertEqual(r["rejectionRecall"], 1.)

    def test_split_and_dropped_have_distinct_meanings(self):
        a, b, c = (1, "a"), (2, "b"), (3, "c")
        labels = {a: "p", b: "p"}
        for groups, split in (([(a,), (b, c)], 1), ([(b,)], 0)):
            audit = PairAudit()
            audit.add(groups, [(a, b, c)], (a, b, c), labels)
            r = audit.report()
            self.assertEqual(r["fn"], 1)
            self.assertEqual(r["splitTicks"], split)
            self.assertEqual(r["actorTicks"], 1)
            self.assertIsNone(r["mixedRate"])
            self.assertEqual(r["rejectionPrecision"], 0.)
