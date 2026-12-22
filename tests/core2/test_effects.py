from unittest import TestCase

from scripts.core2 import effects as model


class FactorTest(TestCase):
    def test_interactions_not_assumed_zero(self):
        weights = dict(zip(model.ALL,(4,-1,2,0,5,3,-1,1),strict=True))
        grid = {k:sum(w for v,w in weights.items() if set(v)<=set(k)) for k in model.ALL}
        result = model.contrasts(grid)
        self.assertEqual(result["control"],weights.pop(""))
        self.assertEqual(result["terms"],weights)
        self.assertEqual(result["marginal"]["G"]["average"],6.25)
        with self.assertRaises(ValueError):
            model.contrasts(dict(grid,F=float("nan")))
        del grid["F"]
        with self.assertRaises(ValueError):
            model.contrasts(grid)

    def test_cells(self):
        data = {name:dict(grouping="G" in name,support="S" in name,fusion="F" in name)
                for name in model.ALL}
        self.assertEqual(model.design(data),dict(zip(model.ALL,model.ALL,strict=True)))
        with self.assertRaises(ValueError):
            model.design(dict(data,G=data["F"]))
        with self.assertRaises(ValueError):
            model.design(dict(data,G=dict(data["G"],fusion=1)))
