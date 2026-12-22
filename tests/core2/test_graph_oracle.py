"""O10. Chỉ dùng bằng chứng một phần để chẩn đoán."""
from unittest import TestCase

from scripts.core2 import graph_oracle as go
from packages.core2 import observations as o, geometry


class TestGraphOracle(TestCase):
    def setUp(self):
        self.scope = o.Scope("a","b","v","xy",(1,2,3),15,8,"synthetic")
        samples = [o.Sample(c,i,"q",(0.,0.,8.,14.),.9,(.02*c,.1),geometry.isotropic(.1),.8)
                   for i,c in enumerate(self.scope.cameras)]
        self.frame = o.Ledger(self.scope).accept(self.scope,8,samples)

    def test_conflict_and_nonvoted(self):
        tags = [{(1,"q"):"a",(3,"q"):"b"}]
        for m in go.MODES:
            engine = go.ReferenceGraph(self.scope, m, tags)
            groups,_,_ = engine.step(8,self.frame)
            self.assertEqual(len(groups),1 if m=="control" else 2)
            self.assertEqual(sum(len(g.sources) for g in groups),3)
            if m!="control":
                for g in groups:
                    self.assertFalse((1,"q") in g.sources and (3,"q") in g.sources)
            with self.assertRaises(ValueError):
                engine.step(8,self.frame)

    def test_json_camera_keys_only(self):
        base = {k:dict(fp=100,cameras={1:dict(v=.101),2:dict(v=.4)}) for k in ("before","after")}
        result = go.serialized_pairs(base)
        self.assertEqual(result["before"]["cameras"]["1"],base["before"]["cameras"][1])
        self.assertEqual(result["after"]["fp"],100)
        self.assertNotIn("1",base["before"]["cameras"])
        base["before"]["cameras"]["1"] = {}
        with self.assertRaises(ValueError):
            go.serialized_pairs(base)

    def test_unchanged_without_evidence(self):
        base = go.ReferenceGraph(self.scope,"control",[]).step(8,self.frame)[0]
        self.assertEqual(base,go.ReferenceGraph(self.scope,"within",[{}]).step(8,self.frame)[0])
        with self.assertRaises(ValueError):
            go.ReferenceGraph(self.scope,"retail",[{}])
        with self.assertRaises(ValueError):
            go.ReferenceGraph(self.scope,"within",[]).step(8,self.frame)
        with self.assertRaises(ValueError):
            go.Original().step(8,self.frame,[],"views")
