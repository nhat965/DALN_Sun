"""O09. Kiểm cận trên đoạn và số nguồn quan sát."""
from collections import defaultdict
from types import SimpleNamespace
from unittest import TestCase
from scripts.core2 import ray_oracle as oracle
from packages.core2 import projection


class TestRayOracle(TestCase):
    def test_clip_and_flat(self):
        q = SimpleNamespace(adjusted=(0.,0.),visible=(1.,0.),reason=projection.SWAP)
        for x,target in ((-.5,0.),(.2,.2),(1.5,1.)):
            values = oracle.options(q,(x,2.))
            self.assertEqual(values[-1],(target,0.))
            self.assertEqual(values[-2],(round(target),0.))
        q.reason = "clipped_head"
        self.assertEqual(set(oracle.options(q,(1.,2.))),{q.adjusted})

    def test_neighbors_never_use_same_angle(self):
        def obs(i,name):
            return SimpleNamespace(sample=SimpleNamespace(token=(i,name),xy=(1.,1.)))
        q = SimpleNamespace(adjusted=(1.,1.),visible=(2.,1.),reason=projection.SWAP)
        frame = [obs(1,"a"),obs(2,"a"),obs(1,"b")]
        buckets = defaultdict(lambda:defaultdict(list))
        oracle.assess(frame,[q]*3,{"x":(1.,1.),"y":(2.,1.)},
                      {(1,"a"):"x",(2,"a"):"x",(1,"b"):"y"},{"x":"P01","y":"P02"},buckets)
        self.assertEqual(buckets["all/nearestSame"]["adjusted"],[0.,0.])
        self.assertEqual(buckets["all/nearestOther"]["adjusted"],[0.,0.])
        self.assertEqual(buckets["eligible/separation"]["bestEndpoint"],[1.])
