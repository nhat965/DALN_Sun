import unittest
from scripts.iga_hota import prepare,prepare_modules


class Metrics(unittest.TestCase):
    def test_perfect_fragmented_and_empty_frame(self):
        metric=prepare_modules(namespace="iga_test_metrics").hota()
        truth=[{"p":[0,0,4,4]}, {}, {"p":[0,0,4,4]}]
        pred=[[["p",0,0,4,4]],[],[["p",0,0,4,4]]]
        exact=metric.eval_sequence(prepare(pred,truth))
        self.assertAlmostEqual(exact["HOTA"].mean(),1.)
        pred[2][0][0]="q"
        split=metric.eval_sequence(prepare(pred,truth))
        self.assertAlmostEqual(split["AssA"].mean(),.5)
        self.assertAlmostEqual(split["DetA"].mean(),1.)
