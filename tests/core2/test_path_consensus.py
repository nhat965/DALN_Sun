"""K19. Phủ đường đi, đồng thuận, bảo toàn gán và từ chối cầu yếu."""
from itertools import combinations, product
from random import Random
from unittest import TestCase

from scripts.core2 import runtime

runtime.bootstrap()
from packages.core2 import path_consensus as pc, handover, lifted, intervals, trajectory


def sample(name,x,cam,local="1",extra=None):
    sources = [[cam,local]]
    if extra is not None:
        sources.append([extra,local])
    return dict(x=x,y=1.,sources=sources,id=name)


def history(rows):
    history,active = [],{}
    for frame in rows:
        active = {tuple(c):active.get(tuple(c),len(history)) for p in frame for c in p["sources"]}
        history.append(active)
    return history


def edge(a,b,shared=0,multi=True):
    return pc.Link(a,b,1,.2,.2,.3,.7,shared,float(bool(shared)),multi,True)


def block(first,*tracks,last=None):
    def point(t):
        return trajectory.Anchor(t,0,(0.,0.),frozenset(tracks),tuple(tracks))
    return intervals.Interval(str(first),(point(first),) if last is None else (point(first),point(last)))


class TestPathConsensus(TestCase):
    def test_exact_cover(self):
        rng = Random(19001)
        for n in range(1,7):
            for _ in range(28):
                arcs = [e for e in combinations(range(n),2) if rng.random()<.53][:10]
                before = set()
                for i,j in arcs:
                    if rng.random()>.65 and i not in dict(before) and j not in dict(before).values():
                        before.add((i,j))
                points = {e:rng.randrange(4) for e in arcs}
                def objective(selected):
                    return sum(points[e] for e in selected),len(selected&before)
                best = (0,0)
                for mask in product(range(2),repeat=len(arcs)):
                    selected = {e for e,x in zip(arcs,mask,strict=True) if x}
                    if len(selected)==len(dict(selected))==len(set(dict(selected).values())):
                        best = max(best,objective(selected))
                actual = pc.solve(n,points,before)
                self.assertEqual(objective(actual),best)
                self.assertFalse({e for e in actual-before if not points[e]})
        self.assertEqual(pc.solve(0,{},set()),set())
        with self.assertRaises(ValueError):
            pc.solve(2,{(1,0):0},set())
        with self.assertRaises(ValueError):
            pc.solve(2,{},set([(0,1)]))

    def test_consensus_is_atomic(self):
        base = {(0,2),(1,3)}
        a = {(0,3),(1,2)}
        links = {e:edge(*e) for e in base|a}
        table = {e:2 if e in a else 1 for e in links}
        def run(second,weights=table):
            return pc.verify([block(i,i) for i in range(4)],base,links,a,second,table,
                             weights,15,lifted.Config())
        result,plans = run(a)
        self.assertEqual(result,a)
        self.assertEqual(len(plans),1)
        self.assertIsNone(plans[0]["rejected"])
        self.assertEqual(run(base)[1][0]["rejected"],"disagree")
        self.assertEqual(run(a,{e:1 for e in table})[1][0]["rejected"],"weak")
        links[0,3] = edge(0,3,multi=False)
        self.assertEqual(run(a)[0],base)
        links[0,3] = edge(0,3,shared=1,multi=False)
        self.assertEqual(run(a)[0],a)
        self.assertEqual(run(a,{e:3-table[e] for e in table})[1][0]["rejected"],"gain")

    def test_chain_crossing_an_original_weak_edge(self):
        blocks = [block(0,1),block(20,2,3),block(38,4),block(60,5)]
        original = {(1,2)}
        proposal = {(0,1),(1,2),(2,3)}
        links = {e:edge(*e) for e in proposal}
        weights = {e:100 for e in proposal}
        def rejected():
            return pc.unsupported(blocks,proposal,original,links,15,lifted.Config())
        self.assertEqual(rejected(),proposal-original)
        kept,plans = pc.verify(blocks,original,links,proposal,proposal,weights,weights,15,lifted.Config())
        self.assertEqual(kept,original)
        self.assertEqual([p["rejected"] for p in plans],["chain","chain"])
        links[1,2] = edge(1,2,1)
        self.assertFalse(rejected())
        links[1,2] = edge(1,2)
        blocks[1] = block(20,2,3,last=21)
        self.assertFalse(rejected())
        blocks[1] = block(20,2,last=21)
        self.assertEqual(rejected(),proposal-original)
        self.assertFalse(pc.unsupported(blocks,proposal,proposal,links,15,lifted.Config()))

    def test_exact_replay_and_permutation(self):
        rows = [[sample("a",0.,1,extra=3),sample("b",.40,2,extra=4)] for _ in range(8)]
        rows += [[sample("b",0.,1,extra=3),sample("a",.40,2,extra=4)] for _ in range(8)]
        for mode in pc.MODES:
            result,change,trace = pc.refine(rows,history(rows),15,mode)
            self.assertEqual(sum(map(len,result)),32)
            if mode in ("whole","control"):
                self.assertEqual(rows,result)
                self.assertFalse(change["added"])
            else:
                self.assertEqual(len(change["added"]),2)
                self.assertEqual(len(change["removed"]),2)
                self.assertTrue(all([p["id"] for p in f]==["a","b"] for f in result))
            renamed = [[dict(p,sources=[[c,"X"+str(c)] for c,l in p["sources"]]) for p in f] for f in rows]
            self.assertEqual(pc.refine(renamed,history(renamed),15,mode)[1:],(change,trace))
        self.assertEqual(rows[-1][0]["id"],"b")

    def test_holes_and_namespace(self):
        a,b = sample("x",1.,1),sample("H0",1.,2)
        rows = [[a],[],[b]]
        result,changed,_ = pc.refine(rows,history(rows),15,"consensus")
        self.assertEqual(result,rows)
        self.assertFalse(changed["added"])
        rows = [[a]]+[[] for _ in range(45)]+[[b]]
        for mode in pc.MODES:
            self.assertEqual(pc.refine(rows,history(rows),15,mode)[0],rows)
        rows = [[a,b],[sample("x",2.,3)]]
        blocks = handover.parts(rows,history(rows),15,"witness")
        revised = pc.materialize(rows,blocks,set(),handover.old_edges(blocks))
        self.assertEqual("H1",revised[1][0]["id"])
        with self.assertRaises(ValueError):
            pc.materialize(rows,blocks[:-1],set(),set())
        with self.assertRaises(ValueError):
            pc.refine([[a,a]],history([[a,a]]),15,"motion")
        self.assertEqual(pc.refine([],[],15,"consensus")[0],[])

    def test_endpoints_do_not_cross_large_holes(self):
        part = block(1,2,last=14)
        self.assertEqual(pc.side(part,15,True).length,1)
        self.assertEqual(pc.side(part,15,False).length,1)
        link = edge(0,1)
        self.assertGreater(link.reward("geometry",15,lifted.Config()),link.reward("motion",15,lifted.Config()))
        with self.assertRaises(ValueError):
            link.reward("unknown",15,lifted.Config())
