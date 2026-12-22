from unittest import TestCase

from scripts.core2 import context_effects as d, gate


def trial(values,score,**options):
    people = [dict(trajectory=f"P{i}",referenceTicks=180,idtp=v,switches=1) for i,v in enumerate(values)]
    metrics = dict.fromkeys(("switches","changesAfterGap","duplicateTicks","known_missing","known_other",
                             "other","missing","fragments","tp","fp","fn","strictMixed"),0)
    return dict(metrics=dict(metrics,idtp=sum(values),idf1=score,**options),trajectories=people)


class CompareRegime(TestCase):
    def test_uneven_contribution(self):
        base = trial([80,60,75],.45)
        good = trial([89,68,77],.50)
        ok = dict(anyWorse=0)
        self.assertTrue(d.decision(gate.R1,base,good,ok)["passed"])
        for x in (trial([87,60,75],.50),trial([108,65,69],.5),trial([89,68,77],.458),
                  trial([89,68,77],.5,changesAfterGap=1),trial([89,68,77],.5,duplicateTicks=1)):
            self.assertFalse(d.decision(gate.R1,base,x,ok)["passed"])
        self.assertFalse(d.decision(gate.R1,base,good,dict(anyWorse=1))["passed"])
        self.assertTrue(d.decision(gate.R0,base,base,ok)["passed"])
        self.assertFalse(d.decision(gate.R1,base,base,ok)["passed"])
