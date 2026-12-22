"""K15. Chặn khả năng không có đối chứng, sai luồng hoặc đổi nguồn sau phiên."""
from unittest import TestCase

from scripts.core2 import chain


class TestChain(TestCase):
    def test_only_registered_comparisons(self):
        for modes in [[],["visible"],["control","other"],["control","control"]]:
            with self.assertRaises(ValueError):
                chain.validate_keys(["retail0-c"],modes)
        for keys in [[],["retail0-c"]*2,["retailX"]]:
            with self.assertRaises(ValueError):
                chain.validate_keys(keys,["control"])
        chain.validate_keys(["retail0-c"],["control","recompute"])

    def test_dual_comparators(self):
        cfg = chain.settings("source",["control","targeted"])
        self.assertFalse(cfg["release"])
        self.assertFalse(cfg["oracle"])
        for arm,m in cfg["modes"].items():
            self.assertEqual(m["online"],arm.endswith("_live"))
            self.assertNotEqual(m["wholeSession"],m["online"])
        baseline = dict(prediction="p",evidence="e",audit={"decisions":"d"},segments="s",transitions="q",
                        counts=dict(kept=4))
        for mode,fields in [("live",("prediction","evidence","audit","counts")),
                            ("offline",("prediction","evidence","segments","transitions","counts"))]:
            chain.check(mode,baseline,baseline)
            for k in fields:
                with self.assertRaises(ValueError):
                    chain.check(mode,dict(baseline,**{k:dict(kept=1)}),baseline)
