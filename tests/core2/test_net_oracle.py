"""R25. Phản ví dụ tổng hợp về phạm vi oracle và lịch sử ẩn trong cạnh Graph."""
from dataclasses import replace
from itertools import combinations
from unittest import TestCase

from packages.core2 import affinity, observations
from scripts.core2 import net_oracle as oracle
from test_affinity import setup


class TestDomain(TestCase):
    def test_gain_despite_new_error(self):
        a,b,c,d = keys = tuple((i,"lx") for i in range(1,5))
        blocks = ((a,b,c),(d,))
        votes = dict(zip(keys,range(4)))
        allowed = set(combinations(keys,2))
        options = oracle.space(blocks,(0,1),allowed,votes)
        self.assertFalse(options["strict"])
        self.assertEqual(len(options["net"]),3)
        chosen = next(op for op,v in options["net"] if (c,d) in op.pairs("after"))
        counter = oracle.audit(blocks,(0,1),allowed,[chosen],votes,1)
        self.assertEqual((counter["removedFP"],counter["newFP"]),(2,1))
        with self.assertRaises(ValueError):
            oracle.audit(blocks,(0,1),allowed,[chosen],votes,2)
        votes.pop(d)
        hidden = oracle.audit(blocks,(0,1),allowed,[chosen],votes,2)
        self.assertEqual(hidden["unknownAdded"],1)
        self.assertEqual(hidden["gainedTP"],0)

    def test_relaxing_tp(self):
        a,b,c,d = keys = tuple((i,"lx") for i in range(1,5))
        blocks = ((a,b,c),(d,))
        options = oracle.space(blocks,(0,1),{(a,b),(c,d)},dict(zip(keys,"xyx?")) | {d:"x"})
        self.assertTrue(options["net"])
        votes = {a:"x",b:"y",c:"x"}
        options = oracle.space(blocks,(0,1),{(a,b),(c,d)},votes)
        self.assertFalse(options["net"])
        self.assertEqual(len(options["relaxed"]),1)

    def test_base_edge_depends_on_history(self):
        def sample(offset):
            scope,cams,data = setup()
            ledger = observations.Ledger(scope)
            features = affinity.Features(scope,cams,height=1.7,raster=[280,240],margin=2)
            for t in range(4):
                d = offset*features.base.cfg.radius if t==0 else 0.
                batch = [replace(data[0],xy=(0.,0.)),replace(data[1],xy=(d,0.))]
                frame = ledger.accept(scope,t,batch)
                result = features.step(t,frame,lambda groups,x:[1.]*len(groups))
            return dict(zip(affinity.SPATIAL,result.features[(1,"aa"),(2,"aa")]))
        u,v = sample(0.),sample(1.)
        self.assertAlmostEqual(u.pop("edge"),1.)
        self.assertAlmostEqual(v.pop("edge"),.55)
        self.assertEqual(u,v)
