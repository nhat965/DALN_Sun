"""D18. Kiểm thử synthetic trên hộp giả lập, không cần mở dữ liệu Retail."""
import unittest

from scripts.core2 import raw_gap as study


class EmptyLocalTest(unittest.TestCase):
    def setUp(self):
        self.box = [0,0,10,10]
        self.ref = {"a":self.box}

    def test_unusable_reference(self):
        self.assertEqual(study.classify("a",{"a":[700,0,710,10]},[],{},{}),("outsideRaster",None))
        self.assertEqual(study.classify("a",self.ref,[],{},{}),("noOverlap",None))
        self.assertEqual(study.classify("a",self.ref,[[8,0,18,10,.9]],{},{}),("lowIoU",None))

    def test_competition(self):
        for raw,refs in (([[*self.box,.7],[*self.box,.6]],self.ref),
                         ([[*self.box,.9]],dict(self.ref,b=self.box))):
            table,_ = study.pair_index.ballot_table([[i,*r] for i,r in enumerate(raw)],refs)
            self.assertFalse(table)
            self.assertEqual(study.classify("a",refs,raw,table,{}),("ambiguous",None))

    def test_exact_boundary_and_states(self):
        for conf,status,cause in ((.08,{},"below"),(.1,{},"boundary"),(.11,{},"unassigned"),
                                  (.7,{0:"UNCONFIRMED"},"unconfirmed"),(.6,{0:"ACTIVE"},"afterFilter")):
            self.assertEqual(study.classify("a",self.ref,[[*self.box,conf]],{"a":0},status),(cause,0))
        self.assertEqual(study.score_band(.25),"low")
        self.assertEqual(study.score_band(.45),"highWithBirth")

    def test_index_and_state(self):
        raw = [[45,10,60,40,.08],[*self.box,.8],[10,0,20,10,.6]]
        packet = dict(count=3,eligible=[1,2],tracks=[["x",1,"ACTIVE","OBSERVED",False],
                                          ["y",2,"UNCONFIRMED","OBSERVED",False],
                                          ["z",None,"LOST","PREDICTED",False]])
        observed = [["x",*raw[1]]]
        self.assertEqual(study.link(raw,packet,observed),{1:"ACTIVE",2:"UNCONFIRMED"})
        with self.assertRaises(ValueError):
            study.link(raw,packet,[["x",*raw[0]]])
        with self.assertRaises(ValueError):
            study.link(raw,dict(packet,eligible=[0,1,2]),observed)
        with self.assertRaises(ValueError):
            study.link(raw,dict(packet,tracks=packet["tracks"][:1]+[["y",1,"ACTIVE","OBSERVED",False]]),observed)

    def test_do_not_count_person_twice(self):
        views = {"C1":"ambiguous","C2":"unassigned","C3":"unconfirmed","C4":"ambiguous"}
        self.assertEqual(study.choose(views),"unconfirmed")
        with self.assertRaises(ValueError):
            study.choose({})
        with self.assertRaises(ValueError):
            study.choose({"C1":"unknown"})

    def test_empty_frame(self):
        def row():
            return dict(t=0,frame=9,observations=[],detector={"1":dict(count=0,eligible=[],tracks=[]),
                                                           "2":dict(count=0,eligible=[],tracks=[])})
        truth = [[dict(id="a",x=2.,y=1.),dict(id="b",x=2.4,y=1.)]]
        expected = {"P01":{"counts":{"noVote":1}},"P02":{"counts":{"noBox":1}}}
        out = study.analyze("synth",dict(meta=dict(start=9)),{"1":[[]],"2":[[]]},[row()],truth,
                            [{1:self.ref,2:self.ref}],[{}],[[]],[[]],expected)
        self.assertEqual(out["total"],{"noOverlap":1,"noBox":1})
        self.assertEqual(out["nearby"]["noOverlap"]["cameras"],2)
        self.assertEqual(out["nearby"]["noOverlap"]["near"],1)
        self.assertFalse(out["over20"])
