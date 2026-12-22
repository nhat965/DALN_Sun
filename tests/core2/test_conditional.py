"""K20. Tách lỗi đặc trưng và lỗi cờ thành viên khỏi học hồi quy."""
from math import exp
from random import Random
from types import SimpleNamespace
from unittest import TestCase

from scripts.core2 import fit_conditional as train
from packages.core2 import conditional as c


class Conditional(TestCase):
    def test_geometry_and_border_logits(self):
        rng = Random(20261222)
        for tier in c.INTERACTIONS:
            coef = [rng.uniform(-.5,.5) for _ in c.features(tier)]
            model = c.build(tier,coef,-.21)
            for _ in range(15):
                x = tuple(rng.uniform(-1.,1.) for _ in c.BASE)
                for inside in (True,False):
                    design = c.design(x,inside,tier)
                    self.assertEqual(len(design),len(c.features(tier)))
                    expected = -.21+sum(a*b for a,b in zip(coef,design,strict=True))
                    self.assertAlmostEqual(model((x,inside)),1./(1.+exp(-expected)),places=13)
            with self.assertRaises(ValueError):
                model((x,1))

    def test_original_membership(self):
        a,b,d = (1,"7"),(2,"7"),(3,"7")
        initial = SimpleNamespace(blocks=((a,b),(d,)),live=(0,1),features={(a,b):(),(b,d):()},
                                  eligible={(a,b),(b,d)})
        self.assertEqual(c.flags(initial),{(a,b):True,(b,d):False})
        initial.live = (1,)
        with self.assertRaises(ValueError):
            c.flags(initial)
        initial.live = (0,1)
        initial.blocks = ((a,b),(a,d))
        with self.assertRaises(ValueError):
            c.flags(initial)

    def test_logistic_fits_opposite_offsets(self):
        np = train.np
        matrix = np.zeros((100,len(c.features("member"))))
        matrix[:50,len(c.BASE)] = 1.
        y = np.array([1.]*40+[0.]*50+[1.]*10)
        result = train.fit(matrix,y,"member")
        model = c.build("member",result["coef"],result["bias"])
        self.assertGreater(model(((0.,)*len(c.BASE),True)),.7)
        self.assertLess(model(((0.,)*len(c.BASE),False)),.3)
        with self.assertRaises(ValueError):
            train.fit(matrix,1.+y,"member")
        with self.assertRaises(ValueError):
            train.fit(matrix[:50],y[:50],"member")
