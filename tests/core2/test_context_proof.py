"""R30. Chặn thay điểm, detection, hộp hoặc nguồn với số lượng vẫn giữ nguyên."""
from dataclasses import replace
from types import SimpleNamespace
from unittest import TestCase

from scripts.core2 import context_proof as qc
from packages.core2 import geometry, graph, observations


class SourceIntegrity(TestCase):
    def setUp(self):
        self.scope = observations.Scope("a","session","cal","xy",(1,2),15,5,"synthetic")
        seen = observations.Sample(1,0,"z",(0.,0.,3.,5.),.9,(.2,.3),geometry.isotropic(.3),.9)
        missing = observations.Sample(2,0,"z",(0.,0.,5.,6.),.7,None,None,0.)
        self.frame = observations.Ledger(self.scope).accept(self.scope,5,[seen,missing])
        self.expected = qc.signature(self.frame)

    def compare(self,frame):
        group = graph.fuse((frame[0],),robust=True)
        out = SimpleNamespace(groups=(group,),deferred=((frame[1],"outside"),),scores=(1.,),
                              decisions=(SimpleNamespace(group=group),))
        return qc.same_observations(self.expected,self.frame,out)

    def test_replaced_member(self):
        self.assertEqual(self.compare(self.frame),2)
        a,b = self.frame
        for fields in [dict(xy=(.3,.2)),dict(box=(0.,0.,4.,5.)),dict(detection=1),
                       dict(local="Y"),dict(reactivated=True),dict(score=.8)]:
            with self.assertRaises(ValueError):
                self.compare((replace(a,sample=replace(a.sample,**fields)),b))
        with self.assertRaises(ValueError):
            self.compare((a,a))
        with self.assertRaises(ValueError):
            qc.signature((a,a))

    def test_dropped_group_is_bound_to_full_observation(self):
        a,b = self.frame
        def check(candidate):
            group = graph.fuse((candidate,),robust=True)
            out = SimpleNamespace(groups=(group,),deferred=((a,"support"),(b,"outside")),scores=(-1.,),
                                  decisions=())
            return qc.same_observations(self.expected,self.frame,out)
        self.assertEqual(check(a), 2)
        for item in (replace(a,sample=replace(a.sample,uncertainty=geometry.isotropic(.6))),
                     replace(a,sample=replace(a.sample,embedding=(1.,))),
                     replace(a,previous=(4,0)), replace(a,scope=replace(self.scope,calibration="new"))):
            self.assertEqual(qc.signature((item,b)),self.expected)
            with self.assertRaises(ValueError):
                check(item)

    def test_two_complete_runs(self):
        a, b = (dict(start=i,log=str(i)) for i in (1,2))
        one,two = (dict(timing=i,index="s") for i in (1,2))
        files = {str(i):str(i+1) for i in range(162)}
        ok = qc.validate_repeat(a,b,one,two,files,dict(files))
        self.assertEqual(ok["entries"],162)
        for other,trial,items in ((a,two,files),(b,one,files),(b,dict(two,index="a"),files),
                                  (b,two,dict(files,other="y")),(b,two,dict(files,**{"1":"x"}))):
            with self.assertRaises(ValueError):
                qc.validate_repeat(a,other,one,trial,files,items)

    def test_raw(self):
        detector = dict(count=1,eligible=[0],tracks=[["z",0,"ACTIVE","OBSERVED",False]])
        raw = dict(t=0,frame=5,detector={"1":detector,"2":detector},observations=[])
        for o in self.frame:
            p = o.sample
            raw["observations"].append(dict(camera=p.camera,local=p.local,score=p.score,box=p.box,
                                            projected=[*p.xy,p.weight] if p.xy else None))
        opening = {o.sample.token:0 for o in self.frame}
        self.assertEqual(qc.raw_values(raw,opening),self.expected)
        raw["observations"].pop()
        with self.assertRaises(ValueError):
            qc.raw_values(raw,opening)
