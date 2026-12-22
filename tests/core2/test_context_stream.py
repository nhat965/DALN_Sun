"""K20. Kiểm luồng nhân quả nhiều nhánh và bằng chứng chọn cạnh."""
from contextlib import ExitStack
from itertools import combinations
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

from scripts.core2 import context_stream as driver
from packages.core2 import affinity, conditional as model, geometry, graph, observations, partition, reassign


def sample(scope):
    tokens = ((1,"a"),(1,"b"),(2,"c"),(2,"d"))
    frame = observations.Ledger(scope).accept(scope,0,[
        observations.Sample(c,i,z,(0.,0.,3.,4.),.9,(.2*i,.5),geometry.isotropic(.25),1.)
        for i,(c,z) in enumerate(tokens)])
    groups = tuple(graph.fuse((frame[i],frame[i+2]),robust=True) for i in (0,1))
    edges = tuple(partition.Edge(i,j,.9,"eligible",.1) for i,j in combinations(range(4),2)
                  if tokens[i][0]!=tokens[j][0])
    features = {(tokens[e.i],tokens[e.j]):(0.,)*len(model.BASE) for e in edges}
    return affinity.Initial(0,frame,groups,groups,(1.,1.),edges,partition.Solution(((0,2),(1,3)),1.8,0,4),
                            features,frozenset(features))


class Batch(TestCase):
    def test_isolated_managers(self):
        scope = observations.Scope("s","t","j","xy",(1,2),15,0,"synthetic")
        base = sample(scope)
        context = model.enrich(base)
        choices = reassign.proposals(base)
        weights = [0.]*len(model.BASE)
        fit = {"member":model.build("member",weights+[-3.],2.),
               "past":affinity.Model("past",tuple(weights),2.)}
        with TemporaryDirectory() as tmp, ExitStack() as stack:
            folder = Path(tmp)
            engines = [driver.Arm(scope,folder,m,fit,stack) for m in ("member","control","past")]
            for arm in engines:
                arm.step(base,context,choices,lambda g,f:(1.,1.),(.01,.02,.03))
            self.assertEqual([a.stats["move_applied"] for a in engines],[1,0,0])
            self.assertEqual([a.stats["kept"] for a in engines],[4,4,4])
            self.assertEqual(engines[1].rows,engines[2].rows)
            self.assertNotEqual(engines[0].rows,engines[2].rows)
            self.assertGreaterEqual(engines[0].elapsed[0],60.)
            self.assertEqual(len({id(a.engine.manager) for a in engines}),3)
            with self.assertRaises(ValueError):
                driver.Arm(scope,folder,"border",dict(border=fit["member"]),stack)
