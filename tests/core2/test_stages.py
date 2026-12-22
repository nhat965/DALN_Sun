"""K17. Một thay đổi tại một tầng, hai đối chứng và phản ví dụ R20."""
from dataclasses import replace
from itertools import product
from unittest import TestCase

from scripts.core2 import factorial, stage_run
from packages.core2 import stages, projection, observations, geometry, guidance, pipeline


def fixture():
    scope = observations.Scope("s","a","c","xy",(1,2),15,0,"synthetic")
    batch = [observations.Sample(i,0,"a",(0.,1.,4.,6.),.95,(.1*i,0.),geometry.isotropic(.2),.8)
             for i in (1,2)]
    batch.append(observations.Sample(1,1,"b",(5.,1.,9.,6.),.8,None,None,0.))
    frame = observations.Ledger(scope).accept(scope,0,batch)
    p = (2.4,0.)
    first = projection.Hypotheses(1,"a",0,"foot",batch[0].xy,batch[0].xy,batch[0].xy,batch[0].xy)
    second = projection.Hypotheses(2,"a",0,projection.SWAP,batch[1].xy,batch[1].xy,p,batch[1].xy)
    outside = projection.Hypotheses(1,"b",1,"outside",None,None,None,None)
    choices = (first,second,outside)
    other = projection.apply_frame(frame,choices,"targeted")
    return scope,frame,choices,other,{(2,"a"):1.}


class TestStages(TestCase):
    def test_all_routes(self):
        scope, frame, choices, alt, weights = fixture()
        def support(groups, input_data):
            return [.5 if g.xy[0] < .8 else -.5 for g in groups]
        marks, files = {}, {}
        design = set()
        for name, route in stages.ROUTES.items():
            g,s,f = route.grouping, route.support, route.fusion
            design.add((g,s,f))
            value, out = stages.Pipeline(scope,route,support).step(
                0,frame,choices,frame if name=="control" else alt,{} if name=="control" else weights)
            self.assertEqual(value, alt if f else frame)
            self.assertEqual(len(out.groups), 2 if g else 1)
            self.assertEqual(len(out.decisions), 2 if g and not s else 0 if s and not g else 1)
            self.assertEqual(out.groups[-1].members[-1], value[1])
            self.assertIn((value[-1], "outside"),out.deferred)
            if name in ("control","views"):
                ref = pipeline.Pipeline(scope,guidance.Guidance(False,False,False),support).step(0,value)
                self.assertEqual(out,ref)
            marks[name] = stage_run.summarize_stages([stage_run.capture(out)])
            files[name+"_offline"] = {}
            files[name+"_live"] = dict(position="p")
        self.assertEqual(design,set(product((True,False),repeat=3)))
        self.assertEqual(len(design),len(stages.ROUTES))
        stage_run.compare_arms(files,marks)
        for name,component in (("center","support"),("filter","grouping"),("filter","fusion")):
            with self.assertRaises(ValueError):
                stage_run.compare_arms(files,{**marks,name:{**marks[name],component:"bad"}})
        files["edges_live"]["position"] = "other"
        with self.assertRaises(ValueError):
            stage_run.compare_arms(files,marks)

    def test_integrity_before_fusion(self):
        scope, frame, choices, alt, w = fixture()
        stages.verify(frame, choices, alt, w, active=True)
        for x in (0,False,1.01,-.1,None):
            with self.assertRaises(ValueError):
                stages.verify(frame, choices, alt, {(2,"a"):x}, active=True)
        for change in (dict(start=5),dict(frame=7),dict(sample=replace(alt[1].sample,score=.7))):
            wrong = (alt[0],replace(alt[1],**change),alt[2])
            with self.assertRaises(ValueError):
                stages.verify(frame, choices, wrong, w, active=True)
        with self.assertRaises(ValueError):
            stages.verify(frame,choices,alt,w,active=False)
        with self.assertRaises(ValueError):
            stages.Route(1)
        engine = stages.Pipeline(scope,stages.ROUTES["views"],lambda *args:[])
        with self.assertRaises(ValueError):
            engine.step(0,frame,choices,alt,w)
        with self.assertRaises(RuntimeError):
            engine.step(0,frame,choices,alt,w)

    def test_dual_anchors(self):
        factorial.valid(["retail0-c"],["control","views"])
        for arms in ([],["control"],["views","control"],["control","views","views"]):
            with self.assertRaises(ValueError):
                factorial.valid(["retail0-c"],arms)
        data = dict(views_live=dict(prediction="x"),views_offline=dict(prediction="y"))
        factorial.check_control("views",data,data)
        with self.assertRaises(ValueError):
            factorial.check_control("views",dict(data,views_offline=dict(prediction="bad")),data)
