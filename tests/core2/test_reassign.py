"""K18. Kiểm động tác đổi nhóm trên dữ liệu synthetic."""
from itertools import combinations
from random import Random
from unittest import TestCase

from packages.core2 import affinity, exchange, geometry, graph, observations, partition, reassign
from scripts.core2 import exchange_replay


def initial(now, ledger, restart=False):
    groups = (((1,"a"),(2,"t")),((1,"b"),(2,"s")))
    samples = [observations.Sample(c,idx,z,(1.,2.,5.,7.),.9,(idx*.15,.2),geometry.isotropic(.25),
                                   .8,reactivated=restart and c==2) for idx,(c,z) in enumerate(sum(groups,()))]
    data = ledger.accept(ledger.scope,now,samples)
    keys = {o.sample.token:o for o in data}
    stable,reference = [tuple(graph.fuse(tuple(keys[k] for k in g),robust=v) for g in groups)
                        for v in (True,False)]
    edges,features = [],{}
    nodes = sorted(keys)
    for i,j in combinations(range(len(keys)),2):
        a,b = nodes[i],nodes[j]
        if a[0]!=b[0]:
            edges.append(partition.Edge(i,j,.9,"eligible",.1))
            features[a,b] = [float(a[1]+b[1] in ("as","bt"))]+[0.]*(len(affinity.SETS["past"])-1)
    solution = partition.Solution(((0,3),(1,2)),1.8,0,4)
    return affinity.Initial(now,tuple(data),stable,reference,(1.,1.),tuple(edges),solution,features,
                            frozenset(features))


class TestReassign(TestCase):
    def test_local_is_exactly_predeclared_neighborhood(self):
        rng = Random(2026)
        for _ in range(180):
            a,b = (tuple((i,z) for i in sorted(rng.sample(range(1,7),rng.randint(1,6)))) for z in ("a","b"))
            want = {c for c in exchange.enumerate_cuts(0,1,a,b) if c.rank<=2}
            self.assertEqual(set(reassign.local(0,1,a,b)),want)

    def test_signed_differences(self):
        self.assertEqual(reassign.advantage({0,1},{2,3},[.25,.25,.75,.75]),(1.,1.))
        for a,b,s in ((set(),{1},[1.,.2]),({0},{0},[1.]),({0},{1},[.9,1.1])):
            with self.assertRaises(ValueError):
                reassign.advantage(a,b,s)

    def test_policy_is_causal_and_conserves_support(self):
        scope = observations.Scope("s","q","v","xy",(1,2),15,0,"synthetic")
        model = affinity.Model("past",(4.,)+(0.,)*(len(affinity.SETS["past"])-1),-2.)
        policy = reassign.Policy(scope,"steady",model)
        ledger = observations.Ledger(scope)
        for t,restart,deny,expected in ((0,False,False,"wait"),(1,False,False,"applied"),
                                         (2,True,False,"wait"),(3,False,True,"candidate")):
            row = initial(t,ledger,restart)
            change, = reassign.proposals(row)
            def accept(groups,observations):
                return (1.,-1. if deny else 1.)
            out,log = policy.step(row,[change],accept)
            self.assertEqual(log["proposals"][0][-1],expected)
            self.assertEqual([g.sources for g in out.groups],list(change.after if expected=="applied" else change.before))
            self.assertEqual(len({d.gid for d in out.decisions}),2)
            self.assertEqual(log["denied"],int(deny))
            key = sorted(o.sample.token for o in row.data)
            self.assertEqual(tuple(tuple(key[i] for i in block) for block in out.solution.blocks),
                             tuple(g.sources for g in out.groups))
        with self.assertRaises(ValueError):
            policy.step(row,[change],accept)

    def test_identity_and_logging(self):
        scope = observations.Scope("s","q","v","xy",(1,2),15,0,"synthetic")
        data = initial(0,observations.Ledger(scope))
        out,log = reassign.Policy(scope,"control",None).step(data,(),None)
        self.assertEqual(out.evidence(),data.evidence())
        self.assertEqual(log["scores"],[])
        self.assertFalse(log["fallback"])
        self.assertEqual(len(exchange_replay.config()["modes"]),10)
        with self.assertRaises(ValueError):
            reassign.Policy(scope,"steady",None)
