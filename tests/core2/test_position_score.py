"""D15. Ràng buộc hệ số với mốc và tọa độ, cấm rút mẫu đo."""
from copy import deepcopy
from unittest import TestCase

from scripts.core2 import position_score as s
from packages.core2.geometry import isotropic
from packages.core2.observations import Scope,Ledger,Sample


class TestPositionScore(TestCase):
    def test_expected_midpoint(self):
        scope = Scope("s","x","v","xy",(1,),15,0,"synthetic")
        obs = Ledger(scope).accept(scope,0,[Sample(1,0,"1",(10.,5.,16.,40.),.9,(1.,1.),isotropic(.1),.2)])
        q = s.projection.Hypotheses(1,"1",0,s.projection.SWAP,(1.,1.),(1.,1.),(3.,1.),(3.,2.))
        def check(log):
            return s.verify(log,obs,[q],{},None,0,"midpoint")
        key = s.linked_projection.origin(obs[0])
        entry = [key,.5,[2.,1.]]
        self.assertEqual(check([0,[entry]]),[(2.,1.)])
        for bad in ([key,.4,[1.8,1.]],[key,.5,[2.,1.1]],["z",.5,[2.,1.]]):
            with self.assertRaises(ValueError):
                check([0,[bad]])
        with self.assertRaises(ValueError):
            check([1,[entry]])

    def test_strata(self):
        prior = {k:dict(n=6,mean=.45,p95=.6,inside=3) for k in
                 ("all","eligible",*(f"eligible/P{i}" for i in range(5)))}
        candidate = deepcopy(prior)
        candidate["eligible"]["mean"] = .38
        for i in range(4):
            candidate[f"eligible/P{i}"]["mean"] = .37
        self.assertTrue(all(s.better(prior,candidate).values()))
        candidate["eligible"]["n"] = 5
        with self.assertRaises(ValueError):
            s.better(prior,candidate)
