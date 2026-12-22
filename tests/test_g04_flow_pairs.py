"""Cảnh synthetic không có người. Kiểm luồng quang học và chấm loại trừ."""
from unittest import TestCase
import numpy as np

from packages.identity import flow_pairs as flow
from scripts import g04_flow_score as scorer


class Flow(TestCase):
    def setUp(self):
        self.x = np.zeros((180,240),dtype=np.uint8)
        self.a = ["A",50,30,90,135,.9]
        self.b = ["B",66,30,106,135,.9]

    def test_translation_with_new_key(self):
        self.x[40:130,50:90]=np.random.default_rng(7).integers(0,255,size=(90,40),dtype=np.uint8)
        y = np.roll(self.x,16,axis=1)
        p=flow.predict(self.x,y,[self.a],[self.b],enabled=True)
        self.assertEqual(p["raw"],[])
        self.assertEqual(p["local"],[])
        self.assertEqual(p["flow"],[(0,0)])
        self.assertEqual(p["both"],[])
        self.assertGreaterEqual(p["support"][0],4)

    def test_no_texture_uses_fallback_and_rejects_ties(self):
        p = flow.predict(self.x,self.x,[self.a],[self.a],enabled=True)
        self.assertEqual(p["support"],[0])
        self.assertEqual(p["flow"],p["raw"])
        self.assertEqual(p["both"],[(0,0)])
        out = flow.predict(self.x,self.x,[self.a],[self.a,["C",*self.a[1:]]],enabled=True)
        self.assertFalse(out["flow"])
        self.assertFalse(flow.predict(self.x,self.x,[],[self.a],enabled=True)["flow"])

    def test_disabled_input_and_identity_conflict(self):
        self.assertIsNone(flow.predict(None,None,None,None))
        with self.assertRaises(ValueError):
            flow.predict(self.x,self.x,[self.a,self.a],[self.b],enabled=True)
        with self.assertRaises(ValueError):
            flow.predict(self.x,self.x[:-1],[],[],enabled=True)

    def test_ambiguous_label_does_not_count_as_error_or_success(self):
        refs=scorer.unique([self.a,self.b],1,{(1,"A"):"one",(1,"B"):"one"})
        self.assertEqual(refs,{})
        packet=dict(flow=[(0,0)],support=[5])
        unknown=scorer.metrics(packet,"flow",[self.a],[self.b],{0:"one"},refs)
        self.assertEqual((unknown["unknown"],unknown["bad"],unknown["good"]),(1,0,0))
        ok=scorer.metrics(packet,"flow",[self.a],[self.b],{0:"one"},{0:"one"})
        self.assertEqual((ok["good"],ok["changed"],ok["rescued"]),(1,1,1))
        wrong=scorer.metrics(packet,"flow",[self.a],[self.b],{0:"one"},{0:"two"})
        self.assertEqual(wrong["bad"],1)
        with self.assertRaises(ValueError):
            scorer.metrics(dict(flow=[(0,0),(0,0)]),"flow",[self.a],[self.b],{},{})
