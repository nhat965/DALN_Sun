"""R19. Cờ mất nguồn dựa trên tập gốc, giữ toàn bộ khóa cạnh và phiếu."""
from unittest import TestCase
from scripts.core2 import pair_proof as p
from packages.core2 import edits, guarded, lifted


class TestProof(TestCase):
    def test_original_sources_must_survive(self):
        result = p.check_sources(dict(wasKept=100,keptVoted=100,voted=107,lost=3,restored=3))
        self.assertTrue(result["net"])
        self.assertFalse(result["retainedOriginal"])
        with self.assertRaises(ValueError):
            p.check_sources(dict(wasKept=100,keptVoted=100,voted=102,lost=3,restored=3))

    def test_keep_exact_subset(self):
        a,b = (1,"x"),(2,"y")
        rows = [[dict(sources=[a,b])]]
        ts,tags,states = [{a:0,b:0}],[{a:1,b:2}],[{a:"stable",b:"stable"}]
        split,_ = p.pair_index.periods(rows,ts)
        events = p.pair_index.event_table(rows,ts,tags,states,split)
        stamp = p.pair_index.digest(events)
        info = dict(allSHA=stamp,subsetSHA=stamp)
        p.verify_set(ts,tags,states,rows,[{(a,b)}],info)
        with self.assertRaisesRegex(ValueError,"chưa tách"):
            p.verify_set(ts,tags,states,rows,[{(a,(3,"y"))}],info)

    def test_edges_with_same_counts(self):
        def sample(i,g):
            return dict(x=.05*i,y=.1,id=g,sources=[[i,str(i)]])
        a = [sample(1,"a"),sample(2,"b")]
        before = [a,a]
        after = [a,[sample(1,"b"),sample(2,"a")]]
        cfg = lifted.Config()
        delta = edits.delta(before,after,15,cfg)
        expected = guarded.transitions(before,after,15,cfg)
        p.edges(before,after,delta,expected,15)
        delta["added"][0]["i"] = 1
        with self.assertRaisesRegex(ValueError,"theo chỉ số"):
            p.edges(before,after,delta,expected,15)
